/**
 * Task 12/14 (FR-604/605, FR-620): `figma-memory` worker-side MCP entry (stdio).
 *
 * The worker sub-agent gets a second, separate MCP server with exactly the
 * three capped memory tools (memory.context / memory.record / memory.recall)
 * — never the bridge tools (FR-620). The store is a thin HTTP client to the
 * main bridge, which owns the single HelixDB connection — so a worker process
 * never opens the DB itself (single-owner memory, same as harness-control).
 *
 * Register alongside `figma-mcp-bridge` in the worker-facing MCP config
 * (project-local `.jcode/mcp.json`), e.g.:
 *
 *     "figma-memory": {
 *       "command": "node",
 *       "args": ["<repo>/packages/harness/dist/memory.js"]
 *     }
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ensureBridge } from "@figma-free-mcp/contracts";
import { LocalEmbedder, TestEmbedder } from "./memory/embed.js";
import { harnessBridgeEntry, HttpMemoryStore } from "./memory/http-client.js";
import { defaultDataDir } from "./memory/helix.js";
import { createMemoryMcpServer } from "./memory-mcp.js";

// Same embedder/env contract as the harness-control entry (SC-024).
const embedder = process.env.HARNESS_EMBEDDER === "test" ? new TestEmbedder() : new LocalEmbedder();
const { baseUrl, reused } = await ensureBridge({
  bridgeEntry: harnessBridgeEntry(),
  env: { HARNESS_DATA_DIR: defaultDataDir() },
});
const store = new HttpMemoryStore(baseUrl, embedder);
const server = createMemoryMcpServer({ store, embedder });

console.error(
  "figma-memory: worker memory MCP ready (memory.context, memory.record, memory.recall). " +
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
