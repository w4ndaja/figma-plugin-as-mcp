/**
 * Task 9: LlmCpu impl B — direct provider daemon (deferred).
 *
 * Interface-complete stub. Research R4 approach 2 (long-lived daemon talking
 * to the provider API directly) is a later implementation of the same
 * `LlmCpu` seam, not a rewrite: swap `JcodeLlmCpu` for `DirectLlmCpu` in the
 * worker and nothing else changes. Until then every call throws.
 */
import type { LlmCpu, LlmResult } from "./types.js";

export const NOT_IMPLEMENTED =
  "NOT_IMPLEMENTED: direct provider daemon deferred (research R4, approach 2); use JcodeLlmCpu";

export class DirectLlmCpu implements LlmCpu {
  async run(_prompt: string): Promise<LlmResult> {
    throw new Error(NOT_IMPLEMENTED);
  }
}
