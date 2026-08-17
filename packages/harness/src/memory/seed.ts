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
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureBridge } from "@figma-free-mcp/contracts";
import type { Embedder } from "./embed.js";
import { LocalEmbedder } from "./embed.js";
import { harnessBridgeEntry, HttpMemoryStore } from "./http-client.js";
import { defaultDataDir, openHelixMemory, splitSections } from "./helix.js";

export interface SeedOptions {
  /** Path to the skills markdown file. Defaults to repo-root skills.md. */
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

/**
 * Resolve the default skills file location: the repo-root `skills.md`.
 * `npm run` sets CWD to the workspace dir (`packages/harness`), so walk up
 * from CWD to the first ancestor that actually contains `skills.md`, and fall
 * back to this file's own repo layout (`../../../../skills.md`).
 */
export function defaultSkillsPath(): string {
  let dir = resolve(process.cwd());
  for (;;) {
    const candidate = join(dir, "skills.md");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return fileURLToPath(new URL("../../../../skills.md", import.meta.url));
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

/**
 * Seed through the single-owner bridge: the CLI computes per-section vectors
 * (the client owns the embedder) and forwards markdown + vectors to the
 * bridge's `/memory/seed` — the same path workers and harness-control use, so
 * a running bridge is never contended by a second process opening HelixDB.
 */
export async function seedSkillsViaBridge(
  markdown: string,
  embedder: Embedder = new LocalEmbedder(),
): Promise<{ count: number; reused: boolean }> {
  const { baseUrl, reused } = await ensureBridge({
    bridgeEntry: harnessBridgeEntry(),
    env: { HARNESS_DATA_DIR: defaultDataDir() },
  });
  const store = new HttpMemoryStore(baseUrl, embedder);
  const vectors = await Promise.all(splitSections(markdown).map((s) => embedder.embed(s.text)));
  const count = await store.seedSkills(markdown, { vectors });
  return { count, reused };
}

async function main(): Promise<void> {
  const skillsPath = resolve(defaultSkillsPath());
  const markdown = readFileSync(skillsPath, "utf8");
  const sections = splitSections(markdown).map((s) => s.section);
  const { count, reused } = await seedSkillsViaBridge(markdown);
  console.log(
    `Seeded ${count} Skill section${count === 1 ? "" : "s"} from skills.md ` +
      `(bridge ${reused ? "reused" : "spawned"}):`,
  );
  for (const section of sections) console.log(`  - ${section}`);
}

// Run only when executed directly (node/tsx), never when imported by tests or
// the MCP server entry.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
