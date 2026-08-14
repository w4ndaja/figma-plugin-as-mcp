import { describe, it, expect, vi } from "vitest";
import { Router } from "../src/bridge/router";
import type { BridgeDispatch } from "../src/bridge/host";
import { CommandStack } from "../src/state/stack";

function fakeHost(responses: Record<string, unknown> = {}) {
  const calls: { tool: string; params: unknown; confirm: boolean }[] = [];
  const dispatch = vi.fn(async (_id: string, tool: string, params: unknown, confirm: boolean) => {
    calls.push({ tool, params, confirm });
    return responses[tool] ?? {};
  });
  return { dispatch, calls } as unknown as BridgeDispatch & { calls: typeof calls };
}

describe("write undo contract (US2, FR-403/FR-208)", () => {
  it("tracks write ops and deletes created nodes on undo", async () => {
    const host = fakeHost({ create_frame: { createdIds: ["n1"] } });
    const router = new Router(host, new CommandStack());
    await router.call("create_frame", { x: 0, y: 0, width: 10, height: 10 }, true);
    const { undone, warnings } = await router.undo(1);
    expect(undone).toBe(1);
    expect(warnings).toEqual([]);
    expect(host.calls.at(-1)).toMatchObject({ tool: "delete_node", params: { nodeId: "n1", confirm: true } });
  });

  it("re-applies prior state for apply_fill on undo", async () => {
    const prior = { nodeId: "n1", fill: { type: "SOLID", color: { r: 0, g: 0, b: 1 } } };
    const host = fakeHost({ apply_fill: { prior } });
    const router = new Router(host, new CommandStack());
    await router.call("apply_fill", { nodeId: "n1", fill: { type: "SOLID", color: { r: 1, g: 0, b: 0 } } }, true);
    const { undone } = await router.undo(1);
    expect(undone).toBe(1);
    expect(host.calls.at(-1)).toMatchObject({ tool: "apply_fill", params: { nodeId: "n1", confirm: true } });
    expect((host.calls.at(-1)!.params as any).fill).toMatchObject({ type: "SOLID", color: { b: 1 } });
  });

  it("aggregates batch created ids and reverses them all", async () => {
    const host = fakeHost({ batch_run: { createdIds: ["n1", "n2"], cloneIds: ["c1"] } });
    const router = new Router(host, new CommandStack());
    await router.call("batch_run", { ops: [] }, true);
    await router.undo(1);
    const deletes = host.calls.filter((c) => c.tool === "delete_node");
    expect(deletes).toHaveLength(3);
    expect(deletes.map((d) => (d.params as any).nodeId).sort()).toEqual(["c1", "n1", "n2"]);
  });

  it("warns but counts undone for delete_node (not restorable)", async () => {
    const router = new Router(fakeHost(), new CommandStack());
    await router.call("delete_node", { nodeId: "n1" }, true);
    const { undone, warnings } = await router.undo(1);
    expect(undone).toBe(1);
    expect(warnings[0]).toContain("Cannot undo node deletion");
  });

  it("does not track read calls", async () => {
    const router = new Router(fakeHost(), new CommandStack());
    await router.call("get_selection", {}, false);
    const { undone } = await router.undo(1);
    expect(undone).toBe(0);
  });
});