/**
 * Task 5: MemoryStore impl backed by embedded HelixDB (research R2, spike).
 *
 * API pinned by the Task 1 spike (2026-08-14, Windows x64, Node 24):
 *
 * - `Client.embedded({ kind: "disk", root, database })` opens an in-process
 *   writer against a filesystem source; `{ kind: "inMemory", database }` is the
 *   hermetic test shape. `root` must exist, so it is mkdir'd before open.
 * - Every query goes through `client.query(batch.toQueryRequest()).send()`;
 *   passing the bare `WriteBatch`/`ReadBatch` throws `missing field
 *   request_type`. Batches are immutable: `writeBatch().varAs(...).varAs(...)`.
 * - Index DDL (`createIndexIfNotExists`) is asynchronous: the send returns
 *   immediately and the build completes in the background. Writes issued during
 *   the build can be silently dropped, so `openHelixMemory` polls each index
 *   until queryable *before* returning (and thus before any write).
 * - A vector-indexed property must itself be a numeric array, so embeddings
 *   live in companion props (`text_vec`) per schema.ts. Vector search projects
 *   `$distance` (not `$score`); full-text search projects `$score`.
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  Client,
  g,
  NodeRef,
  Predicate,
  Projection,
  readBatch,
  writeBatch,
  type NodeId,
  type PropertyValueInput,
  type WriteBatch,
} from "@helix-db/helix-db";
import type { Embedder } from "./embed.js";
import {
  FULL_TEXT_FIELDS,
  FULL_TEXT_INDEXES,
  VECTOR_FIELDS,
  VECTOR_INDEXES,
  vectorPropertyFor,
} from "./schema.js";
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

/** Plan Task 5: database name on the HelixDB disk source. */
const DEFAULT_DATABASE = "figma-harness";
/** How long to wait for an index build before failing open(). */
const INDEX_READY_TIMEOUT_MS = 15_000;
/** Poll interval while waiting for an index build. */
const INDEX_POLL_MS = 50;

/** How many times to retry a write that lost an optimistic transaction. */
const WRITE_CONFLICT_RETRIES = 2;
/** Backoff between conflict retries (HelixDB in-memory engine settles fast). */
const WRITE_CONFLICT_BACKOFF_MS = 10;

/** `HARNESS_DATA_DIR` env, else `<repo>/.harness/data`. */
export function defaultDataDir(): string {
  const fromEnv = process.env.HARNESS_DATA_DIR;
  if (fromEnv) return resolve(fromEnv);
  return resolve(join(process.cwd(), ".harness", "data"));
}

export interface HelixMemoryOptions {
  /** Storage source. Defaults to "disk" (the plan); tests pass "inMemory". */
  kind?: "disk" | "inMemory";
  /** Disk root; defaults to `defaultDataDir()` (HARNESS_DATA_DIR). */
  dataDir?: string;
  /** Database name; defaults to "figma-harness". */
  database?: string;
  /** Embedder used for vector recall and seeding. */
  embedder?: Embedder;
}

type RowMap = Record<string, unknown>;
interface RankedHit {
  id: NodeId;
  score?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Strip virtual fields ($id/$label) out of a valueMap row. */
function propsOf(row: RowMap): MemoryProps {
  const props: MemoryProps = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith("$")) continue;
    props[key] = value;
  }
  return props;
}

function toHit(row: RowMap): MemoryHit {
  return {
    id: row["$id"] as NodeId,
    label: String(row["$label"] ?? ""),
    props: propsOf(row),
  };
}

/** Split markdown into `## heading` sections; whole doc if no headings. */
export function splitSections(markdown: string): { section: string; text: string }[] {
  const sections: { section: string; text: string[] }[] = [];
  let current: { section: string; text: string[] } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line.trim());
    if (heading) {
      current = { section: heading[1].trim(), text: [] };
      sections.push(current);
    } else if (current) {
      current.text.push(line);
    }
  }
  if (sections.length === 0) return [{ section: "root", text: markdown }];
  return sections.map((s) => ({ section: s.section, text: s.text.join("\n").trim() }));
}

/**
 * Open a HelixDB-backed MemoryStore. Applies every index definition at open
 * (create-if-not-exists) and waits for the builds to finish so that later
 * writes are never lost to an in-flight build.
 */
export async function openHelixMemory(
  options: HelixMemoryOptions = {},
): Promise<HelixMemoryStore> {
  const kind = options.kind ?? "disk";
  const database = options.database ?? DEFAULT_DATABASE;
  let client: Client;
  if (kind === "disk") {
    const root = resolve(join(options.dataDir ?? defaultDataDir()));
    mkdirSync(root, { recursive: true });
    client = await Client.embedded({ kind: "disk", root, database });
  } else {
    client = await Client.embedded({ kind: "inMemory", database });
  }
  const store = new HelixMemoryStore(client, options.embedder);
  await store.ensureIndexes();
  return store;
}

export class HelixMemoryStore implements MemoryStore {
  private readonly client: Client;
  private readonly embedder?: Embedder;
  private closed = false;

  constructor(client: Client, embedder?: Embedder) {
    this.client = client;
    this.embedder = embedder;
  }

  // ---- lifecycle ----------------------------------------------------------

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.client.close();
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("MemoryStore is closed");
  }

  // ---- writes -------------------------------------------------------------

  async record(
    kind: MemoryKind,
    props: MemoryProps,
    embeddings: MemoryEmbedding[] = [],
  ): Promise<MemoryRecordResult> {
    this.assertOpen();
    const nodeProps: Record<string, PropertyValueInput> = {
      ...(props as Record<string, PropertyValueInput>),
    };
    for (const emb of embeddings) {
      // Companion prop: HelixDB vector indexes require the property to BE the
      // vector, so `text` stays a string and `text_vec` carries the embedding.
      nodeProps[vectorPropertyFor(emb.property)] = emb.vector as unknown as PropertyValueInput;
    }
    const res = await this.sendWrite<{ n: NodeId[] }>(
      writeBatch().varAs("n", g().addN(kind, nodeProps).id()).returning(["n"]),
    );
    return { id: res.n[0] };
  }

  async link(
    from: NodeId,
    to: NodeId,
    label: MemoryEdgeKind,
    props: MemoryProps = {},
  ): Promise<MemoryRecordResult> {
    this.assertOpen();
    const res = await this.sendWrite<{ e: NodeId[] }>(
      writeBatch()
        .varAs("e", g().n(from).addE(label, to, props as Record<string, PropertyValueInput>).id())
        .returning(["e"]),
    );
    return { id: res.e[0] };
  }

  async seedSkills(markdown: string, options: SeedOptions = {}): Promise<number> {
    this.assertOpen();
    const sections = splitSections(markdown);
    // Idempotent: replace the whole Skill population on every call.
    await this.sendWrite(writeBatch().varAs("d", g().nWithLabel("Skill").drop()));
    let wb = writeBatch();
    const names: string[] = [];
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      const props: Record<string, PropertyValueInput> = { text: s.text, section: s.section };
      const supplied = options.vectors?.[i];
      const vector = supplied ?? (this.embedder ? await this.embedder.embed(s.text) : undefined);
      if (vector) {
        props[vectorPropertyFor("text")] = vector as unknown as PropertyValueInput;
      }
      wb = wb.varAs(`skill${i}`, g().addN("Skill", props).id());
      names.push(`skill${i}`);
    }
    if (sections.length > 0) await this.sendWrite(wb.returning(names));
    return sections.length;
  }

  // ---- reads --------------------------------------------------------------

  async recall(query: string, options: RecallOptions = {}): Promise<MemoryHit[]> {
    this.assertOpen();
    const k = Math.max(1, Math.floor(options.k ?? 5));
    const ranked: RankedHit[] = [];
    const seen = new Set<string>();

    // Vector path: cosine search over each declared vector index.
    const vec = options.vector ?? (this.embedder ? await this.embedder.embed(query) : undefined);
    if (vec) {
      for (const field of VECTOR_FIELDS) {
        let rows: { h: { id: NodeId; distance?: number }[] };
        try {
          rows = await this.client.query<{ h: { id: NodeId; distance?: number }[] }>(
            readBatch()
              .varAs(
                "h",
                g()
                  .vectorSearchNodes(field.label, field.vectorProperty, vec, k)
                  .project([
                    Projection.property("$id", "id"),
                    Projection.property("$distance", "distance"),
                  ]),
              )
              .returning(["h"])
              .toQueryRequest(),
          ).send();
        } catch {
          continue; // index absent or empty: this field contributes nothing
        }
        for (const r of rows.h) {
          const key = `${field.label}:${r.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          ranked.push({
            id: r.id,
            score: r.distance === undefined ? undefined : 1 - r.distance,
          });
        }
      }
    }

    // Full-text path: BM25 over each declared text index.
    for (const field of FULL_TEXT_FIELDS) {
      let rows: { h: { id: NodeId; score?: number }[] };
      try {
        rows = await this.client.query<{ h: { id: NodeId; score?: number }[] }>(
          readBatch()
            .varAs(
              "h",
              g()
                .textSearchNodes(field.label, field.property, query, k)
                .project([
                  Projection.property("$id", "id"),
                  Projection.property("$score", "score"),
                ]),
            )
            .returning(["h"])
            .toQueryRequest(),
        ).send();
      } catch {
        continue;
      }
      for (const r of rows.h) {
        const key = `${field.label}:${r.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        ranked.push({ id: r.id, score: r.score });
      }
    }

    const hits = await this.hydrate(ranked);
    return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, k);
  }

  async context(fileRef?: string): Promise<MemoryContext> {
    this.assertOpen();
    const tasks = await this.recentByLabel("Task", 3);
    const decisions = await this.recentByLabel("Decision", 5);
    if (!fileRef) return { contents: [], decisions, tasks };

    const files = await this.client.query<{ f: RowMap[] }>(
      readBatch()
        .varAs(
          "f",
          g().nWithLabel("File").where(Predicate.eq("ref", fileRef)).valueMap(),
        )
        .returning(["f"])
        .toQueryRequest(),
    ).send();
    const fileRow = files.f[0] as RowMap | undefined;
    if (!fileRow) return { contents: [], decisions, tasks };

    const contents = await this.client.query<{ c: RowMap[] }>(
      readBatch()
        .varAs("c", g().n(NodeRef.id(fileRow["$id"] as NodeId)).in("IN_FILE").valueMap())
        .returning(["c"])
        .toQueryRequest(),
    ).send();
    return {
      file: toHit(fileRow),
      contents: contents.c.map(toHit),
      decisions,
      tasks,
    };
  }

  async findByProp(kind: MemoryKind, prop: string, value: string): Promise<MemoryHit | null> {
    this.assertOpen();
    const rows = await this.client.query<{ n: RowMap[] }>(
      readBatch()
        .varAs("n", g().nWithLabel(kind).where(Predicate.eq(prop, value)).valueMap())
        .returning(["n"])
        .toQueryRequest(),
    ).send();
    const row = rows.n[0] as RowMap | undefined;
    return row ? toHit(row) : null;
  }

  // ---- internals ----------------------------------------------------------

  /** Apply every schema index (create-if-not-exists) and await builds. */
  async ensureIndexes(): Promise<void> {
    let wb = writeBatch();
    const all = [...FULL_TEXT_INDEXES, ...VECTOR_INDEXES];
    all.forEach((spec, i) => {
      wb = wb.varAs(`idx${i}`, g().createIndexIfNotExists(spec));
    });
    if (all.length > 0) await this.sendWrite(wb);
    for (const f of FULL_TEXT_FIELDS) {
      await this.waitFor(
        () =>
          this.client.query(
            readBatch()
              .varAs("p", g().textSearchNodes(f.label, f.property, "__helixdb_probe__", 1))
              .returning(["p"])
              .toQueryRequest(),
          ).send(),
        `text index ${f.label}.${f.property}`,
      );
    }
    for (const v of VECTOR_FIELDS) {
      await this.waitFor(
        () =>
          this.client.query(
            readBatch()
              .varAs("p", g().vectorSearchNodes(v.label, v.vectorProperty, unitVector(v.dim), 1))
              .returning(["p"])
              .toQueryRequest(),
          ).send(),
        `vector index ${v.label}.${v.vectorProperty}`,
      );
    }
  }

  private async waitFor(probe: () => Promise<unknown>, what: string): Promise<void> {
    const deadline = Date.now() + INDEX_READY_TIMEOUT_MS;
    for (;;) {
      try {
        await probe();
        return;
      } catch (err) {
        if (Date.now() > deadline) {
          throw new Error(`HelixDB index never became queryable: ${what} (${errorMessage(err)})`);
        }
        await sleep(INDEX_POLL_MS);
      }
    }
  }

  private async recentByLabel(label: string, n: number): Promise<MemoryHit[]> {
    const res = await this.client.query<{ x: RowMap[] }>(
      readBatch().varAs("x", g().nWithLabel(label).valueMap()).returning(["x"]).toQueryRequest(),
    ).send();
    return (res.x as RowMap[])
      .map(toHit)
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(0, n);
  }

  private async hydrate(ranked: RankedHit[]): Promise<MemoryHit[]> {
    if (ranked.length === 0) return [];
    const ids = ranked.map((r) => r.id);
    const res = await this.client.query<{ n: RowMap[] }>(
      readBatch().varAs("n", g().n(NodeRef.ids(ids)).valueMap()).returning(["n"]).toQueryRequest(),
    ).send();
    const byId = new Map<NodeId, RowMap>();
    for (const row of res.n as RowMap[]) byId.set(row["$id"] as NodeId, row);
    const hits: MemoryHit[] = [];
    for (const r of ranked) {
      const row = byId.get(r.id);
      if (!row) continue;
      hits.push({ id: r.id, label: String(row["$label"] ?? ""), props: propsOf(row), score: r.score });
    }
    return hits;
  }

  private async sendWrite<R>(wb: WriteBatch): Promise<R> {
    // HelixDB write transactions are optimistic: back-to-back writes can lose
    // the commit race with "Transaction error: transaction conflict". These are
    // retryable, so re-send (≤ 2 retries, matching the gate policy) before
    // surfacing the error to callers.
    let lastErr: unknown;
    for (let attempt = 0; attempt <= WRITE_CONFLICT_RETRIES; attempt++) {
      try {
        return await this.client.query<R>(wb.toQueryRequest()).send();
      } catch (err) {
        lastErr = err;
        if (!/transaction conflict|transaction error/i.test(errorMessage(err))) throw err;
        if (attempt < WRITE_CONFLICT_RETRIES) await sleep(WRITE_CONFLICT_BACKOFF_MS);
      }
    }
    throw lastErr;
  }
}

function unitVector(dim: number): number[] {
  const v = new Array<number>(dim).fill(0);
  v[0] = 1;
  return v;
}
