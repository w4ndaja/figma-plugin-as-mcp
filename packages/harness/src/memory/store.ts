/**
 * Task 5: MemoryStore — the harness memory seam (research R1/R4).
 *
 * The worker (and the figma-memory MCP tools) depend only on this interface,
 * never on HelixDB directly, so the storage backend stays swappable.
 *
 * `link` extends the minimal recall/record/context/seedSkills/close surface to
 * cover the R5 edge labels: the design graph is only useful once nodes can be
 * connected (PARENT_OF, INSTANCE_OF, BINDS, TOUCHED_BY, DECIDED_IN, IN_FILE).
 */
import type { Embedder } from "./embed.js";
import type { EdgeLabel, NodeLabel } from "./schema.js";

export type MemoryKind = NodeLabel;
export type MemoryEdgeKind = EdgeLabel;

/** Flat property bag written onto a node (strings, numbers, bools, arrays). */
export type MemoryProps = Record<string, unknown>;

/** Optional vector attachment for a text property (e.g. Decision.text). */
export interface MemoryEmbedding {
  /** Text property this vector embeds (e.g. "text", "name", "brief"). */
  property: string;
  vector: number[];
}

/** One recall hit with provenance. */
export interface MemoryHit {
  id: number | bigint;
  label: string;
  props: MemoryProps;
  /** Cosine similarity for vector hits; BM25 score for full-text hits. */
  score?: number;
}

export interface MemoryRecordResult {
  id: number | bigint;
}

export interface RecallOptions {
  /** Top-k hits to return. Defaults to 5. */
  k?: number;
  /**
   * Pre-computed embedding of `query`, supplied by the caller (thin-client
   * mode). When present, the store skips its own embedder for the query and
   * runs the vector path with this vector — so a remote store (owned by the
   * bridge) never needs the embedding model, only the caller does.
   */
  vector?: number[];
}

/** Options for seeding Skill sections (thin-client mode). */
export interface SeedOptions {
  /**
   * Pre-computed embeddings of each `## section` text, in section order.
   * When present the store skips its own embedder (caller owns the model).
   */
  vectors?: number[][];
}

/** Compact working-set view used to bound worker context (flatness, SC-02x). */
export interface MemoryContext {
  /** The File node for `context(fileRef)`, when one matches ref. */
  file?: MemoryHit;
  /** Nodes linked to the file via IN_FILE (empty without a fileRef). */
  contents: MemoryHit[];
  /** Most recent decisions (by write order). */
  decisions: MemoryHit[];
  /** Most recent tasks (by write order). */
  tasks: MemoryHit[];
}

export interface MemoryStore {
  /** Semantic recall: vector search plus full-text, merged top-k. */
  recall(query: string, options?: RecallOptions): Promise<MemoryHit[]>;
  /** Write a node (e.g. File, Node, Component, Skill, Task, Decision). */
  record(
    kind: MemoryKind,
    props: MemoryProps,
    embeddings?: MemoryEmbedding[],
  ): Promise<MemoryRecordResult>;
  /** Create an edge `from -> to` with one of the R5 edge labels. */
  link(
    from: number | bigint,
    to: number | bigint,
    label: MemoryEdgeKind,
    props?: MemoryProps,
  ): Promise<MemoryRecordResult>;
  /** Compact file/decision/task working set for the worker. */
  context(fileRef?: string): Promise<MemoryContext>;
  /**
   * Find the first node of `kind` whose string `prop` equals `value`
   * (e.g. figmaId on File/Node/Component). Used by the bridge's automatic
   * graph recorder for idempotent upserts; returns null when absent.
   */
  findByProp(kind: MemoryKind, prop: string, value: string): Promise<MemoryHit | null>;
  /** Idempotent: replace all Skill nodes with one per `## section` chunk. */
  seedSkills(markdown: string, options?: SeedOptions): Promise<number>;
  /** Release the underlying storage handle. */
  close(): Promise<void>;
}
