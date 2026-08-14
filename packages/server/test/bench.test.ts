// SC-004/SC-010: batch `batch_run` 100+ ops < 3s and bridge latency < 100ms.
// Dispatch is faked (no plugin needed) — the real cross-frame cost is one websocket
// frame, modeled here via a tiny busy-loop.
import { performance } from "node:perf_hooks";
import { describe, it, expect } from "vitest";
import { Router } from "../src/bridge/router.js";
import { CommandStack } from "../src/state/stack.js";
import type { BridgeDispatch } from "../src/bridge/host.js";

class FakeHost implements BridgeDispatch {
  async dispatch(_requestId: string, tool: string, params: Record<string, unknown>): Promise<unknown> {
    const start = performance.now();
    while (performance.now() - start < 0.1) {}
    if (tool === "batch_run") {
      const ops = (params.ops ?? []) as { tool: string }[];
      return { createdIds: ops.map((_, i) => `n${i}`) };
    }
    return {};
  }
}

const BATCH = 100;

describe("performance budgets", () => {
  it("bridge ping latency < 100ms (SC-010)", async () => {
    const router = new Router(new FakeHost(), new CommandStack());
    const t0 = performance.now();
    const res = await router.call("ping", {}, false, false);
    const ms = performance.now() - t0;
    expect(res.ok).toBe(true);
    expect(ms).toBeLessThan(100);
  });

  it("batch of 100+ ops < 3s and tracked on the command stack (SC-004)", async () => {
    const stack = new CommandStack();
    const router = new Router(new FakeHost(), stack);
    const ops = Array.from({ length: BATCH }, (_, i) => ({
      tool: "create_frame",
      params: { name: `frame-${i}`, x: i, y: 0, width: 10, height: 10, confirm: true },
    }));
    const t0 = performance.now();
    const res = await router.call("batch_run", { ops, confirm: true }, true);
    const ms = performance.now() - t0;
    expect(res.ok).toBe(true);
    expect(ms).toBeLessThan(3000);
    // statement from SC-004: batched writes remain undoable in one entry
    expect(stack.size).toBe(1);
  });
});