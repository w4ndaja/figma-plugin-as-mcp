import { describe, expect, it } from "vitest";
import { EMBED_DIM, LocalEmbedder, TestEmbedder } from "../src/memory/embed";

const l2Length = (v: number[]): number =>
  Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));

describe("TestEmbedder", () => {
  it("returns EMBED_DIM (384) floats", async () => {
    const v = await new TestEmbedder().embed("hello harness");
    expect(v).toHaveLength(EMBED_DIM);
    expect(v).toHaveLength(384);
  });

  it("is deterministic: same input -> identical output", async () => {
    const a = await new TestEmbedder().embed("figma task: rename frame");
    const b = await new TestEmbedder().embed("figma task: rename frame");
    expect(a).toEqual(b);
  });

  it("is L2-normalized (length ~1)", async () => {
    const v = await new TestEmbedder().embed("hello harness");
    expect(l2Length(v)).toBeCloseTo(1, 9);
  });

  it("distinguishes different inputs", async () => {
    const a = await new TestEmbedder().embed("rename the frame");
    const b = await new TestEmbedder().embed("delete the layer");
    expect(a).not.toEqual(b);
  });
});

// Probe model availability once. Running the suite must not fail when the
// model (or network) is unavailable, so the LocalEmbedder test is skipped
// instead of failing CI.
const localProbe = await (async (): Promise<{ ok: boolean; dim: number }> => {
  try {
    const v = await new LocalEmbedder().embed("hello harness");
    return { ok: true, dim: v.length };
  } catch (err) {
    console.warn(
      "[embed.test] LocalEmbedder unavailable (offline / no cached model); skipping:",
      err instanceof Error ? err.message : String(err),
    );
    return { ok: false, dim: 0 };
  }
})();

describe.skipIf(!localProbe.ok)("LocalEmbedder", () => {
  it("returns EMBED_DIM (384) floats", () => {
    expect(localProbe.dim).toBe(EMBED_DIM);
    expect(localProbe.dim).toBe(384);
  });

  it("returns an L2-normalized vector", async () => {
    const v = await new LocalEmbedder().embed("hello harness");
    expect(v).toHaveLength(EMBED_DIM);
    expect(l2Length(v)).toBeCloseTo(1, 4);
  });
});
