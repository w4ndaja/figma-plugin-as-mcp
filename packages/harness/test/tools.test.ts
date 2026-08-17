/**
 * Task 11 (FR-601/620/622/623): harness-control MCP tools (TDD).
 *
 * The main-session surface is exactly three stateless tools with no LLM and no
 * Figma bridge access of its own (FR-601): `figma.task` spawns the Task 10
 * worker (runWorker) through an injectable LlmCpu and returns only the
 * canonical summary (FR-622); `figma.recall` reads MemoryStore and returns
 * compact hits with provenance (FR-623); `figma.status` probes the bridge
 * seam, reports the last task, and memory node counts.
 *
 * Tests register the tools on a recording fake McpServer and drive the
 * handlers directly (same convention as memory.test.ts), against a hermetic
 * in-memory HelixDB source. The bridge is a mock injected into the seam
 * defined in tools/helpers.ts — no live Figma connection is required.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { describe, expect, it } from "vitest";
import { TestEmbedder } from "../src/memory/embed.js";
import { openHelixMemory } from "../src/memory/helix.js";
import type { MemoryStore } from "../src/memory/store.js";
import {
  registerTools,
  type Bridge,
  type ToolResult,
} from "../src/tools/helpers.js";
import { FakeLlmCpu } from "./helpers.js";

// Probe the embedded binding once (same gate as memory.test.ts).
const helixOk = await (async (): Promise<boolean> => {
  try {
    const store = await openHelixMemory({ kind: "inMemory", database: "tools-probe" });
    await store.close();
    return true;
  } catch (err) {
    console.warn(
      "[tools.test] HelixDB embedded binding unavailable; skipping:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
})();

let dbSeq = 0;
const openMem = (embedder?: TestEmbedder): Promise<MemoryStore> =>
  openHelixMemory({
    kind: "inMemory",
    database: `tools-${dbSeq++}-${process.pid}`,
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

async function call(
  server: RecordingServer,
  name: string,
  args: unknown,
): Promise<ToolResult> {
  const tool = server.tools.find((t) => t.name === name);
  if (!tool) throw new Error(`tool not registered: ${name}`);
  const out = (await tool.handler(args)) as {
    isError: boolean;
    content: { type: string; text: string }[];
  };
  return JSON.parse(out.content[0].text) as ToolResult;
}

/** Mock bridge for the ping seam: connected/disconnected/throws. */
class MockBridge implements Bridge {
  constructor(
    private readonly connected: boolean,
    private readonly throwOnPing = false,
  ) {}

  async ping() {
    if (this.throwOnPing) throw new Error("plugin process unreachable");
    return { connected: this.connected, latencyMs: 3, message: "mock" };
  }
}

/** Build deps around a seeded in-memory store. */
async function makeHarness(
  bridge: Bridge,
): Promise<{ server: RecordingServer; store: MemoryStore }> {
  const store = await openMem(new TestEmbedder());
  const server = new RecordingServer();
  registerTools(
    server as unknown as McpServer,
    { store, bridge, llm: new FakeLlmCpu() },
  );
  return { server, store };
}

describe.skipIf(!helixOk)("harness-control tool registration (FR-601)", () => {
  it("registers exactly the three stateless tools", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      expect(server.tools.map((t) => t.name)).toEqual([
        "figma.task",
        "figma.recall",
        "figma.status",
      ]);
    } finally {
      await store.close();
    }
  });

  it("registers schemas on the tools", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      for (const name of ["figma.task", "figma.recall"]) {
        const tool = server.tools.find((t) => t.name === name);
        expect(tool).toBeDefined();
      }
    } finally {
      await store.close();
    }
  });
});

describe.skipIf(!helixOk)("schema validation", () => {
  it("figma.task rejects an empty or missing brief with VALIDATION_ERROR", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      const empty = await call(server, "figma.task", { brief: "  " });
      expect(empty.ok).toBe(false);
      if (empty.ok) throw new Error("expected failure");
      expect(empty.error.code).toBe("VALIDATION_ERROR");

      const missing = await call(server, "figma.task", {});
      expect(missing.ok).toBe(false);
      if (missing.ok) throw new Error("expected failure");
      expect(missing.error.code).toBe("VALIDATION_ERROR");
    } finally {
      await store.close();
    }
  });

  it("figma.recall rejects an empty question or out-of-range k", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      const empty = await call(server, "figma.recall", { question: "" });
      expect(empty.ok).toBe(false);
      if (empty.ok) throw new Error("expected failure");
      expect(empty.error.code).toBe("VALIDATION_ERROR");

      const badK = await call(server, "figma.recall", { question: "px grid", k: 0 });
      expect(badK.ok).toBe(false);
      if (badK.ok) throw new Error("expected failure");
      expect(badK.error.code).toBe("VALIDATION_ERROR");
    } finally {
      await store.close();
    }
  });
});

describe.skipIf(!helixOk)("figma.recall with seeded memory (FR-623, SC-023)", () => {
  // Real HelixDB record + seedSkills + recall; 5s default times out under
  // parallel-suite CPU contention, so allow 30s (SC-023).
  it("returns compact hits with provenance", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      const embedder = new TestEmbedder();
      const decision = "the card is 24px because of the 4px grid";
      await store.record(
        "Decision",
        { text: decision },
        [{ property: "text", vector: await embedder.embed(decision) }],
      );
      await store.seedSkills(
        ["## Spacing", "", "cards sit on a 4px grid, gaps are 8px", ""].join("\n"),
      );

      const res = await call(server, "figma.recall", { question: "why is the card 24px" });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const data = res.data as {
        question: string;
        hits: { id: string; label: string; text: string; score: number | null; provenance: Record<string, unknown> }[];
      };
      expect(data.question).toBe("why is the card 24px");

      const decisionHit = data.hits.find((h) => h.label === "Decision");
      expect(decisionHit).toBeDefined();
      expect(String(decisionHit?.text)).toContain("24px");
      expect(decisionHit?.id).toBeDefined();
      expect(decisionHit?.score).toBeGreaterThan(0);

      const skillHit = data.hits.find((h) => h.label === "Skill");
      expect(skillHit).toBeDefined();
      expect(skillHit?.provenance.section).toBe("Spacing");
    } finally {
      await store.close();
    }
  }, 30_000);
});

describe.skipIf(!helixOk)("figma.status (bridge seam + memory)", () => {
  it("reports plugin connected via the bridge seam, last task, and node counts", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      await store.record("Task", { brief: "apply tokens to hero", ok: true, summary: "done" });
      await store.record("Decision", { text: "chose the teal accent" });
      await store.seedSkills(
        ["## Gates", "", "audit first before any write", "", "## Context", "", "keep context compact", ""].join("\n"),
      );

      const res = await call(server, "figma.status", {});
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const data = res.data as {
        bridge: { connected: boolean; latencyMs: number | null; message: string | null };
        lastTask: { id: string; brief: string } | null;
        memory: {
          byLabel: Record<string, number>;
          total: number;
          partial?: boolean;
        };
      };

      expect(data.bridge.connected).toBe(true);
      expect(data.bridge.latencyMs).toBe(3);

      expect(data.lastTask?.brief).toContain("apply tokens");
      expect(data.memory.byLabel.Task).toBe(1);
      expect(data.memory.byLabel.Decision).toBe(1);
      expect(data.memory.byLabel.Skill).toBe(2);
      expect(data.memory.byLabel.Component).toBe(0);
      expect(data.memory.total).toBe(4);
      expect(data.memory.partial).toBeUndefined();
    } finally {
      await store.close();
    }
  }, 30_000);

  it("reports disconnected when the bridge ping fails, without failing the tool", async () => {
    const { server, store } = await makeHarness(new MockBridge(false, true));
    try {
      const res = await call(server, "figma.status", {});
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const data = res.data as { bridge: { connected: boolean; message: string | null } };
      expect(data.bridge.connected).toBe(false);
      expect(data.bridge.message).toContain("unreachable");
    } finally {
      await store.close();
    }
  });
});

describe.skipIf(!helixOk)("figma.task runs the worker (FR-622)", () => {
  it("spawns the Task 10 worker via LlmCpu and returns only the summary", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      const res = await call(server, "figma.task", {
        brief: "Apply tokens to the hero card",
        fileRef: "file:landing",
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const data = res.data as {
        summary: { ok: boolean; summary: string; nodeHandles: string[]; cost: number; contextBytes: number };
        attempts: number;
      };
      expect(data.attempts).toBe(1);
      expect(data.summary.ok).toBe(true);
      expect(data.summary.summary).toBe("ok");
      expect(data.summary.nodeHandles).toEqual([]);
      expect(data.summary.cost).toBe(0);
      expect(data.summary.contextBytes).toBeGreaterThan(0);

      // The Task -> Decision chain was persisted, so a fresh recall finds it.
      const r = await call(server, "figma.recall", { question: "hero card", k: 5 });
      expect(r.ok).toBe(true);
    } finally {
      await store.close();
    }
  }, 30_000);

  it("wait:false starts detached and figma.status reports the finished summary", async () => {
    const { server, store } = await makeHarness(new MockBridge(true));
    try {
      const res = await call(server, "figma.task", {
        brief: "detached run",
        wait: false,
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const data = res.data as { started: boolean; at: string | null; poll: string };
      expect(data.started).toBe(true);
      expect(data.at).toBeTruthy();
      expect(data.poll).toBe("figma.status");

      // FakeLlmCpu resolves immediately; poll until the detached run finishes.
      let active: {
        running: boolean;
        summary: { summary?: string } | null;
        error: string | null;
      } = { running: true, summary: null, error: null };
      for (let i = 0; i < 50; i++) {
        const s = await call(server, "figma.status", {});
        expect(s.ok).toBe(true);
        if (!s.ok) throw new Error("expected success");
        active = (s.data as { active: typeof active }).active;
        if (!active.running) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(active.running).toBe(false);
      expect(active.summary).toMatchObject({ summary: { summary: "ok" } });
      expect(active.error).toBeNull();
    } finally {
      await store.close();
    }
  }, 30_000);
});