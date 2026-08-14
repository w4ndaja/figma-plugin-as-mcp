/**
 * Task 4 (FR-621): TaskSummary — the canonical worker result contract.
 *
 * The worker returns exactly `{ ok, summary, nodeHandles, cost, contextBytes }`
 * to the main session (SC-020: main-session context is O(summary), not O(ops)).
 * Caps keep it compact by construction: summary ≤ 400 chars, nodeHandles ≤ 20,
 * metrics non-negative. `reason` is required exactly when `ok` is false — the
 * worker reports a stable reason (e.g. `NO_PLUGIN`) instead of a raw stack,
 * and success summaries never carry one (discriminated union).
 */
import { z } from "zod";

/** Hard cap on summary length (chars). Exported for enforcement + flatness gate. */
export const SUMMARY_MAX_CHARS = 400;

/** Hard cap on nodeHandles returned per task. Exported for enforcement + flatness gate. */
export const MAX_NODE_HANDLES = 20;

const TaskSummaryBase = z.object({
  summary: z.string().max(SUMMARY_MAX_CHARS),
  nodeHandles: z.array(z.string()).max(MAX_NODE_HANDLES),
  /** Token cost in provider units; non-negative, finite. */
  cost: z.number().nonnegative().finite(),
  /** Worker prompt size in bytes; non-negative whole bytes. */
  contextBytes: z.number().int().nonnegative(),
});

export const TaskSummarySchema = z.discriminatedUnion("ok", [
  TaskSummaryBase.extend({ ok: z.literal(true) }).strict(),
  TaskSummaryBase.extend({
    ok: z.literal(false),
    reason: z.string().min(1, "reason is required when ok is false"),
  }).strict(),
]);

export type TaskSummary = z.infer<typeof TaskSummarySchema>;
