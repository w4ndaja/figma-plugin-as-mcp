/**
 * Scratch verification (not committed): compare SC-023 recall quality between
 * TestEmbedder and LocalEmbedder on identical freshly seeded skills.
 *
 * Both stores get the exact same 8 skills.md sections; each recalls the same
 * semantic queries. TestEmbedder vectors are hash-derived (no semantics), so
 * its "vector scores" are noise; LocalEmbedder should return the sections
 * that actually match the question.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TestEmbedder, LocalEmbedder } from "./src/memory/embed.js";
import { openHelixMemory } from "./src/memory/helix.js";

const skills = readFileSync(new URL("../../skills.md", import.meta.url), "utf8");

const queries = [
  "apply design tokens to a button component",
  "build a sidebar component with auto layout",
  "verify the design with screenshots before done",
  "which colors and radii come from the token library",
  "create a top bar with a primary button",
];

async function run(label: string, embedder: { embed: (t: string) => Promise<number[]> }): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `embed-${label}-`));
  try {
    const store = await openHelixMemory({ dataDir: dir, embedder });
    try {
      await store.seedSkills(skills);
      console.log(`\n=== ${label} (${(await embedder.embed("probe")).length}-dim) ===`);
      for (const q of queries) {
        const hits = await store.recall(q, { k: 3 });
        console.log(`\nQ: ${q}`);
        for (const h of hits) {
          const section = String(h.props.section ?? "?");
          console.log(`  [${h.score === undefined ? "?" : h.score.toFixed(3)}] ${section}`);
        }
      }
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await run("TestEmbedder", new TestEmbedder());
await run("LocalEmbedder", new LocalEmbedder());
