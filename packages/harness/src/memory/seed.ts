/**
 * Task 7: Memory — seed skills (script over the MemoryStore seam).
 *
 * Reads skills.md at the repo root, splits it into `## header` sections, and
 * seeds one Skill node per section (label Skill, props text + section) through
 * `HelixMemoryStore.seedSkills`. Idempotency is delete + rewrite: every run
 * drops the whole Skill population and rewrites it, so seeding twice yields
 * exactly one Skill per section (plan Task 7; FR-613).
 *
 * The store (openHelixMemory) and embedders (LocalEmbedder/TestEmbedder) are
 * reused from the Task 5/6 modules; this file only wires file read + store.
 *
 * Run directly to reseed the disk store (defaults: repo skills.md, disk root
 * HARNESS_DATA_DIR or <repo>/.harness/data):
 *
 *   node packages/harness/src/memory/seed.ts        # or: npx tsx ...
 *   HARNESS_DATA_DIR=<dir> node packages/harness/src/memory/seed.ts
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Embedder } from "./embed.js";
import { LocalEmbedder } from "./embed.js";
import { openHelixMemory, splitSections } from "./helix.js";

export interface SeedOptions {
  /** Path to the skills markdown file. Defaults to <cwd>/skills.md. */
  skillsPath?: string;
  /** HelixDB disk root. Defaults to HARNESS_DATA_DIR or <repo>/.harness/data. */
  dataDir?: string;
  /** Storage source. Defaults to "disk"; tests pass "inMemory"/temp dirs. */
  kind?: "disk" | "inMemory";
  /** Database name. Defaults to "figma-harness". */
  database?: string;
  /** Embedder. Defaults to LocalEmbedder (offline HF model, R3). */
  embedder?: Embedder;
}

export interface SeedResult {
  /** Number of `## section` chunks seeded. */
  count: number;
  /** Section headings in file order. */
  sections: string[];
}

/** Resolve the default skills file location (repo-root skills.md). */
export function defaultSkillsPath(): string {
  return resolve(join(process.cwd(), "skills.md"));
}

/**
 * Seed one Skill node per `## section` of the skills file, idempotently.
 * Opens its own store handle (reopen-before-write, research R2) and closes it
 * before returning, so repeated runs over the same disk source never pile up.
 */
export async function seedSkillsFile(options: SeedOptions = {}): Promise<SeedResult> {
  const skillsPath = resolve(options.skillsPath ?? defaultSkillsPath());
  let markdown: string;
  try {
    markdown = readFileSync(skillsPath, "utf8");
  } catch (err) {
    throw new Error(
      `skills.md not found at ${skillsPath} (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  const sections = splitSections(markdown).map((s) => s.section);
  const store = await openHelixMemory({
    kind: options.kind ?? "disk",
    dataDir: options.dataDir,
    database: options.database,
    embedder: options.embedder ?? new LocalEmbedder(),
  });
  try {
    const count = await store.seedSkills(markdown);
    return { count, sections };
  } finally {
    await store.close();
  }
}

async function main(): Promise<void> {
  const result = await seedSkillsFile();
  console.log(
    `Seeded ${result.count} Skill section${result.count === 1 ? "" : "s"} from skills.md:`,
  );
  for (const section of result.sections) console.log(`  - ${section}`);
}

// Run only when executed directly (node/tsx), never when imported by tests or
// the MCP server entry.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
