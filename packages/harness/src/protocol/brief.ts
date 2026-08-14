/**
 * Task 4 (FR-621): TaskBrief — the worker input contract.
 *
 * The main session sends a compact brief (plus optional file reference and
 * retry request) to `figma.task`; the harness spawns a worker around it and
 * never echoes the full brief back into main-session context.
 */
import { z } from "zod";

export const TaskBriefSchema = z.object({
  /** What the worker should do. Non-empty. */
  brief: z.string().min(1, "brief must be non-empty"),
  /** Optional Figma file reference to scope the working set. */
  fileRef: z.string().optional(),
  /** Optional requested retries for the worker loop (gates cap at 2). */
  retries: z.number().int().min(0).optional(),
});

export type TaskBrief = z.infer<typeof TaskBriefSchema>;
