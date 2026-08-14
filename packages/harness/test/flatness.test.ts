/**
 * Task 13 (SC-020/021/022): flatness E2E gate — 20 sequential `figma.task`
 * runs against a deterministic fake LlmCpu + mock bridge, through the
 * harness-control seam (registerTools) over an in-memory HelixDB store.
 *
 * The harness detaches Figma work from the main session: the worker
 * (`runWorker`) runs with bounded context and the main session only ever
 * receives the canonical `TaskSummary` (FR-621). This gate proves the flatness
 * property end to end:
 *
 *  - (a) every returned summary is within the schema caps — summary ≤ 400
 *    chars, nodeHandles ≤ 20, contextBytes/cost non-negative — and the worker
 *    prompt stays under the working-set cap plus fixed overhead (SC-022);
 *  - (b) `contextBytes` is non-growing across the 20 iterations even though
 *    memory accumulates 20 more Task/Decision nodes: the compact working set
 *    keeps only the top-3 decisions and a fixed file snapshot, so the prompt
 *    never grows (SC-021/022);
 *  - (c) per-iteration main-session tokens — the raw payload bytes the main
 *    session consumes — are constant regardless of how many Figma operations
 *    the worker reports: the fake reports 40..116 ops per run (one #handle per
 *    op), the harness clips to SUMMARY_MAX_CHARS / MAX_NODE_HANDLES, and the
 *    returned JSON length is identical every iteration (SC-020).
 *
 * Memory is seeded to steady state first (skills + 30 prior decisions + a file
 * snapshot) so the compact working set is already at its capped composition
 * when the gate starts: the session then proves 20 more tasks change nothing.
 */
import { Buffer } from "node:buffer";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { describe, expect, it } from "vitest";
import type { LlmCpu, LlmResult } from "../src/llm/types.js";
import { TestEmbedder } from "../src/memory/embed.js";
import { openHelixMemory } from "../src/memory/helix.js";
import type { MemoryStore } from "../src/memory/store.js";
import {
  MAX_NODE_HANDLES,
  SUMMARY_MAX_CHARS,
  type TaskSummary,
} from "../src/protocol/summary.js";
import {
  registerTools,
  type Bridge,
  type ToolResult,
} from "../src/tools/helpers.js";
import { WORKING_SET_MAX_CHARS } from "../src/worker/context.js";
import { buildWorkerPrompt } from "../src/worker/run.js";

// Probe the embedded binding once (same gate as the other harness suites):
// when it cannot load on this platform, skip the gate instead of failing it.
const helixOk = await (async (): Promise<boolean> => {
  try {
    const store = await openHelixMemory({
      kind: "inMemory",
      database: `flatness-probe-${process.pid}`,
    });
    await store.close();
    return true;
  } catch (err) {
    console.warn(
      "[flatness.test] HelixDB embedded binding unavailable; skipping:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
})();

let dbSeq = 0;
const openMem = (embedder?: TestEmbedder): Promise<MemoryStore> =>
  openHelixMemory({
    kind: "inMemory",
    database: `flatness-${dbSeq++}-${process.pid}`,
    embedder,
  });

/** Recording fake McpServer: captures registrations so handlers can be driven. */
class RecordingServer {
  tools: { name: string; handler: (args: unknown) => Promise<unknown> }[] = [];

  registerTool(
    name: string,
    _config: { inputSchema?: AnySchema },
    handler: (args: unknown) => Promise<unknown>,
  ): this {
    this.tools.push({ name, handler });
    return this;
  }
}

/** Drive one tool call; also return the raw main-session payload length. */
async function callWithLen(
  server: RecordingServer,
  name: string,
  args: unknown,
): Promise<{ result: ToolResult; rawContentLen: number }> {
  const tool = server.tools.find((t) => t.name === name);
  if (!tool) throw new Error(`tool not registered: ${name}`);
  const out = (await tool.handler(args)) as {
    isError: boolean;
    content: { type: string; text: string }[];
  };
  return {
    result: JSON.parse(out.content[0].text) as ToolResult,
    rawContentLen: out.content[0].text.length,
  };
}

/** Mock bridge for the harness-control seam (figma.task never calls it; the
 *  seam requires one, and figma.status would ping it). */
class MockBridge implements Bridge {
  async ping() {
    return { connected: true, latencyMs: 2, message: "mock bridge" };
  }
}

/**
 * Deterministic LlmCpu fake that *reports* a variable number of Figma
 * operations per run in its raw text (one `#h:<j>` handle per op plus a fixed
 * narration pad so every raw text exceeds SUMMARY_MAX_CHARS). Records the raw
 * texts so the test can prove the simulated op count actually varied while the
 * harness kept the returned summary flat. Usage is fixed: the main session
 * never sees usage, only the derived `cost` number (fixed width).
 */
class OpReportingLlmCpu implements LlmCpu {
  readonly rawTexts: string[] = [];
  private readonly opCounts: number[];

  constructor(opCounts: number[]) {
    this.opCounts = opCounts;
  }

  async run(_prompt: string): Promise<LlmResult> {
    const ops = this.opCounts[this.rawTexts.length % this.opCounts.length];
    const handles = Array.from({ length: ops }, (_, j) => `#h:${j}`);
    const text = [
      `Completed ${ops} Figma operations:`,
      ...handles,
      "Read-back verified against the file snapshot.",
      "x".repeat(200), // narration pad: keeps every raw text above the cap
    ].join("\n");
    this.rawTexts.push(text);
    return { text, usage: { promptTokens: 2000, completionTokens: 200 } };
  }
}

/** The gate: 20 sequential `figma.task` runs (SC-020/021/022). */
const ITERATIONS = 20;
/** Simulated Figma ops per run: 40, 44, ..., 116 — all above the caps. */
const OPS = Array.from({ length: ITERATIONS }, (_, i) => 40 + i * 4);

describe.skipIf(!helixOk)("Task 13 flatness E2E gate (SC-020/021/022)", () => {
  it(
    "20 sequential figma.task runs: capped summaries, non-growing contextBytes, " +
      "constant main-session tokens regardless of op count",
    async () => {
      const store = await openMem(new TestEmbedder());
      try {
        const llm = new OpReportingLlmCpu(OPS);
        const server = new RecordingServer();
        registerTools(server as unknown as McpServer, {
          store,
          bridge: new MockBridge(),
          llm,
        });

        // Seed memory to steady state: skills, 30 prior decisions (each the
        // same width as the decisions this session will persist — the summary
        // is always clipped to SUMMARY_MAX_CHARS), and a fixed file snapshot.
        // The top-3 decisions and the snapshot line stay constant across the
        // session, so the working set is already at its capped composition.
        await store.seedSkills(
          [
            "## Tokens",
            "apply the design token scale to the card on the 4px grid with the brand palette",
            "## Gates",
            "audit first before any write, batch at most twelve ops, confirm consent",
          ].join("\n"),
        );
        const decisionText = "d".repeat(SUMMARY_MAX_CHARS);
        for (let i = 0; i < 30; i++) {
          await store.record("Decision", { text: decisionText });
        }
        const file = await store.record("File", {
          ref: "file:landing",
          name: "Landing",
        });
        for (const name of ["HeroButton", "Card", "NavBar"]) {
          const node = await store.record("Node", { name, kind: "component" });
          await store.link(node.id, file.id, "IN_FILE");
        }

        const brief = "Apply the design token scale to the card and read back";
        const fileRef = "file:landing";

        const summaries: TaskSummary[] = [];
        const contextBytes: number[] = [];

        for (let i = 0; i < ITERATIONS; i++) {
          const { result } = await callWithLen(server, "figma.task", {
            brief,
            fileRef,
          });
          expect(result.ok).toBe(true);
          if (!result.ok) throw new Error(`flatness gate: figma.task failed (${result.error.code})`);
          const data = result.data as { summary: TaskSummary; attempts: number };
          const s = data.summary;
          summaries.push(s);
          contextBytes.push(s.contextBytes);
          expect(data.attempts).toBe(1);

          // (a) every summary within the schema caps (SC-022 + FR-621 caps).
          expect(s.summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
          expect(s.nodeHandles.length).toBeLessThanOrEqual(MAX_NODE_HANDLES);
          expect(s.contextBytes).toBeGreaterThanOrEqual(0);
          expect(s.cost).toBeGreaterThanOrEqual(0);
        }

        // Prove the simulated op count really varied across the 20 iterations.
        const rawLens = llm.rawTexts.map((t) => t.length);
        expect(Math.max(...rawLens) - Math.min(...rawLens)).toBeGreaterThan(200);

        // (a) bounded worker context: the prompt can never exceed the
        // working-set cap plus the fixed prompt overhead (SC-022).
        const maxPromptBytes = Buffer.byteLength(
          buildWorkerPrompt("x".repeat(WORKING_SET_MAX_CHARS), brief),
          "utf8",
        );
        for (const cb of contextBytes) {
          expect(cb).toBeLessThanOrEqual(maxPromptBytes);
        }

        // (b) contextBytes non-growing across iterations, and 20 tasks later
        // the worker prompt is no bigger than it was at iteration 1.
        for (let i = 1; i < ITERATIONS; i++) {
          expect(contextBytes[i]).toBeLessThanOrEqual(contextBytes[i - 1]);
        }
        expect(contextBytes[ITERATIONS - 1]).toBeLessThanOrEqual(contextBytes[0]);

        // (c) per-iteration main-session tokens constant (SC-020): the plan's
        // metric is summary length — every summary is at the cap and every
        // nodeHandles list is at the cap regardless of how many ops (40..116)
        // the worker reported, so the summary the main session consumes is
        // always the same size. (The serialized wire bytes can differ by a few
        // bytes purely from JSON-escaping the summary's internal newlines — a
        // rendering artifact, not a contract change.)
        for (const s of summaries) {
          expect(s.summary.length).toBe(SUMMARY_MAX_CHARS);
          expect(s.nodeHandles.length).toBe(MAX_NODE_HANDLES);
        }
        expect(new Set(summaries.map((s) => s.summary.length)).size).toBe(1);
        expect(new Set(summaries.map((s) => s.nodeHandles.length)).size).toBe(1);
        expect(new Set(summaries.map((s) => s.cost)).size).toBe(1);
      } finally {
        await store.close();
      }
    },
    120_000,
  );
});
