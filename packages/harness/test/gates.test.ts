import { describe, expect, it } from "vitest";
import { auditFirstRule } from "../src/gates/audit";
import { BATCH_LIMIT, batchRule, batchSizeOk } from "../src/gates/batch";
import { consentRule, hasConsent } from "../src/gates/consent";
import { readBackRule } from "../src/gates/verify";
import { undoOnFailure, undoRule } from "../src/gates/undo";
import { MAX_RETRIES, retryAllowed, retryRule } from "../src/gates/retry";

/**
 * Task 8 (FR-604): deterministic gates. Each module exports one pure rule
 * card (compact instruction text, single line, used to build the worker
 * prompt) plus the enforcement helpers the orchestration uses.
 */

describe("gates: rule cards are compact instruction text", () => {
  const cards = [
    auditFirstRule(),
    batchRule(),
    consentRule(),
    readBackRule(),
    undoRule(),
    retryRule(),
  ];

  it("each card is a non-empty single line under 200 chars", () => {
    for (const card of cards) {
      expect(card.length).toBeGreaterThan(0);
      expect(card.length).toBeLessThan(200);
      expect(card).not.toContain("\n");
    }
  });

  it("audit-first card demands reads before writes", () => {
    const card = auditFirstRule().toLowerCase();
    expect(card).toMatch(/read|audit/);
    expect(card).toMatch(/before/);
    expect(card).toMatch(/write/);
  });

  it("batch card pins the 12-op cap", () => {
    expect(batchRule()).toContain("12");
    expect(batchRule()).toMatch(/batch/i);
  });

  it("consent card pins confirm: true", () => {
    expect(consentRule().toLowerCase()).toContain("confirm");
  });

  it("read-back card demands re-reading nodes after a batch", () => {
    const card = readBackRule().toLowerCase();
    expect(card).toMatch(/read|verify/);
    expect(card).toMatch(/nodes?/);
  });

  it("undo card demands undoing a failed batch", () => {
    const card = undoRule().toLowerCase();
    expect(card).toMatch(/undo/);
    expect(card).toMatch(/batch/);
    expect(card).toMatch(/fail/);
  });

  it("retry card pins the 2-retry cap", () => {
    expect(retryRule()).toContain("2");
    expect(retryRule().toLowerCase()).toMatch(/retry/);
  });
});

describe("gates: batchSizeOk (batch ≤ 12)", () => {
  it("BATCH_LIMIT is 12", () => {
    expect(BATCH_LIMIT).toBe(12);
  });

  it("accepts an empty batch", () => {
    expect(batchSizeOk([])).toBe(true);
  });

  it("accepts exactly 12 ops", () => {
    const ops = new Array(12).fill("op");
    expect(batchSizeOk(ops)).toBe(true);
  });

  it("rejects 13 ops", () => {
    const ops = new Array(13).fill("op");
    expect(batchSizeOk(ops)).toBe(false);
  });
});

describe("gates: hasConsent (confirm: true)", () => {
  it("returns true when confirm is true", () => {
    expect(hasConsent({ confirm: true })).toBe(true);
  });

  it("rejects confirm: false", () => {
    expect(hasConsent({ confirm: false })).toBe(false);
  });

  it("rejects a params object without confirm", () => {
    expect(hasConsent({})).toBe(false);
    expect(hasConsent({ confirm: "true" as any })).toBe(false);
  });

  it("rejects missing/undefined params", () => {
    expect(hasConsent(undefined)).toBe(false);
    expect(hasConsent(null as any)).toBe(false);
  });
});

describe("gates: retryAllowed (max 2 retries)", () => {
  it("MAX_RETRIES is 2", () => {
    expect(MAX_RETRIES).toBe(2);
  });

  it("allows the first and second retry", () => {
    expect(retryAllowed(0)).toBe(true);
    expect(retryAllowed(1)).toBe(true);
  });

  it("blocks the third retry and beyond", () => {
    expect(retryAllowed(2)).toBe(false);
    expect(retryAllowed(3)).toBe(false);
  });

  it("rejects negative attempts", () => {
    expect(retryAllowed(-1)).toBe(false);
  });
});

describe("gates: undoOnFailure (auto-undo failed batch)", () => {
  it("does not undo a successful entry", () => {
    expect(undoOnFailure({ ok: true })).toBe(false);
  });

  it("undoes a failed entry that is not yet undone", () => {
    expect(undoOnFailure({ ok: false })).toBe(true);
    expect(undoOnFailure({ ok: false, undone: false })).toBe(true);
  });

  it("does not undo twice", () => {
    expect(undoOnFailure({ ok: false, undone: true })).toBe(false);
  });
});