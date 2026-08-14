/**
 * Task 5: memory schema — labels, edges, and index definitions (research R5).
 *
 * Full-text indexes: Node.name, Skill.text, Decision.text.
 * Vector indexes:   Decision.text, Task.brief, Skill.text, Node.name.
 *
 * HelixDB requires a vector-indexed property to *be* the numeric array (the
 * probe on 2026-08-14 failed writes that stored a string in a vector-indexed
 * property), so a text property cannot simultaneously carry full-text and
 * vector indexes. Embeddings therefore live in companion properties named
 * `<textProperty>_vec` (see `vectorPropertyFor`); the adapter and recall layer
 * map text properties to their companions via `VECTOR_FIELDS`.
 */
import { IndexSpec, VectorDistanceMetric } from "@helix-db/helix-db";
import { EMBED_DIM } from "./embed.js";

/** Node labels of the harness design graph (R5). */
export const NODE_LABELS = [
  "File",
  "Node",
  "Component",
  "Variable",
  "Style",
  "Skill",
  "Task",
  "Decision",
] as const;
export type NodeLabel = (typeof NODE_LABELS)[number];

/** Edge labels of the harness design graph (R5). */
export const EDGE_LABELS = [
  "PARENT_OF",
  "INSTANCE_OF",
  "BINDS",
  "TOUCHED_BY",
  "DECIDED_IN",
  "IN_FILE",
] as const;
export type EdgeLabel = (typeof EDGE_LABELS)[number];

export interface FullTextField {
  label: NodeLabel;
  property: string;
}

/** BM25 full-text indexed fields (R5). */
export const FULL_TEXT_FIELDS: readonly FullTextField[] = [
  { label: "Node", property: "name" },
  { label: "Skill", property: "text" },
  { label: "Decision", property: "text" },
];

export interface VectorField {
  label: NodeLabel;
  /** The human-readable text property (e.g. Decision.text). */
  textProperty: string;
  /** The companion property that actually holds the embedding array. */
  vectorProperty: string;
  dim: number;
}

/** Cosine-similarity vector indexed fields (R5), via companion properties. */
export const VECTOR_FIELDS: readonly VectorField[] = [
  { label: "Decision", textProperty: "text", vectorProperty: "text_vec", dim: EMBED_DIM },
  { label: "Task", textProperty: "brief", vectorProperty: "brief_vec", dim: EMBED_DIM },
  { label: "Skill", textProperty: "text", vectorProperty: "text_vec", dim: EMBED_DIM },
  { label: "Node", textProperty: "name", vectorProperty: "name_vec", dim: EMBED_DIM },
];

/** Companion property that carries the embedding for a text property. */
export function vectorPropertyFor(textProperty: string): string {
  return `${textProperty}_vec`;
}

/** DDL specs applied at open (idempotent: create-if-not-exists). */
export const FULL_TEXT_INDEXES: readonly IndexSpec[] = FULL_TEXT_FIELDS.map((f) =>
  IndexSpec.nodeText(f.label, f.property),
);
export const VECTOR_INDEXES: readonly IndexSpec[] = VECTOR_FIELDS.map((f) =>
  IndexSpec.nodeVector(f.label, f.vectorProperty, f.dim, VectorDistanceMetric.Cosine),
);
