/**
 * Task 7: Memory — seed skills (script surface, TDD).
 *
 * `seedSkillsFile` is the CLI/script entry over the reusable store seam: it
 * reads skills.md at the repo root, splits it into `## header` sections, and
 * seeds one Skill node per section through `HelixMemoryStore.seedSkills`
 * (delete + rewrite => idempotent). The store is reopened from the same disk
 * source on every run, so re-seeding never duplicates a section.
 *
 * Test shape mirrors memory.test.ts: probe the embedded HelixDB binding once
 * and skip the suite on platforms where it cannot load (CI portability).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { MemoryHit } from "../src/memory/store";
import { TestEmbedder } from "../src/memory/embed";
import { openHelixMemory } from "../src/memory/helix";
import { seedSkillsFile } from "../src/memory/seed";

// Probe the embedded binding once; skip the whole suite if it cannot load.
const helixOk = await (async (): Promise<boolean> => {
  try {
    const store = await openHelixMemory({ kind: "inMemory", database: "seed-probe" });
    await store.close();
    return true;
  } catch (err) {
    console.warn(
      "[seed.test] HelixDB embedded binding unavailable; skipping:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
})();

const FIXTURE = [
  "## Gates",
  "",
  "audit the plan first before any write op",
  "",
  "## Context",
  "",
  "keep the working set compact and capped",
  "",
].join("\n");

/** Disk options bound to a fresh temp dir, aimed at a fixture skills.md. */
function optsFor(dir: string) {
  return {
    skillsPath: join(dir, "skills.md"),
    kind: "disk" as const,
    dataDir: dir,
    database: "figma-harness",
    embedder: new TestEmbedder(),
  };
}

/** Count how many distinct recall hits carry each Skill section. */
function sectionCounts(hits: MemoryHit[]): Map<string, number> {
  const counts = new Map<string, number>();
  const seen = new Set<number | bigint>();
  for (const h of hits) {
    if (h.label !== "Skill" || seen.has(h.id)) continue;
    seen.add(h.id);
    const section = String(h.props.section);
    counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  return counts;
}

describe.skipIf(!helixOk)("seedSkillsFile (script)", () => {
  // Disk opens wait for index builds (see helix.ts), so give this suite room.
  it("seeds one Skill per section twice, idempotent, recall matches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-seed-"));
    try {
      writeFileSync(join(dir, "skills.md"), FIXTURE, "utf8");
      const opts = optsFor(dir);

      expect((await seedSkillsFile(opts)).count).toBe(2);
      // Second run must not duplicate: delete + rewrite on the same disk store.
      expect((await seedSkillsFile(opts)).count).toBe(2);

      const store = await openHelixMemory(opts);
      try {
        const all: MemoryHit[] = [];
        for (const [query, section] of [
          ["audit plan before writing", "Gates"],
          ["compact working set", "Context"],
        ] as const) {
          const hits = await store.recall(query, { k: 10 });
          // The matching section is retrieved for its query (recall matches).
          expect(
            hits.some((h) => h.label === "Skill" && h.props.section === section),
          ).toBe(true);
          all.push(...hits);
        }
        // Idempotency despite two seeds: every section exists exactly once.
        const counts = sectionCounts(all);
        expect(counts.get("Gates")).toBe(1);
        expect(counts.get("Context")).toBe(1);
      } finally {
        await store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("reports a readable error when skills.md is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-seed-missing-"));
    try {
      await expect(seedSkillsFile(optsFor(dir))).rejects.toThrow(/skills\.md/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});