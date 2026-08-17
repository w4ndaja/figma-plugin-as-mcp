/**
 * Memory HTTP surface on the main bridge (single-owner HelixDB, FR-610/SC-024).
 *
 * The bridge server OWNS the harness memory store: exactly one process opens
 * the embedded HelixDB (one connection, one write path). Thin clients — the
 * worker MCP (`dist/worker.js`) and harness-control (`figma-harness`) — never
 * open the DB themselves; they call these endpoints over the same loopback
 * HTTP surface they already use for `POST /dispatch`.
 *
 * Embedding stays with the caller: `recall` accepts a pre-computed query
 * vector and `seed` accepts per-section vectors, so the bridge process never
 * loads the HF model (kept compatible with the offline guard, FR-502/503, and
 * the per-client `HARNESS_EMBEDDER` choice). Endpoints answer with the same
 * envelope as `/dispatch`:
 *
 *     { ok: true, data } | { ok: false, error: { code, message } }
 */
import { g, readBatch, type Client } from "@helix-db/helix-db";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NODE_LABELS,
  openHelixMemory,
  type MemoryEmbedding,
  type MemoryHit,
  type MemoryKind,
  type MemoryProps,
  type MemoryStore,
  type NodeLabel,
} from "@figma-free-mcp/harness/memory";
import type { MemoryHttpService } from "./bridge/host.js";

/** Repo-root data dir, independent of the bridge process cwd (packages/server). */
export function memoryDataDir(): string {
  const fromEnv = process.env.HARNESS_DATA_DIR;
  if (fromEnv) return fromEnv;
  // dist (packages/server/dist) and src (packages/server/src) are both 3
  // levels below the repo root, so ../../../.harness/data is stable either way.
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../../..", ".harness", "data");
}

/** Open the single memory store owned by the bridge (DB only, no embedder). */
export async function openMemory(): Promise<MemoryStore> {
  return openHelixMemory({ dataDir: memoryDataDir() });
}

/** Stringify node ids (number | bigint) for the JSON wire format. */
const idStr = (id: number | bigint): string => String(id);

function hitToWire(hit: MemoryHit) {
  return { id: idStr(hit.id), label: hit.label, props: hit.props, score: hit.score };
}

function err(code: string, message: string) {
  return { status: 200, body: { ok: false, error: { code, message } } };
}

function okData(data: unknown) {
  return { status: 200, body: { ok: true, data } };
}

/** Full per-label counts via the HelixDB client (HelixMemoryStore shape). */
async function countsOf(store: MemoryStore): Promise<{ byLabel: Partial<Record<NodeLabel, number>>; total: number }> {
  const client = (store as unknown as { client?: Client }).client;
  if (!client) {
    const ctx = await store.context();
    const byLabel: Partial<Record<NodeLabel, number>> = { Task: ctx.tasks.length, Decision: ctx.decisions.length };
    return { byLabel, total: ctx.tasks.length + ctx.decisions.length };
  }
  const byLabel: Partial<Record<NodeLabel, number>> = {};
  for (const label of NODE_LABELS) {
    const res = await client.query<{ x: Record<string, unknown>[] }>(
      readBatch().varAs("x", g().nWithLabel(label).valueMap()).returning(["x"]).toQueryRequest(),
    ).send();
    byLabel[label] = res.x.length;
  }
  const total = NODE_LABELS.reduce((sum, label) => sum + (byLabel[label] ?? 0), 0);
  return { byLabel, total };
}

export function createMemoryHttp(store: MemoryStore): MemoryHttpService {
  return {
    async handle(method, path, raw) {
      if (path === "/memory/counts" && (method === "GET" || method === "POST")) {
        try {
          return okData(await countsOf(store));
        } catch (e) {
          return err("MEMORY_ERROR", e instanceof Error ? e.message : String(e));
        }
      }
      if (!path.startsWith("/memory/")) return null;
      if (method !== "POST") return err("BAD_REQUEST", "memory endpoints take POST");
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return err("BAD_REQUEST", "memory request body must be JSON");
      }
      try {
        switch (path) {
          case "/memory/recall": {
            const query = String(body.query ?? "");
            if (!query) return err("BAD_REQUEST", "recall requires a query string");
            const hits = await store.recall(query, {
              k: typeof body.k === "number" ? body.k : 5,
              ...(Array.isArray(body.vector) ? { vector: body.vector as number[] } : {}),
            });
            return okData({ hits: hits.map(hitToWire) });
          }
          case "/memory/record": {
            const kind = String(body.kind ?? "");
            const props = (body.props && typeof body.props === "object" ? body.props : {}) as MemoryProps;
            const embeddings = Array.isArray(body.embeddings) ? (body.embeddings as MemoryEmbedding[]) : [];
            const { id } = await store.record(kind as MemoryKind, props, embeddings);
            return okData({ id: idStr(id) });
          }
          case "/memory/link": {
            const from = BigInt(String(body.from ?? "0"));
            const to = BigInt(String(body.to ?? "0"));
            const label = String(body.label ?? "");
            const props = (body.props && typeof body.props === "object" ? body.props : {}) as MemoryProps;
            const { id } = await store.link(from, to, label as never, props);
            return okData({ id: idStr(id) });
          }
          case "/memory/context": {
            const fileRef = typeof body.fileRef === "string" && body.fileRef ? body.fileRef : undefined;
            const ctx = await store.context(fileRef);
            return okData({
              ...(ctx.file ? { file: hitToWire(ctx.file) } : {}),
              contents: ctx.contents.map(hitToWire),
              decisions: ctx.decisions.map(hitToWire),
              tasks: ctx.tasks.map(hitToWire),
            });
          }
          case "/memory/find": {
            const kind = String(body.kind ?? "");
            const prop = String(body.prop ?? "");
            const value = String(body.value ?? "");
            if (!kind || !prop || !value) return err("BAD_REQUEST", "find requires kind, prop, and value");
            const hit = await store.findByProp(kind as MemoryKind, prop, value);
            return okData({ hit: hit ? hitToWire(hit) : null });
          }
          case "/memory/seed": {
            const markdown = String(body.markdown ?? "");
            if (!markdown) return err("BAD_REQUEST", "seed requires markdown");
            const vectors = Array.isArray(body.vectors) ? (body.vectors as number[][]) : undefined;
            const count = await store.seedSkills(markdown, { ...(vectors ? { vectors } : {}) });
            return okData({ count });
          }
          default:
            return null;
        }
      } catch (e) {
        return err("MEMORY_ERROR", e instanceof Error ? e.message : String(e));
      }
    },
  };
}
