/**
 * Task 10 (FR-621): TaskSummary builder + nodeHandles extraction.
 *
 * The worker turns the LLM's raw final message into the canonical summary
 * contract `{ ok, summary, nodeHandles, cost, contextBytes }`. Everything here
 * is deterministic so the result is compact by construction (SC-020):
 *
 * - `nodeHandles` are the `#handle` tokens the agent names in its final
 *   message (e.g. `#1:23`, `#node:7`), deduped, order-preserving, capped at
 *   `MAX_NODE_HANDLES`.
 * - `contextBytes` is the UTF-8 byte length of the *prompt* — the real
 *   main-session cost driver, reported so the flatness gate (SC-021/022) can
 *   assert it stays bounded.
 * - `cost` maps provider token usage into nominal provider units via
 *   `INPUT_TOKENS_PER_1K` / `OUTPUT_TOKENS_PER_1K`; 0 when the impl reports
 *   no usage (unknown is not billable).
 *
 * `buildSummary` always emits a schema-valid `TaskSummary` (it clips the
 * summary to `SUMMARY_MAX_CHARS` and caps handles), except one retryable
 * case: an `ok: true` result with an empty final message is not a summary, it
 * is a failure — `EmptyResultError` is thrown so the orchestration (run.ts)
 * can retry and eventually report `EMPTY_RESULT` instead of a blank success.
 */
import { Buffer } from "node:buffer";
import type { LlmUsage } from "../llm/types.js";
import {
  MAX_NODE_HANDLES,
  SUMMARY_MAX_CHARS,
  type TaskSummary,
} from "../protocol/summary.js";

/** Nominal provider-unit cost per 1k input tokens (exported for tests/gates). */
export const INPUT_TOKENS_PER_1K = 0.001;
/** Nominal provider-unit cost per 1k output tokens (exported for tests/gates). */
export const OUTPUT_TOKENS_PER_1K = 0.002;

/** Thrown when an `ok: true` result carries no final text (retryable). */
export class EmptyResultError extends Error {
  constructor(message = "worker returned an empty final message") {
    super(message);
    this.name = "EmptyResultError";
  }
}

/** UTF-8 byte length of `text` (an ASCII char is 1 byte, é is 2). */
export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * Truncate `text` to at most `max` chars, appending "..." when cut.
 * The marker is ASCII on purpose: a "…" (U+2026) is 3 UTF-8 bytes, which
 * inflates byte-based accounting (contextBytes / main-session payload,
 * SC-020/021/022 flatness) whenever a clipped summary enters memory.
 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return "";
  return max <= 3 ? text.slice(0, max) : `${text.slice(0, max - 3)}...`;
}

/**
 * Extract the `#handle` tokens the agent names in its final message.
 * Handles are alphanumeric runs that may contain `:`, `_` and `-` (Figma node
 * ids like `1:23`, HelixDB ids, or named refs like `skill:gates`). Unique,
 * in first-appearance order, capped at MAX_NODE_HANDLES.
 */
export function extractNodeHandles(finalText: string): string[] {
  const seen = new Set<string>();
  const handles: string[] = [];
  const re = /#([A-Za-z0-9][A-Za-z0-9:_-]*)/g;
  for (const match of finalText.matchAll(re)) {
    const handle = match[1];
    if (seen.has(handle)) continue;
    seen.add(handle);
    handles.push(handle);
    if (handles.length >= MAX_NODE_HANDLES) break;
  }
  return handles;
}

/** Map provider token usage into nominal cost (0 when usage is absent). */
export function costFromUsage(usage: LlmUsage | undefined): number {
  if (!usage) return 0;
  const prompt = ((usage.promptTokens ?? 0) / 1000) * INPUT_TOKENS_PER_1K;
  const completion = ((usage.completionTokens ?? 0) / 1000) * OUTPUT_TOKENS_PER_1K;
  return Math.round((prompt + completion) * 1e6) / 1e6;
}

export interface BuildSummaryOptions {
  /** Whether the attempt succeeded (ok:false requires `reason`). */
  ok: boolean;
  /** The LLM's raw final message (source of `summary` and `nodeHandles`). */
  finalText: string;
  /** The prompt this result answers (source of `contextBytes`). */
  prompt: string;
  /** Token usage reported by the impl (source of `cost`). */
  usage?: LlmUsage;
  /** Stable failure reason, required when ok is false (e.g. NO_PLUGIN). */
  reason?: string;
}

/** Build a schema-valid TaskSummary from a single LLM attempt. */
export function buildSummary(options: BuildSummaryOptions): TaskSummary {
  const { ok, finalText, prompt, usage } = options;
  const nodeHandles = extractNodeHandles(finalText);
  const contextBytes = utf8Bytes(prompt);
  const cost = costFromUsage(usage);
  const summary = clip(finalText.trim(), SUMMARY_MAX_CHARS);

  if (ok) {
    if (summary.length === 0) throw new EmptyResultError();
    return { ok: true, summary, nodeHandles, cost, contextBytes };
  }
  if (!options.reason || options.reason.length === 0) {
    throw new Error("buildSummary: reason is required when ok is false");
  }
  return { ok: false, summary, nodeHandles, cost, contextBytes, reason: options.reason };
}