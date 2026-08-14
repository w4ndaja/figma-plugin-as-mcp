// FR-502/503: zero outbound traffic. Guards patch global fetch to reject non-loopback,
// and the op log is the audit trail that proves only local dispatches happened.
import { afterEach, describe, it, expect, vi } from "vitest";
import { installOfflineGuard, OpLog } from "../src/state/log.js";

describe("offline guard", () => {
  const orig = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = orig;
  });

  it("rejects non-loopback fetch (FR-502)", async () => {
    installOfflineGuard();
    await expect(globalThis.fetch("https://example.com")).rejects.toThrow(/offline.*FR-502/);
  });

  it("forwards loopback fetch to the original fetch", async () => {
    const spy = vi.fn().mockResolvedValue("ok");
    globalThis.fetch = spy as typeof fetch;
    installOfflineGuard();
    await expect(globalThis.fetch("http://127.0.0.1:3700/ping")).resolves.toBe("ok");
    expect(spy).toHaveBeenCalled();
  });
});

describe("op log", () => {
  it("records every dispatch and asserts local-only", () => {
    const log = new OpLog();
    log.record("get_selection");
    log.record("batch_run");
    expect(log.records.map((r) => r.tool)).toEqual(["get_selection", "batch_run"]);
    expect(() => log.assertLocalOnly()).not.toThrow();
  });
});