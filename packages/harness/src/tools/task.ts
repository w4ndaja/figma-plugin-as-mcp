/**
 * Task 11 (FR-622): `figma.task` — spawn the Task 10 worker and return the
 * canonical summary.
 *
 * The handler validates the TaskBrief (brief required, fileRef/retries
 * optional), hands it to the shared `runWorker` orchestration, and returns
 * only `{ summary, attempts }` to the main session — never any Figma
 * verbosity (SC-020). The worker persists the Task -> Decision chain itself
 * (FR-614), so later `figma.recall` calls find the decision with provenance.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TaskBriefSchema } from "../protocol/brief.js";
import { runWorker } from "../worker/run.js";
import { err, ok, register, type HarnessDeps } from "./helpers.js";

export function registerTask(server: McpServer, deps: HarnessDeps): void {
  register(
    server,
    "figma.task",
    "Spawn a stateless worker for a Figma brief and return the compact summary. " +
      "The worker runs in its own process with bounded context (FR-602) and " +
      "persists decisions to memory (FR-614). Returns { summary, attempts }.",
    TaskBriefSchema,
    async (params) => {
      const parsed = TaskBriefSchema.safeParse(params);
      if (!parsed.success) return err("VALIDATION_ERROR", parsed.error.message);
      const { brief, fileRef } = parsed.data;
      // The protocol requires non-empty brief; whitespace-only is empty in
      // spirit and would produce a degenerate worker run.
      if (brief.trim().length === 0) {
        return err("VALIDATION_ERROR", "brief must be non-empty");
      }
      const result = await runWorker({
        store: deps.store,
        llm: deps.llm,
        brief,
        fileRef,
      });
      return ok({ summary: result.summary, attempts: result.attempts });
    },
  );
}