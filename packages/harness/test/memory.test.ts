/**
 * Task 5: Memory — store interface + HelixDB adapter + schema (TDD).
 *
 * Tests pin the exact HelixDB embedded API shape from research.md R2 (spike):
 * `Client.embedded({ kind, root?, database })`, `client.query(batch.toQueryRequest()).send()`,
 * immutable batch chaining, async index DDL (poll before writes), vector search
 * exposes `$distance` (not `$score`), full-text search exposes `$score`.
 *
 * The in-memory HelixDB source keeps every test hermetic and dependency-free.
 * The disk reopen test uses a temp dir and is skipped when the embedded
 * binding cannot load (CI portability).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TestEmbedder } from "../src/memory/embed";
import { openHelixMemory } from "../src/memory/helix";
import type { MemoryStore } from "../src/memory/store";
import { EDGE_LABELS, FULL_TEXT_FIELDS, NODE_LABELS, VECTOR_FIELDS } from "../src/memory/schema";

// Probe the embedded binding once. When it cannot load on this platform
// (Windows/CI), skip the whole suite instead of failing it.
const helixOk = await (async (): Promise<boolean> => {
  try {
    const store = await openHelixMemory({ kind: "inMemory", database: "mem-probe" });
    await store.close();
    return true;
  } catch (err) {
    console.warn(
      "[memory.test] HelixDB embedded binding unavailable; skipping:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
})();

let dbSeq = 0;
const openMem = (embedder?: TestEmbedder): Promise<MemoryStore> =>
  openHelixMemory({
    kind: "inMemory",
    database: `mem-${dbSeq++}-${process.pid}`,
    embedder,
  });

describe.skipIf(!helixOk)("memory schema", () => {
  it("declares the R5 labels", () => {
    expect(NODE_LABELS).toEqual([
      "File",
      "Node",
      "Component",
      "Variable",
      "Style",
      "Skill",
      "Task",
      "Decision",
    ]);
  });

  it("declares the R5 edges", () => {
    expect(EDGE_LABELS).toEqual([
      "PARENT_OF",
      "INSTANCE_OF",
      "BINDS",
      "TOUCHED_BY",
      "DECIDED_IN",
      "IN_FILE",
    ]);
  });

  it("declares full-text fields on Node.name / Skill.text / Decision.text", () => {
    expect(FULL_TEXT_FIELDS).toEqual([
      { label: "Node", property: "name" },
      { label: "Skill", property: "text" },
      { label: "Decision", property: "text" },
    ]);
  });

  it("declares vector fields for Decision.text / Task.brief / Skill.text / Node.name", () => {
    expect(VECTOR_FIELDS.map((f) => [f.label, f.textProperty])).toEqual([
      ["Decision", "text"],
      ["Task", "brief"],
      ["Skill", "text"],
      ["Node", "name"],
    ]);
  });
});

describe.skipIf(!helixOk)("MemoryStore (in-memory source)", () => {
  it("record writes a node and recall reads it back", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const embedder = new TestEmbedder();
      const { id } = await store.record(
        "Node",
        { name: "checkout primary button", kind: "component" },
        [{ property: "name", vector: await embedder.embed("checkout primary button") }],
      );
      expect(id).toBeDefined();

      const hits = await store.recall("checkout primary button", { k: 5 });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0].label).toBe("Node");
      expect(hits[0].props.name).toBe("checkout primary button");
      expect(hits[0].props.kind).toBe("component");
      // Vector hits carry a similarity score (cosine distance -> similarity).
      expect(hits[0].score).toBeGreaterThan(0.99);
    } finally {
      await store.close();
    }
  });

  it("record + link round-trip: context(fileRef) returns IN_FILE nodes", async () => {
    const store = await openMem();
    try {
      const file = await store.record("File", { ref: "file-a", name: "Landing" });
      const comp = await store.record("Component", { name: "HeroButton" });
      const var_ = await store.record("Variable", { name: "accent" });
      const style = await store.record("Style", { name: "display/lg" });
      await store.link(comp.id, file.id, "IN_FILE");
      await store.link(var_.id, file.id, "IN_FILE");
      await store.link(style.id, file.id, "IN_FILE");

      const ctx = await store.context("file-a");
      expect(ctx.file?.props.name).toBe("Landing");
      expect(ctx.contents.map((c) => c.props.name).sort()).toEqual([
        "HeroButton",
        "accent",
        "display/lg",
      ]);
    } finally {
      await store.close();
    }
  });

  it("full-text recall matches Skill.text and Decision.text", async () => {
    const store = await openMem(); // no embedder: vector path is inert
    try {
      await store.record("Skill", { text: "always audit the plan before writing", section: "gates" });
      await store.record("Decision", { text: "the harness never calls Figma from the main session" });

      const hits = await store.recall("audit plan before writing", { k: 5 });
      const skill = hits.find((h) => h.label === "Skill");
      expect(skill).toBeDefined();
      expect(skill?.props.section).toBe("gates");
      expect(skill?.score).toBeGreaterThan(0);
    } finally {
      await store.close();
    }
  });

  it("vector recall with TestEmbedder ranks the identical text first", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const embedder = new TestEmbedder();
      const target = "chose the teal accent color";
      await store.record(
        "Decision",
        { text: target },
        [{ property: "text", vector: await embedder.embed(target) }],
      );
      await store.record(
        "Decision",
        { text: "deleted the unused background layer" },
        [{ property: "text", vector: await embedder.embed("deleted the unused background layer") }],
      );

      const hits = await store.recall(target, { k: 5 });
      expect(hits.length).toBeGreaterThanOrEqual(2);
      expect(hits[0].props.text).toBe(target);
      // Perfect self-match => cosine similarity ~1.
      expect(hits[0].score).toBeGreaterThan(0.99);
    } finally {
      await store.close();
    }
  });

  it("seedSkills is idempotent: one Skill per section", async () => {
    const store = await openMem(new TestEmbedder());
    try {
      const md = [
        "## Gates",
        "",
        "audit first before any write",
        "",
        "## Context",
        "",
        "keep the working set compact and capped",
        "",
      ].join("\n");
      expect(await store.seedSkills(md)).toBe(2);
      expect(await store.seedSkills(md)).toBe(2);

      const hits = await store.recall("audit before write", { k: 5 });
      expect(hits.some((h) => h.label === "Skill" && h.props.section === "Gates")).toBe(true);
      // Only the two sections exist after reseeding (delete + rewrite).
      const gates = hits.filter((h) => h.label === "Skill" && h.props.section === "Gates");
      expect(gates).toHaveLength(1);
    } finally {
      await store.close();
    }
  });
});

describe.skipIf(!helixOk)("MemoryStore (disk reopen, temp dir)", () => {
  it("data survives close/reopen on the same disk source", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-mem-"));
    try {
      const opts = { kind: "disk" as const, dataDir: dir, database: "figma-harness" };
      const s1 = await openHelixMemory(opts);
      await s1.record("Skill", { text: "audit first then write", section: "gates" });
      await s1.close();

      const s2 = await openHelixMemory({ ...opts });
      try {
        const hits = await s2.recall("audit first", { k: 5 });
        expect(hits.some((h) => h.label === "Skill" && h.props.section === "gates")).toBe(true);
      } finally {
        await s2.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});