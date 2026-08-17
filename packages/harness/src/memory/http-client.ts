/**
 * Thin-client memory over the main bridge (single-owner HelixDB, FR-610).
 *
 * `figma-harness` never opens the embedded HelixDB itself: the main bridge
 * server (the singleton spawned/revived by the shared supervisor) owns the
 * only connection. This class forwards every MemoryStore op to the bridge's
 * `/memory/*` HTTP surface (see packages/server/src/memory-http.ts) and
 * implements the `Bridge` ping seam for `figma.status` — the same loopback
 * base URL `ensureBridge()` hands the worker thin client.
 *
 * Embedding stays here (the caller's process, per `HARNESS_EMBEDDER`): the
 * query vector for `recall` and per-section vectors for `seedSkills` are
 * computed by this client and sent over JSON, so the bridge never loads the
 * HF model. `close()` is a no-op — the client does not own the connection.
 */
import type { Bridge, BridgePing } from "../tools/helpers.js";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Embedder } from "./embed.js";
import type {
  MemoryContext,
  MemoryEdgeKind,
  MemoryEmbedding,
  MemoryHit,
  MemoryKind,
  MemoryProps,
  MemoryRecordResult,
  MemoryStore,
  RecallOptions,
  SeedOptions,
} from "./store.js";

export interface WireHit {
  id: string;
  label: string;
  props: MemoryProps;
  score?: number;
}

/**
 * Bridge entry for the current layout: the built server bundle when present
 * (dist/index.js), otherwise the server source run via tsx (dev/vitest).
 * Harness `src/memory/` (this module) and `dist/` are both three levels
 * under `packages/`, so `../../../server/...` resolves in every layout.
 */
export function harnessBridgeEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../../../server/dist/index.js"),
    resolve(here, "../../../server/src/index.ts"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

const fromId = (id: unknown): number | bigint => {
  const s = String(id);
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : BigInt(s);
};

function unwrap(body: unknown): unknown {
  const b = body as { ok?: boolean; data?: unknown; error?: { code?: string; message?: string } } | null;
  if (!b || b.ok !== true) {
    const e = b?.error;
    throw new Error(e?.message ?? "memory request failed");
  }
  return b.data;
}

export class HttpMemoryStore implements MemoryStore {
  constructor(
    private readonly baseUrl: string,
    private readonly embedder?: Embedder,
  ) {}

  // ---- reads -------------------------------------------------------------

  async recall(query: string, options: RecallOptions = {}): Promise<MemoryHit[]> {
    const vector = options.vector ?? (this.embedder ? await this.embedder.embed(query) : undefined);
    const data = (await this.post("/memory/recall", {
      query,
      k: options.k,
      ...(vector ? { vector } : {}),
    })) as { hits?: WireHit[] };
    return (data.hits ?? []).map((h) => ({
      id: fromId(h.id),
      label: h.label,
      props: h.props ?? {},
      ...(typeof h.score === "number" ? { score: h.score } : {}),
    }));
  }

  async context(fileRef?: string): Promise<MemoryContext> {
    const data = (await this.post("/memory/context", { fileRef })) as {
      file?: WireHit;
      contents?: WireHit[];
      decisions?: WireHit[];
      tasks?: WireHit[];
    };
    const hit = (h: WireHit): MemoryHit => ({ id: fromId(h.id), label: h.label, props: h.props ?? {} });
    return {
      ...(data.file ? { file: hit(data.file) } : {}),
      contents: (data.contents ?? []).map(hit),
      decisions: (data.decisions ?? []).map(hit),
      tasks: (data.tasks ?? []).map(hit),
    };
  }

  async findByProp(kind: MemoryKind, prop: string, value: string): Promise<MemoryHit | null> {
    const data = (await this.post("/memory/find", { kind, prop, value })) as { hit?: WireHit } | null;
    if (!data?.hit) return null;
    return { id: fromId(data.hit.id), label: data.hit.label, props: data.hit.props ?? {} };
  }

  /** Full per-label counts (figma.status), served by the bridge store owner. */
  async countNodesByLabel(): Promise<{ byLabel: Partial<Record<MemoryKind, number>>; total: number }> {
    const data = (await this.post("/memory/counts", {})) as {
      byLabel?: Partial<Record<MemoryKind, number>>;
      total?: number;
    };
    return { byLabel: data.byLabel ?? {}, total: data.total ?? 0 };
  }

  // ---- writes ------------------------------------------------------------

  async record(
    kind: MemoryKind,
    props: MemoryProps,
    embeddings: MemoryEmbedding[] = [],
  ): Promise<MemoryRecordResult> {
    const data = (await this.post("/memory/record", { kind, props, embeddings })) as { id?: string };
    return { id: fromId(data.id) };
  }

  async link(
    from: number | bigint,
    to: number | bigint,
    label: MemoryEdgeKind,
    props: MemoryProps = {},
  ): Promise<MemoryRecordResult> {
    const data = (await this.post("/memory/link", { from: String(from), to: String(to), label, props })) as {
      id?: string;
    };
    return { id: fromId(data.id) };
  }

  async seedSkills(markdown: string, options: SeedOptions = {}): Promise<number> {
    const data = (await this.post("/memory/seed", { markdown, vectors: options.vectors })) as {
      count?: number;
    };
    return data.count ?? 0;
  }

  /** No-op: the bridge owns the HelixDB connection (single-owner, FR-620). */
  async close(): Promise<void> {
    // intentionally empty — closing here would drop the shared DB under the
    // running bridge, which other clients may still be using.
  }

  // ---- transport ---------------------------------------------------------

  private async post(path: string, payload: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new Error(`harness memory bridge ${this.baseUrl} unreachable: ${(err as Error).message}`);
    }
    const body = await res.json().catch(() => null);
    if (!res.ok && body === null) {
      throw new Error(`memory request failed (http ${res.status})`);
    }
    return unwrap(body);
  }
}

/** `figma.status` bridge seam: ping the now-reachable singleton bridge. */
export class HttpBridge implements Bridge {
  constructor(private readonly baseUrl: string) {}

  async ping(): Promise<BridgePing> {
    const started = Date.now();
    try {
      const res = await fetch(`${this.baseUrl}/health`);
      if (!res.ok) return { connected: false, latencyMs: Date.now() - started, message: `bridge /health ${res.status}` };
      const body = (await res.json()) as { ok?: boolean; connected?: boolean };
      return {
        connected: body.connected === true,
        latencyMs: Date.now() - started,
        message: body.connected === true ? undefined : "bridge up, but no Figma plugin connected",
      };
    } catch (err) {
      return { connected: false, latencyMs: Date.now() - started, message: (err as Error).message };
    }
  }
}
