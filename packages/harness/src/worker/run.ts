/**
 * Task 10 (FR-602/603, SC-025): worker orchestration.
 *
 * `runWorker` is the stateless worker core: recall the compact working set
 * from HelixDB -> build the prompt (working set + gates card + brief) ->
 * `LlmCpu.run` -> validate the TaskSummary -> retry at most 2 times on
 * retryable failures (gates.MAX_RETRIES) -> persist the Task/Decision nodes
 * + embeddings -> return the summary.
 *
 * Retryable failures (each may be retried, then reported as a stable reason
 * instead of a raw stack, FR-604/621):
 * - `LLM_ERROR`        — the LlmCpu impl threw (transport/spawn/provider).
 * - `EMPTY_RESULT`     — the LLM returned no final text (buildSummary threw).
 * - `SUMMARY_INVALID`  — the built summary failed TaskSummarySchema (defense;
 *                        buildSummary is valid by construction today).
 *
 * On success the run persists a Task node (brief + embedding) and a Decision
 * node (summary + embedding) linked `DECIDED_IN`, so later sessions can
 * recall the decision with provenance (FR-614, SC-023/025). Nothing is
 * persisted for a failed task — next task resumes from the graph (SC-025).
 *
 * The Figma bridge is deliberately NOT a dependency of this core: the LLM
 * impl owns bridge access (FR-602/603), so swaps (jcode sub-agent today,
 * direct daemon later) never touch orchestration.
 */
import { LocalEmbedder, type Embedder } from "../memory/embed.js";
import type { MemoryStore } from "../memory/store.js";
import { auditFirstRule } from "../gates/audit.js";
import { batchRule } from "../gates/batch.js";
import { consentRule } from "../gates/consent.js";
import { retryAllowed, retryRule } from "../gates/retry.js";
import { undoRule } from "../gates/undo.js";
import { readBackRule } from "../gates/verify.js";
import type { LlmCpu, LlmUsage } from "../llm/types.js";
import { TaskSummarySchema, type TaskSummary } from "../protocol/summary.js";
import { assembleWorkingSet, WORKING_SET_MAX_CHARS } from "./context.js";
import { buildSummary, EmptyResultError } from "./summarize.js";

/** Stable reasons the worker reports when retries are exhausted (FR-621). */
export type RetryableReason = "LLM_ERROR" | "EMPTY_RESULT" | "SUMMARY_INVALID";

/** Thrown when a built summary fails TaskSummarySchema (retryable, defense). */
export class SummaryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SummaryValidationError";
  }
}

export interface WorkerRunOptions {
  store: MemoryStore;
  llm: LlmCpu;
  /** What the worker should do (TaskBrief.brief). */
  brief: string;
  /** Optional Figma file reference to scope the working set. */
  fileRef?: string;
  /** Tail of recent commands to include in the working set. */
  commandTail?: string[];
  /** One-line node handles the worker may reference. */
  nodeHandles?: string[];
  /** Embedder for persisting Task/Decision vectors. Defaults to LocalEmbedder
   * (SC-024), matching harness-control/seed so every writer stays in the same
   * vector space. Pass TestEmbedder explicitly for hermetic tests. */
  embedder?: Embedder;
}

/** Task + Decision node ids persisted on success (SC-025). */
export interface PersistedRun {
  taskId: number | bigint;
  decisionId: number | bigint;
}

export interface WorkerRunResult {
  /** The canonical summary contract returned to the main session (FR-621). */
  summary: TaskSummary;
  /** Number of LLM attempts (1 + retries already performed). */
  attempts: number;
  /** Persisted Task/Decision nodes on success; null after a failed task. */
  persisted: PersistedRun | null;
}

/** The six deterministic gates as one compact rule card (FR-604). */
export function gatesCard(): string {
  return [
    auditFirstRule(),
    batchRule(),
    consentRule(),
    readBackRule(),
    undoRule(),
    retryRule(),
  ].join("\n");
}

/** Build the worker prompt: working set + gates card + brief. */
export function buildWorkerPrompt(workingSetText: string, brief: string): string {
  return [
    "You are a stateless Figma worker. Complete the brief using only the working",
    "set below, the gates, and your tool access. Keep the final message short;",
    "reference nodes as #handle tokens (e.g. #1:23).",
    "",
    `WORKING SET (<= ${WORKING_SET_MAX_CHARS} chars):`,
    workingSetText,
    "",
    "GATES:",
    gatesCard(),
    "",
    "BRIEF:",
    brief,
  ].join("\n");
}

type AttemptOk = { ok: true; summary: TaskSummary };
type AttemptFail = { ok: false; reason: RetryableReason; usage?: LlmUsage };
type Attempt = AttemptOk | AttemptFail;

/** Run the worker orchestration and return the validated summary. */
export async function runWorker(options: WorkerRunOptions): Promise<WorkerRunResult> {
  const { store, llm, brief } = options;
  const embedder = options.embedder ?? new LocalEmbedder();

  const ws = await assembleWorkingSet({
    store,
    brief,
    fileRef: options.fileRef,
    commandTail: options.commandTail,
    nodeHandles: options.nodeHandles,
  });
  const prompt = buildWorkerPrompt(ws.text, brief);

  let retries = 0;
  for (;;) {
    const attempt = await attemptOnce(llm, prompt);
    if (attempt.ok) {
      const persisted = await persistRun(store, embedder, brief, attempt.summary);
      return { summary: attempt.summary, attempts: retries + 1, persisted };
    }
    if (retryAllowed(retries)) {
      retries += 1;
      continue;
    }
    // Retries exhausted: report the reason, never the raw stack (FR-604).
    const failureText = `worker failed after ${retries + 1} attempt(s): ${attempt.reason}`;
    const summary = buildSummary({
      ok: false,
      finalText: failureText,
      prompt,
      usage: attempt.usage,
      reason: attempt.reason,
    });
    return { summary, attempts: retries + 1, persisted: null };
  }
}

/** One LLM attempt: run, build, validate. All failures are classified. */
async function attemptOnce(llm: LlmCpu, prompt: string): Promise<Attempt> {
  let usage: LlmUsage | undefined;
  try {
    const result = await llm.run(prompt);
    usage = result.usage;
    const built = buildSummary({ ok: true, finalText: result.text, prompt, usage });
    const parsed = TaskSummarySchema.safeParse(built);
    if (!parsed.success) throw new SummaryValidationError(parsed.error.message);
    return { ok: true, summary: parsed.data };
  } catch (err) {
    return { ok: false, reason: classifyError(err), usage };
  }
}

function classifyError(err: unknown): RetryableReason {
  if (err instanceof EmptyResultError) return "EMPTY_RESULT";
  if (err instanceof SummaryValidationError) return "SUMMARY_INVALID";
  return "LLM_ERROR";
}

/** Persist the Task -> Decision chain with embeddings (FR-614). */
async function persistRun(
  store: MemoryStore,
  embedder: Embedder,
  brief: string,
  summary: TaskSummary,
): Promise<PersistedRun> {
  const task = await store.record(
    "Task",
    { brief, ok: summary.ok, summary: summary.summary },
    [{ property: "brief", vector: await embedder.embed(brief) }],
  );
  const decision = await store.record(
    "Decision",
    { text: summary.summary, taskId: String(task.id) },
    [{ property: "text", vector: await embedder.embed(summary.summary) }],
  );
  await store.link(decision.id, task.id, "DECIDED_IN");
  return { taskId: task.id, decisionId: decision.id };
}