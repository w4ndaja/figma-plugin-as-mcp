import { describe, expect, it } from "vitest";
import { TaskBriefSchema } from "../src/protocol/brief";
import {
  MAX_NODE_HANDLES,
  SUMMARY_MAX_CHARS,
  TaskSummarySchema,
} from "../src/protocol/summary";

/**
 * Task 4 (FR-621): protocol schemas — the canonical worker contract.
 *
 * TaskBrief is the worker input (`figma.task` args). TaskSummary is the
 * canonical result contract `{ ok, summary, nodeHandles, cost, contextBytes }`
 * the main session receives; it caps summary length, node handle count, and
 * requires a reason exactly when `ok` is false (never on success).
 */

describe("protocol: TaskBrief", () => {
  it("parses a minimal brief", () => {
    const brief = TaskBriefSchema.parse({ brief: "create a pricing card" });
    expect(brief.brief).toBe("create a pricing card");
    expect(brief.fileRef).toBeUndefined();
    expect(brief.retries).toBeUndefined();
  });

  it("parses a brief with optional fileRef and retries", () => {
    const brief = TaskBriefSchema.parse({
      brief: "set the card radius to 24px",
      fileRef: "figma://file/abc",
      retries: 1,
    });
    expect(brief.fileRef).toBe("figma://file/abc");
    expect(brief.retries).toBe(1);
  });

  it("rejects a missing brief", () => {
    expect(TaskBriefSchema.safeParse({}).success).toBe(false);
  });

  it("rejects an empty brief", () => {
    expect(TaskBriefSchema.safeParse({ brief: "" }).success).toBe(false);
  });

  it("rejects a non-string brief", () => {
    expect(TaskBriefSchema.safeParse({ brief: 42 }).success).toBe(false);
  });

  it("rejects a negative retries count", () => {
    expect(TaskBriefSchema.safeParse({ brief: "x", retries: -1 }).success).toBe(
      false,
    );
  });

  it("rejects a fractional retries count", () => {
    expect(TaskBriefSchema.safeParse({ brief: "x", retries: 1.5 }).success).toBe(
      false,
    );
  });
});

describe("protocol: TaskSummary success shape", () => {
  it("parses a minimal ok summary", () => {
    const summary = TaskSummarySchema.parse({
      ok: true,
      summary: "created the card",
      nodeHandles: ["12:34", "12:56"],
      cost: 0.0032,
      contextBytes: 5120,
    });
    expect(summary.ok).toBe(true);
    expect(summary.summary).toBe("created the card");
    expect(summary.nodeHandles).toEqual(["12:34", "12:56"]);
  });

  it("accepts an empty nodeHandles list", () => {
    const summary = TaskSummarySchema.parse({
      ok: true,
      summary: "no nodes touched",
      nodeHandles: [],
      cost: 0,
      contextBytes: 128,
    });
    expect(summary.nodeHandles).toEqual([]);
  });

  it("accepts a summary exactly at the 400-char cap", () => {
    const summary = TaskSummarySchema.parse({
      ok: true,
      summary: "a".repeat(SUMMARY_MAX_CHARS),
      nodeHandles: [],
      cost: 0,
      contextBytes: 0,
    });
    expect(summary.summary.length).toBe(SUMMARY_MAX_CHARS);
  });

  it("rejects a summary over the 400-char cap", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "a".repeat(SUMMARY_MAX_CHARS + 1),
      nodeHandles: [],
      cost: 0,
      contextBytes: 0,
    });
    expect(result.success).toBe(false);
  });

  it("accepts exactly 20 nodeHandles", () => {
    const summary = TaskSummarySchema.parse({
      ok: true,
      summary: "many handles",
      nodeHandles: Array.from({ length: MAX_NODE_HANDLES }, (_, i) => `n${i}`),
      cost: 0,
      contextBytes: 0,
    });
    expect(summary.nodeHandles.length).toBe(MAX_NODE_HANDLES);
  });

  it("rejects 21 nodeHandles", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "too many handles",
      nodeHandles: Array.from({ length: MAX_NODE_HANDLES + 1 }, (_, i) => `n${i}`),
      cost: 0,
      contextBytes: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-string node handle", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "bad handle",
      nodeHandles: ["12:34", 7],
      cost: 0,
      contextBytes: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a negative cost", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "negative cost",
      nodeHandles: [],
      cost: -0.01,
      contextBytes: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a negative contextBytes", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "negative bytes",
      nodeHandles: [],
      cost: 0,
      contextBytes: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a fractional contextBytes", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "fractional bytes",
      nodeHandles: [],
      cost: 0,
      contextBytes: 12.5,
    });
    expect(result.success).toBe(false);
  });

  it("rejects NaN cost", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "nan cost",
      nodeHandles: [],
      cost: NaN,
      contextBytes: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a reason on a successful summary", () => {
    const result = TaskSummarySchema.safeParse({
      ok: true,
      summary: "unexpected reason",
      nodeHandles: [],
      cost: 0,
      contextBytes: 0,
      reason: "should not be here",
    });
    expect(result.success).toBe(false);
  });
});

describe("protocol: TaskSummary failure shape", () => {
  it("parses a failed summary with a reason", () => {
    const summary = TaskSummarySchema.parse({
      ok: false,
      summary: "plugin not reachable",
      nodeHandles: [],
      cost: 0.001,
      contextBytes: 2048,
      reason: "NO_PLUGIN",
    });
    if (summary.ok) {
      throw new Error("expected a failed summary");
    }
    expect(summary.reason).toBe("NO_PLUGIN");
  });

  it("requires a reason when ok is false", () => {
    const result = TaskSummarySchema.safeParse({
      ok: false,
      summary: "failed without reason",
      nodeHandles: [],
      cost: 0,
      contextBytes: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects an empty reason when ok is false", () => {
    const result = TaskSummarySchema.safeParse({
      ok: false,
      summary: "empty reason",
      nodeHandles: [],
      cost: 0,
      contextBytes: 0,
      reason: "",
    });
    expect(result.success).toBe(false);
  });
});

describe("protocol: caps are exported constants", () => {
  it("exposes the summary and nodeHandles caps", () => {
    expect(SUMMARY_MAX_CHARS).toBe(400);
    expect(MAX_NODE_HANDLES).toBe(20);
  });
});
