/**
 * Task 11 (FR-601/620/622/623): harness-control MCP server entry (stdio).
 *
 * `figma-harness` exposes exactly three stateless tools to the main session:
 * `figma.task`, `figma.recall`, `figma.status`. It has no Figma bridge access
 * of its own (FR-601) — but it DOES talk to the main bridge over loopback
 * HTTP: the bridge is the single owner of the HelixDB memory (FR-610) and the
 * plugin port (FR-620). On startup this entry runs `ensureBridge()` (shared
 * supervisor): reuse the running bridge if its pid is alive and healthy,
 * otherwise revive it and republish the pid. The memory store here is a thin
 * HTTP client — this process never opens the DB itself. The embedder is the
 * local offline model (SC-024), override with `HARNESS_EMBEDDER=test` for the
 * deterministic TestEmbedder. `figma.task` spawns the worker LLM via
 * `JcodeLlmCpu` (impl A).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ensureBridge } from "@figma-free-mcp/contracts";
import { JcodeLlmCpu } from "./llm/jcode.js";
import { LocalEmbedder, TestEmbedder } from "./memory/embed.js";
import { harnessBridgeEntry, HttpBridge, HttpMemoryStore } from "./memory/http-client.js";
import { defaultDataDir } from "./memory/helix.js";
import { loadHarnessOverrides } from "./config.js";
import { registerTools, type HarnessDeps } from "./tools/helpers.js";

// SC-024: local offline embeddings (model served from the HF cache after first
// load). `embedder: "test"` (config file) or HARNESS_EMBEDDER=test (env)
// forces the deterministic TestEmbedder.
const embedder =
  loadHarnessOverrides().embedder === "test" ? new TestEmbedder() : new LocalEmbedder();

// Single-owner memory: the bridge opens HelixDB once; this process is a thin
// client. ensureBridge() reuses a live bridge (pid file + /health) and revives
// a stale one, handing the same data dir to the spawned singleton.
const { baseUrl, reused } = await ensureBridge({
  bridgeEntry: harnessBridgeEntry(),
  env: { HARNESS_DATA_DIR: defaultDataDir() },
});
const store = new HttpMemoryStore(baseUrl, embedder);

const deps: HarnessDeps = {
  store,
  // The bridge is reachable over loopback HTTP from this process, so
  // figma.status now reports real plugin connectivity (ping seam).
  bridge: new HttpBridge(baseUrl),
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
    `Bridge: ${baseUrl} (${reused ? "reused" : "spawned"}); ` +
    `Memory: single-owner HelixDB at ${defaultDataDir()} (owned by the bridge).`,
);

const transport = new StdioServerTransport();
await server.connect(transport);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void store.close().finally(() => process.exit(0));
  });
}
