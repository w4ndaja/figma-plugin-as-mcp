import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * User-pinned harness overrides fused from <cwd>/.harness/llm.json (the file
 * channel, reliable regardless of how the harness process was launched) with
 * process env (the env channel wins when set, e.g. in tests or shells).
 *
 * The harness process cwd is the repo (see default data dir resolution), so
 * the file is the dependable carrier for settings the MCP host may not
 * propagate via connect env.
 */
export type HarnessOverrides = {
  bin?: string;
  provider?: string;
  model?: string;
  embedder?: string;
};

export function loadHarnessOverrides(): HarnessOverrides {
  const fromFile: HarnessOverrides = {};
  try {
    const p = resolve(process.cwd(), ".harness", "llm.json");
    Object.assign(fromFile, JSON.parse(readFileSync(p, "utf8")));
  } catch {
    // no file or unreadable; env/defaults apply
  }
  return {
    bin: process.env.HARNESS_LLM_BIN || fromFile.bin,
    provider: process.env.HARNESS_LLM_PROVIDER || fromFile.provider,
    model: process.env.HARNESS_LLM_MODEL || fromFile.model,
    embedder: process.env.HARNESS_EMBEDDER || fromFile.embedder,
  };
}
