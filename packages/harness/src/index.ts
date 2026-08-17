/**
 * Task 11 (FR-601/620/622/623): harness-control MCP server entry (stdio).
 *
 * `figma-harness` exposes exactly three stateless tools to the main session:
 * `figma.task`, `figma.recall`, `figma.status`. It has no Figma bridge access
 * of its own (FR-601) — the bridge is reachable by worker processes only
 * (FR-620), so the ping seam defaults to `UnreachableBridge`. Memory is
 * embedded HelixDB on disk (FR-610); the embedder is the local offline model
 * (SC-024), override with `HARNESS_EMBEDDER=test` for the deterministic
 * TestEmbedder. `figma.task` spawns the worker LLM via `JcodeLlmCpu` (impl A).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { JcodeLlmCpu } from "./llm/jcode.js";
import { LocalEmbedder, TestEmbedder } from "./memory/embed.js";
import { loadHarnessOverrides } from "./config.js";
import { openHelixMemory } from "./memory/helix.js";
import { registerTools, UnreachableBridge, type HarnessDeps } from "./tools/helpers.js";

// SC-024: local offline embeddings (model served from the HF cache after first
// load). `embedder: "test"` (config file) or HARNESS_EMBEDDER=test (env)
// forces the deterministic TestEmbedder.
const embedder =
  loadHarnessOverrides().embedder === "test" ? new TestEmbedder() : new LocalEmbedder();
const store = await openHelixMemory({ embedder });

const deps: HarnessDeps = {
  store,
  // FR-620: the real bridge is worker-process-only; harness-control only pings.
  bridge: new UnreachableBridge(),
  // Impl A (jcode sub-agent); the daemon (impl B) replaces this later via the
  // LlmCpu seam (FR-603). HARNESS_WORKER_CWD pins the worker's working
  // directory so it loads the repo's MCP servers (e.g. figma-mcp-bridge)
  // regardless of where harness-control itself was spawned.
  llm: new JcodeLlmCpu({ cwd: process.env.HARNESS_WORKER_CWD || undefined }),
};

const server = new McpServer({ name: "figma-harness", version: "0.1.0" });
registerTools(server, deps);

// Instructions go to stderr so they never corrupt the STDIO MCP channel.
console.error(
  "figma-harness: harness-control ready (figma.task, figma.recall, figma.status). " +
    `Memory: HelixDB embedded (${process.env.HARNESS_DATA_DIR ?? "<repo>/.harness/data"}).`,
);

const transport = new StdioServerTransport();
await server.connect(transport);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void store.close().finally(() => process.exit(0));
  });
}