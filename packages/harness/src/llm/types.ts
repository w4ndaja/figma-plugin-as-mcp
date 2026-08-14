/**
 * Task 9: LlmCpu seam — the single interface the harness uses to invoke an
 * LLM. Research R4 pins two implementations behind this seam:
 *
 * - impl A `JcodeLlmCpu` (src/llm/jcode.ts): worker = one headless
 *   `jcode run --json <message>` process per task; context is discarded when
 *   the process exits (stateless CPU over persistent disk).
 * - impl B `DirectLlmCpu` (src/llm/direct.ts): direct-provider daemon,
 *   deferred; interface-complete stub that throws NOT_IMPLEMENTED.
 *
 * The worker orchestration (Task 10) depends only on this interface, so the
 * daemon can replace the spawn path without touching worker code.
 */

export interface LlmUsage {
  /** Tokens consumed by the prompt (mapped from provider input_tokens). */
  promptTokens?: number;
  /** Tokens consumed by the completion (mapped from provider output_tokens). */
  completionTokens?: number;
}

export interface LlmResult {
  /** The final summary/answer text the worker should act on. */
  text: string;
  /** Token usage when the implementation/provider reports it. */
  usage?: LlmUsage;
}

/**
 * A stateless LLM "CPU": prompt in, compact result out. Implementations own
 * their transport (subprocess spawn, provider API, or fake in tests).
 */
export interface LlmCpu {
  run(prompt: string): Promise<LlmResult>;
}
