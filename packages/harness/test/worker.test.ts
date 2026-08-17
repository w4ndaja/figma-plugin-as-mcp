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
import { TestEmbedder } from "../src/memory/embed.js";
import { openHelixMemory } from "../src/memory/helix.js";
import type { MemoryStore } from "../src/memory/store.js";
import { MAX_NODE_HANDLES, SUMMARY_MAX_CHARS } from "../src/protocol/summary.js";
import { assembleWorkingSet, WORKING_SET_MAX_CHARS } from "../src/worker/context.js";
import { runWorker } from "../src/worker/run.js";
import {
  buildSummary,
  costFromUsage,
  EmptyResultError,
  extractNodeHandles,
  utf8Bytes,
} from "../src/worker/summarize.js";
import { FakeLlmCpu } from "./helpers.js";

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
    // research.md R4: `jcode run --json --quiet` (impl A). Explicit overrides
    // so the assertion never depends on a machine-local .harness/llm.json.
    expect(JcodeLlmCpu.defaultArgs({})).toEqual(["jcode", "run", "--json", "--quiet"]);
    expect(JcodeLlmCpu.defaultArgs({ bin: "custom", provider: "p", model: "m" })).toEqual([
      "custom",
      "run",
      "--json",
      "--quiet",
      "-p",
      "p",
      "-m",
      "m",
    ]);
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

// ---- Task 10: worker orchestration -----------------------------------------
//
// The orchestration tests exercise src/worker/{context,summarize,run}.ts with
// the FakeLlmCpu above plus a MockBridge that stands in for the Figma bridge
// MCP: it persists "tool results" into HelixDB the way the real bridge flow
// does (FR-605), so the worker's compact working set reads real snapshot
// content. runWorker itself has no bridge seam — the LLM impl owns bridge
// access (FR-602/603) — but the working set it reads is populated through the
// mock bridge, which is why the plan calls for one here.

// Probe the embedded binding once (same gate as memory.test.ts): when it
// cannot load on this platform, skip orchestration instead of failing it.
const helixOk = await (async (): Promise<boolean> => {
  try {
    const store = await openHelixMemory({
      kind: "inMemory",
      database: `worker-probe-${process.pid}`,
    });
    await store.close();
    return true;
  } catch (err) {
    console.warn(
      "[worker.test] HelixDB embedded binding unavailable; skipping orchestration:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
})();

let workerDbSeq = 0;
const openWorkerMem = async (embedder: TestEmbedder = new TestEmbedder()): Promise<MemoryStore> =>
  openHelixMemory({
    kind: "inMemory",
    database: `worker-${workerDbSeq++}-${process.pid}`,
    embedder,
  });

/** Figma-bridge stand-in: persists file + node snapshot rows for the worker. */
class MockBridge {
  async recordSnapshot(
    store: MemoryStore,
    fileRef: string,
    nodes: { name: string; kind?: string }[],
  ): Promise<void> {
    const file = await store.record("File", { ref: fileRef, name: "Landing" });
    for (const n of nodes) {
      const rec = await store.record("Node", { name: n.name, kind: n.kind ?? "component" });
      await store.link(rec.id, file.id, "IN_FILE");
    }
  }
}

/** LlmCpu fake that throws on the first call, then succeeds (retry test). */
class FlakyLlmCpu implements LlmCpu {
  calls = 0;

  async run(prompt: string): Promise<LlmResult> {
    this.calls += 1;
    if (this.calls === 1) throw new Error("bridge unreachable");
    return { text: "recovered after retry: applied #7:1", usage: { promptTokens: 5 } };
  }
}

describe("summarize (Task 10)", () => {
  it("extracts unique #handles in order, capped at MAX_NODE_HANDLES", () => {
    expect(extractNodeHandles("touched #1:23 then #2:45 and #1:23 again")).toEqual([
      "1:23",
      "2:45",
    ]);
    const many = Array.from({ length: 50 }, (_, i) => `#h:${i}`).join(" ");
    expect(extractNodeHandles(many)).toHaveLength(MAX_NODE_HANDLES);
  });

  it("maps usage to cost in provider units and 0 when absent", () => {
    expect(costFromUsage({ promptTokens: 1000, completionTokens: 500 })).toBeCloseTo(0.002, 6);
    expect(costFromUsage({ promptTokens: 1000 })).toBeCloseTo(0.001, 6);
    expect(costFromUsage(undefined)).toBe(0);
  });

  it("computes contextBytes as the UTF-8 byte length of the prompt", () => {
    expect(utf8Bytes("héllo")).toBe(6); // é is 2 bytes
    const s = buildSummary({ ok: true, finalText: "done", prompt: "héllo" });
    expect(s.contextBytes).toBe(6);
  });

  it("buildSummary clips the summary to SUMMARY_MAX_CHARS", () => {
    const s = buildSummary({ ok: true, finalText: "x".repeat(1000), prompt: "p" });
    expect(s.summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
    expect(s.summary.endsWith("...")).toBe(true);
  });

  it("buildSummary rejects an empty ok:true result (retryable)", () => {
    expect(() => buildSummary({ ok: true, finalText: "   ", prompt: "p" })).toThrow(
      EmptyResultError,
    );
  });

  it("buildSummary requires reason when ok is false", () => {
    expect(() => buildSummary({ ok: false, finalText: "f", prompt: "p" })).toThrow(/reason/);
  });
});

describe.skipIf(!helixOk)("worker orchestration (Task 10)", () => {
  it("assembles the compact working set: file snapshot, skills, decisions, commands, handles", async () => {
    const store = await openWorkerMem();
    try {
      await store.seedSkills("## Tokens\napply design tokens to the hero card, then read back");
      const bridge = new MockBridge();
      await bridge.recordSnapshot(store, "file:landing", [{ name: "HeroButton" }]);
      await store.record("Decision", { text: "chose the teal accent" });

      const ws = await assembleWorkingSet({
        store,
        brief: "Apply tokens to the hero card",
        fileRef: "file:landing",
        commandTail: ["create_frame hero", "set_fill accent"],
        nodeHandles: ["1:23"],
      });

      expect(ws.text).toContain("## Skills");
      expect(ws.text).toContain("apply design tokens to the hero card");
      expect(ws.text).toContain("## Prior decisions");
      expect(ws.text).toContain("chose the teal accent");
      expect(ws.text).toContain("## File");
      expect(ws.text).toContain("HeroButton");
      expect(ws.text).toContain("## Command tail");
      expect(ws.text).toContain("create_frame hero");
      expect(ws.text).toContain("## Node handles");
      expect(ws.text).toContain("1:23");
      expect(ws.chars).toBeLessThanOrEqual(WORKING_SET_MAX_CHARS);
    } finally {
      await store.close();
    }
  });

  it("works with an empty brief (skips recall instead of sending a blank query)", async () => {
    const store = await openWorkerMem();
    try {
      await store.seedSkills("## Tokens\napply design tokens to the hero card");

      const ws = await assembleWorkingSet({ store, brief: "   " });

      expect(ws.text).toContain("## Skills");
      expect(ws.text).toContain("(none)");
      expect(ws.text).toContain("## Prior decisions");
      expect(ws.chars).toBeLessThanOrEqual(WORKING_SET_MAX_CHARS);
    } finally {
      await store.close();
    }
  });

  it("enforces the working-set cap (~8k chars) even with oversized inputs", async () => {
    const store = await openWorkerMem();
    try {
      const bridge = new MockBridge();
      const nodes = Array.from({ length: 60 }, (_, i) => ({
        name: `node-${i}-${"x".repeat(80)}`,
      }));
      await bridge.recordSnapshot(store, "file:big", nodes);
      await store.record("Decision", { text: "d".repeat(2000) });

      const ws = await assembleWorkingSet({
        store,
        brief: "apply design tokens to every card ".repeat(10),
        fileRef: "file:big",
        commandTail: Array.from({ length: 40 }, (_, i) => `cmd ${i}: ${"c".repeat(200)}`),
        nodeHandles: Array.from({ length: 40 }, (_, i) => `node:${i}:${"h".repeat(100)}`),
      });

      expect(ws.text.length).toBeLessThanOrEqual(WORKING_SET_MAX_CHARS);
      expect(ws.chars).toBe(ws.text.length);
      // The file snapshot (bulk) is dropped first when over budget.
      expect(ws.text).toContain("## Skills");
    } finally {
      await store.close();
    }
  });

  it("happy path: runs once, returns a valid summary, persists Task/Decision", async () => {
    const store = await openWorkerMem();
    try {
      await store.seedSkills("## Tokens\napply design tokens to the hero card, then read back");
      const bridge = new MockBridge();
      await bridge.recordSnapshot(store, "file:landing", [{ name: "HeroButton" }]);

      const llm = new FakeLlmCpu([
        {
          text: "Done. Touched #1:23 and #2:45.",
          usage: { promptTokens: 1000, completionTokens: 500 },
        },
      ]);
      const result = await runWorker({
        store,
        llm,
        brief: "Apply tokens to the hero card",
        fileRef: "file:landing",
        embedder: new TestEmbedder(),
      });

      if (!result.summary.ok) throw new Error("expected success summary");
      expect(result.attempts).toBe(1);
      expect(result.persisted).not.toBeNull();
      expect(result.summary.nodeHandles).toEqual(["1:23", "2:45"]);
      expect(result.summary.cost).toBeCloseTo(0.001 + 0.001, 6);
      expect(result.summary.summary).toBe("Done. Touched #1:23 and #2:45.");

      // Prompt = working set + gates card + brief.
      const prompt = llm.prompts[0];
      expect(prompt).toContain("Apply tokens to the hero card");
      expect(prompt).toContain("BATCH ≤ 12");
      expect(prompt).toContain("AUDIT FIRST");
      expect(prompt).toContain("apply design tokens to the hero card");
      expect(result.summary.contextBytes).toBe(Buffer.byteLength(prompt, "utf8"));

      // Task -> Decision chain persisted with embeddings (FR-614, SC-025).
      const ctx = await store.context();
      expect(ctx.tasks).toHaveLength(1);
      expect(ctx.decisions).toHaveLength(1);
      const hits = await store.recall("done touched handles", { k: 5 });
      expect(hits.some((h) => h.label === "Decision")).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("retries a retryable LLM failure once and succeeds on the second attempt", async () => {
    const store = await openWorkerMem();
    try {
      const llm = new FlakyLlmCpu();
      const result = await runWorker({ store, llm, brief: "do the thing", embedder: new TestEmbedder() });

      if (!result.summary.ok) throw new Error("expected success summary");
      expect(llm.calls).toBe(2);
      expect(result.attempts).toBe(2);
      expect(result.summary.summary).toContain("recovered after retry");
      expect(result.persisted).not.toBeNull();
    } finally {
      await store.close();
    }
  });

  it("reports a retryable reason after max retries when the summary cannot be built", async () => {
    const store = await openWorkerMem();
    try {
      const llm = new FakeLlmCpu([{ text: "" }]); // empty final message repeats
      const result = await runWorker({ store, llm, brief: "make it", embedder: new TestEmbedder() });

      if (result.summary.ok) throw new Error("expected failure summary");
      expect(llm.prompts).toHaveLength(3); // 1 attempt + 2 retries (gates cap)
      expect(result.attempts).toBe(3);
      expect(result.summary.reason).toBe("EMPTY_RESULT");
      expect(result.summary.nodeHandles).toEqual([]);
      expect(result.persisted).toBeNull();

      // Nothing persisted for a failed task.
      const ctx = await store.context();
      expect(ctx.tasks).toHaveLength(0);
      expect(ctx.decisions).toHaveLength(0);
    } finally {
      await store.close();
    }
  });
});
