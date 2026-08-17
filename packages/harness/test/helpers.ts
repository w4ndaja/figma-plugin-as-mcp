/**
 * Shared test helpers (seam-level fakes).
 *
 * Lives in a non-`.test.ts` module so suites can import it WITHOUT executing
 * another test file's describe/it blocks. Importing `worker.test.js` from a
 * test file registers its suites in the importer too, so every worker test
 * ran twice under tools.test.ts and doubled the slow HelixDB load — that is
 * why the shared fakes live here instead.
 */
import type { LlmCpu, LlmResult } from "../src/llm/types.js";

/**
 * Deterministic LlmCpu fake: records prompts, returns canned results in order
 * (last result repeats for excess calls).
 */
export class FakeLlmCpu implements LlmCpu {
  readonly prompts: string[] = [];
  private readonly results: LlmResult[];

  constructor(results: LlmResult[] = [{ text: "ok" }]) {
    this.results = results;
  }

  async run(prompt: string): Promise<LlmResult> {
    this.prompts.push(prompt);
    const i = Math.min(this.prompts.length - 1, this.results.length - 1);
    return this.results[i];
  }
}