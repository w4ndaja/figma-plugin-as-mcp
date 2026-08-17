/**
 * Task 11 (FR-622): `figma.task` — spawn the Task 10 worker and return the
 * canonical summary.
 *
 * The handler validates the TaskBrief (brief required, fileRef/retries
 * optional), hands it to the shared `runWorker` orchestration, and returns
 * only `{ summary, attempts }` to the main session — never any Figma
 * verbosity (SC-020). The worker persists the Task -> Decision chain itself
 * (FR-614), so later `figma.recall` calls find the decision with provenance.
 *
 * `wait` (default true) is the blocking path: await the summary and return
 * it (FR-622). Set `wait: false` for MCP hosts whose request window cannot
 * span a full worker roundtrip (e.g. a 60s client timeout): the run starts
 * detached, the call returns `{ started: true }` immediately, and the main
 * session polls `figma.status` for the `active` run state (same process,
 * `src/tools/active.ts`). Either way the worker persists to HelixDB and the
 * main session never sees Figma tool results.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TaskBriefSchema } from "../protocol/brief.js";
import { runWorker } from "../worker/run.js";
import { err, ok, register, type HarnessDeps } from "./helpers.js";
import { markFailed, markFinished, markStarted } from "./active.js";

const TaskSchema = TaskBriefSchema.extend({ wait: z.boolean().optional() });

export function registerTask(server: McpServer, deps: HarnessDeps): void {
  register(
    server,
    "figma.task",
    "Spawn a stateless worker for a Figma brief and return the compact summary. " +
      "The worker runs in its own process with bounded context (FR-602) and " +
      "persists decisions to memory (FR-614). Pass wait:false to start the " +
      "worker detached and poll figma.status instead of awaiting (MCP request " +
      "windows shorter than a full worker roundtrip). Returns " +
      "{ summary, attempts } when wait is true, { started: true } otherwise.",
    TaskSchema,
    async (params) => {
      const parsed = TaskSchema.safeParse(params);
      if (!parsed.success) return err("VALIDATION_ERROR", parsed.error.message);
      const { brief, fileRef, wait } = parsed.data;
      // The protocol requires non-empty brief; whitespace-only is empty in
      // spirit and would produce a degenerate worker run.
      if (brief.trim().length === 0) {
        return err("VALIDATION_ERROR", "brief must be non-empty");
      }
      if (wait === false) {
        const active = markStarted();
        void runWorker({
          store: deps.store,
          llm: deps.llm,
          brief,
          fileRef,
        })
          .then((r) => markFinished({ summary: r.summary, attempts: r.attempts }))
          .catch((e: unknown) =>
            markFailed(e instanceof Error ? e.message : String(e)),
          );
        return ok({
          started: true,
          at: active.startedAt,
          poll: "figma.status",
        });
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