/**
 * Task 11 (FR-623): `figma.recall` — semantic recall with provenance.
 *
 * `MemoryStore.recall` already merges vector + full-text hits; this tool only
 * renders them compactly: one hit per line with `what` (label + clipped text),
 * `where` (id + context props like section/fileRef/taskId) and `why` (score).
 * The k default (5) and the 20-hit cap keep the main-session surface flat
 * (SC-020); long texts are clipped with `clip` from worker/summarize.ts.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { MemoryHit } from "../memory/store.js";
import { clip } from "../worker/summarize.js";
import { err, ok, register, type HarnessDeps } from "./helpers.js";

const RecallSchema = z.object({
  /** The semantic question to recall against HelixDB memory. Non-empty. */
  question: z.string().min(1, "question must be non-empty"),
  /** Top-k hits to return (1..20, default 5). */
  k: z.number().int().min(1).max(20).optional(),
});

/** Provenance fields we surface from a hit's props (what/where/when/why). */
const PROVENANCE_KEYS = [
  "section", // Skill section (e.g. "gates")
  "fileRef", // Figma file reference
  "ref", // File node ref
  "taskId", // Decision -> Task link
  "kind", // node kind (component/variable/style)
  "file", // figma-memory record file note
  "ok", // task outcome
] as const;

export interface RecallHit {
  id: string;
  label: string;
  /** Clipped text content (Decision.text / Skill.text / Node.name / brief). */
  text: string;
  /** Similarity (vector) or BM25 score (full-text); null when absent. */
  score: number | null;
  /** Compact provenance: context props that tell where/when the hit lives. */
  provenance: Record<string, unknown>;
}

/** Render one MemoryHit compactly with provenance. */
export function renderHit(hit: MemoryHit): RecallHit {
  const text = String(hit.props.text ?? hit.props.name ?? hit.props.brief ?? "");
  const provenance: Record<string, unknown> = {};
  for (const key of PROVENANCE_KEYS) {
    const v = hit.props[key];
    if (v !== undefined && v !== null) provenance[key] = v;
  }
  return {
    id: String(hit.id),
    label: hit.label,
    text: clip(text, 200),
    score: hit.score ?? null,
    provenance,
  };
}

export function registerRecall(server: McpServer, deps: HarnessDeps): void {
  register(
    server,
    "figma.recall",
    "Semantic recall over harness memory (HelixDB). Returns compact hits with " +
      "provenance: label, id, clipped text, score, and context props " +
      "(FR-623).",
    RecallSchema,
    async (params) => {
      const parsed = RecallSchema.safeParse(params);
      if (!parsed.success) return err("VALIDATION_ERROR", parsed.error.message);
      const { question, k } = parsed.data;
      const hits = await deps.store.recall(question, { k: k ?? 5 });
      return ok({ question, hits: hits.map(renderHit) });
    },
  );
}