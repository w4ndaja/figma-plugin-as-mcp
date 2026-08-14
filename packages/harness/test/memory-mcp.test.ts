/**
 * Task 12: worker-side `figma-memory` MCP — capped tools (TDD).
 *
 * The worker sub-agent gets exactly three memory tools and no conversation
 * history (FR-602/605): `memory.context` (bounded working set,
 * WORKING_SET_MAX_CHARS from worker/context.ts), `memory.record` (hard cap:
 * rejects inputs > RECORD_MAX_CHARS with TOO_LARGE, persists a Task/Decision
 * node to HelixDB, returns a one-line #handle), and `memory.recall`
 * (MemoryStore.recall → compact hits). The compact-context invariant
 * (SC-022) is what these caps enforce at the tool boundary.
 *
 * Tests drive the handler functions directly against a hermetic in-memory
 * HelixDB source (same convention as memory.test.ts), so the caps and the
 * MemoryStore round-trip are asserted without an MCP client round-trip.
 */
import { describe, expect, it } from "vitest";
import { TestEmbedder } from "../src/memory/embed";
import { openHelixMemory } from "../src/memory/helix";
import type { MemoryStore } from "../src/memory/store";
import { WORKING_SET_MAX_CHARS } from "../src/worker/context";
import {
  RECORD_MAX_CHARS,
  contextTool,
  recallTool,
  recordTool,
} from "../src/memory-mcp";

// Probe the embedded binding once. When it cannot load on this platform
// (Windows/CI), skip the whole suite instead of failing it.
const helixOk = await (async (): Promise<boolean> => {
  try {
    const store = await openHelixMemory({ kind: "inMemory", database: "mem-mcp-probe" });
    await store.close();
    return true;
  } catch (err) {
    console.warn(
      "[memory-mcp.test] HelixDB embedded binding unavailable; skipping:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
})();

let dbSeq = 0;
const openMem = (embedder?: TestEmbedder): Promise<MemoryStore> =>
  openHelixMemory({
    kind: "inMemory",
    database: `mem-mcp-${dbSeq++}-${process.pid}`,
    embedder,
  });

const okData = (res: { ok: true; data: unknown }): Record<string, any> =>
  res.data as Record<string, any>;

describe.skipIf(!helixOk)("figma-memory MCP: memory.context", () => {
  it("returns a bounded working set (<= WORKING_SET_MAX_CHARS, ~8k)", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      await store.seedSkills(
        ["## Gates", "", "audit first, batch <= 12 ops, confirm on writes", ""].join("\n"),
      );
      await recordTool(store, {
        resultJson: JSON.stringify({ kind: "decision", text: "chose the teal accent for cards" }),
      });

      const res = await contextTool(store, { brief: "audit figma skill" });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const data = okData(res);
      expect(data.chars).toBeLessThanOrEqual(WORKING_SET_MAX_CHARS);
      expect(data.text).toContain("## Skills");
      expect(data.text).toContain("audit first");
      expect(data.text).toContain("## Prior decisions");
    } finally {
      await store.close();
    }
  });
});

describe.skipIf(!helixOk)("figma-memory MCP: memory.record", () => {
  it("rejects inputs over 4k chars with TOO_LARGE and writes nothing", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const huge = JSON.stringify({ kind: "decision", text: "x".repeat(RECORD_MAX_CHARS) });
      expect(huge.length).toBeGreaterThan(RECORD_MAX_CHARS);

      const res = await recordTool(store, { resultJson: huge });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("expected failure");
      expect(res.error.code).toBe("TOO_LARGE");

      // Nothing was persisted.
      const hits = await store.recall("anything", { k: 5 });
      expect(hits).toHaveLength(0);
    } finally {
      await store.close();
    }
  });

  it("accepts the 4k boundary and persists", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const atCap = JSON.stringify({
        kind: "decision",
        text: "z".repeat(RECORD_MAX_CHARS - 60),
      });
      expect(atCap.length).toBeLessThanOrEqual(RECORD_MAX_CHARS);

      const res = await recordTool(store, { resultJson: atCap });
      expect(res.ok).toBe(true);
      const hits = await store.recall("boundary decision", { k: 5 });
      expect(hits.some((h) => h.label === "Decision")).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("round-trips a decision via MemoryStore and returns a one-line handle", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const res = await recordTool(store, {
        resultJson: JSON.stringify({
          kind: "decision",
          text: "the card is 24px because of the 4px grid",
          file: "landing",
        }),
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      expect(okData(res).handle).toMatch(/^#decision:\d+$/);

      const hits = await store.recall("why is the card 24px", { k: 5 });
      const hit = hits.find((h) => h.label === "Decision");
      expect(hit).toBeDefined();
      expect(String(hit?.props.text)).toContain("24px");
      expect(hit?.props.file).toBe("landing");
    } finally {
      await store.close();
    }
  });

  it("writes a task node with a #task handle", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const res = await recordTool(store, {
        resultJson: JSON.stringify({ kind: "task", brief: "build the checkout card" }),
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      expect(okData(res).handle).toMatch(/^#task:\d+$/);

      const ctx = await store.context();
      expect(ctx.tasks.some((t) => String(t.props.brief).includes("checkout card"))).toBe(true);
    } finally {
      await store.close();
    }
  });

  it("rejects unparseable JSON with BAD_REQUEST, not TOO_LARGE", async () => {
    const store = await openMem();
    try {
      const res = await recordTool(store, { resultJson: "{not json" });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("expected failure");
      expect(res.error.code).toBe("BAD_REQUEST");
    } finally {
      await store.close();
    }
  });

  it("rejects an unknown kind with BAD_REQUEST", async () => {
    const store = await openMem();
    try {
      const res = await recordTool(store, {
        resultJson: JSON.stringify({ kind: "decison", text: "typo" }),
      });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("expected failure");
      expect(res.error.code).toBe("BAD_REQUEST");
    } finally {
      await store.close();
    }
  });
});

describe.skipIf(!helixOk)("figma-memory MCP: memory.recall", () => {
  it("returns compact hits with provenance", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      await recordTool(store, {
        resultJson: JSON.stringify({ kind: "decision", text: "switched the primary color to teal" }),
      });

      const res = await recallTool(store, { question: "primary color teal" });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("expected success");
      const hits = res.data as { id: number | bigint; label: string; text: string }[];
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0].label).toBe("Decision");
      expect(hits[0].id).toBeDefined();
      expect(hits[0].text).toContain("teal");
    } finally {
      await store.close();
    }
  });
});