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
  /** Idempotent: replace all Skill nodes with one per `## section` chunk. */
  seedSkills(markdown: string): Promise<number>;
  /** Release the underlying storage handle. */
  close(): Promise<void>;
}