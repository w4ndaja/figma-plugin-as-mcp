/**
 * Task 9: LlmCpu seam tests.
 *
 * `FakeLlmCpu` is the seam-level fake used by the worker orchestration tests
 * (Task 10): it implements the exact `LlmCpu` interface and records every
 * prompt it is asked to run.
 *
 * `JcodeLlmCpu` (impl A, the pinned headless spawn mechanism from research.md
 * R4: `jcode run --json <message>`) is exercised against a scripted child — a
 * fake `jcode run --json` executable — so the spawn -> stdout -> JSON -> usage
 * mapping path is covered hermetically in CI without a real CLI or a working
 * provider. A real-CLI smoke test exists but is skipped unless
 * `JCODE_LLM_SMOKE=1` is set (in this environment the auto-detected provider
 * is not configured, so it cannot run hermetically).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DirectLlmCpu } from "../src/llm/direct.js";
import { JcodeLlmCpu } from "../src/llm/jcode.js";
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

describe("LlmCpu seam", () => {
  it("FakeLlmCpu records prompts and returns canned results", async () => {
    const cpu = new FakeLlmCpu([
      { text: "first", usage: { promptTokens: 1, completionTokens: 2 } },
      { text: "second" },
    ]);

    const a = await cpu.run("prompt A");
    const b = await cpu.run("prompt B");
    const c = await cpu.run("prompt C");

    expect(cpu.prompts).toEqual(["prompt A", "prompt B", "prompt C"]);
    expect(a).toEqual({ text: "first", usage: { promptTokens: 1, completionTokens: 2 } });
    // Out-of-range calls repeat the last canned result.
    expect(b).toEqual({ text: "second" });
    expect(c).toEqual({ text: "second" });
  });

  it("DirectLlmCpu is interface-complete but throws NOT_IMPLEMENTED", async () => {
    const cpu: LlmCpu = new DirectLlmCpu();
    await expect(cpu.run("anything")).rejects.toThrow("NOT_IMPLEMENTED");
  });
});

/**
 * Scripted-child harness: writes a fake `jcode` CLI as a node script into a
 * temp dir and returns the argv to spawn it with. The fake accepts
 * `run --json <message>` like the real CLI and emits the documented
 * `jcode run --json` output shape
 * ({ text, usage: { input_tokens, output_tokens } }).
 */
const FAKE_JCODE = String.raw`
const mode = "__MODE__";
if (mode === "fail") {
  process.stderr.write("simulated jcode failure\n");
  process.exit(1);
}
const payload =
  mode === "badjson"
    ? "this is not json"
    : mode === "bare"
      ? JSON.stringify({ text: "bare result" })
      : JSON.stringify({
          session_id: "session_fake",
          provider: "OpenAI",
          model: "gpt-5.4",
          text: "scripted reply",
          usage: {
            input_tokens: 11,
            output_tokens: 2,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: null,
          },
        });
process.stdout.write(payload + "\n");
`;

describe("JcodeLlmCpu (scripted child)", () => {
  let dir: string;

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function fakeArgv(mode: string): string[] {
    dir = mkdtempSync(join(tmpdir(), "jcode-fake-"));
    const fake = join(dir, "fake-jcode.cjs");
    writeFileSync(fake, FAKE_JCODE.replace("__MODE__", mode), "utf8");
    return [process.execPath, fake, "run", "--json", "--quiet"];
  }

  it("spawns the child with the prompt and maps text + usage", async () => {
    const cpu = new JcodeLlmCpu({ argv: fakeArgv("ok"), timeoutMs: 10_000 });
    const result = await cpu.run("make a button");
    expect(result.text).toBe("scripted reply");
    expect(result.usage).toEqual({ promptTokens: 11, completionTokens: 2 });
  });

  it("defaults argv to the pinned headless mechanism", () => {
    // research.md R4: `jcode run --json <message>` (impl A).
    expect(JcodeLlmCpu.defaultArgs()).toEqual(["jcode", "run", "--json", "--quiet"]);
  });

  it("returns usage as undefined when the child reports none", async () => {
    const cpu = new JcodeLlmCpu({ argv: fakeArgv("bare"), timeoutMs: 10_000 });
    const result = await cpu.run("no usage");
    expect(result.text).toBe("bare result");
    expect(result.usage).toBeUndefined();
  });

  it("rejects with stderr on a non-zero child exit", async () => {
    const cpu = new JcodeLlmCpu({ argv: fakeArgv("fail"), timeoutMs: 10_000 });
    await expect(cpu.run("boom")).rejects.toThrow(/exited with code 1/);
    await expect(cpu.run("boom")).rejects.toThrow(/simulated jcode failure/);
  });

  it("rejects on non-JSON stdout", async () => {
    const cpu = new JcodeLlmCpu({ argv: fakeArgv("badjson"), timeoutMs: 10_000 });
    await expect(cpu.run("garbage")).rejects.toThrow(/non-JSON/);
  });

  it("rejects with a clear error when the binary is missing", async () => {
    const cpu = new JcodeLlmCpu({
      argv: [join(tmpdir(), "definitely-not-a-jcode-binary-9f3a2c")],
      timeoutMs: 10_000,
    });
    await expect(cpu.run("nope")).rejects.toThrow(/jcode/);
  });
});

// Real-CLI integration smoke: opt-in only (JCODE_LLM_SMOKE=1), because it
// requires a configured provider and is not hermetic in CI.
const smoke = process.env.JCODE_LLM_SMOKE === "1";
describe.skipIf(!smoke)("JcodeLlmCpu real CLI (opt-in smoke)", () => {
  it("runs one headless session and returns text", async () => {
    const cpu = new JcodeLlmCpu({ timeoutMs: 60_000 });
    const result = await cpu.run("reply with the single word: pong");
    expect(result.text.length).toBeGreaterThan(0);
  });
});
