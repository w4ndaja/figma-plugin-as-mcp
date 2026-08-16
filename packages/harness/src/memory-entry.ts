/**
 * Task 12/14 (FR-604/605, FR-620): `figma-memory` worker-side MCP entry (stdio).
 *
 * The worker sub-agent gets a second, separate MCP server with exactly the
 * three capped memory tools (memory.context / memory.record / memory.recall)
 * — never the bridge tools (FR-620). This entry wires `createMemoryMcpServer`
 * to the same HelixDB disk store the harness-control server uses, so workers
 * and the main session read/write one shared memory graph (.harness/data).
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
import { LocalEmbedder, TestEmbedder } from "./memory/embed.js";
import { openHelixMemory } from "./memory/helix.js";
import { createMemoryMcpServer } from "./memory-mcp.js";

// Same embedder/env contract as the harness-control entry (SC-024).
const embedder = process.env.HARNESS_EMBEDDER === "test" ? new TestEmbedder() : new LocalEmbedder();
const store = await openHelixMemory({ embedder });
const server = createMemoryMcpServer({ store, embedder });

console.error(
  "figma-memory: worker memory MCP ready (memory.context, memory.record, memory.recall). " +
    `Memory: HelixDB embedded (${process.env.HARNESS_DATA_DIR ?? "<repo>/.harness/data"}).`,
);

const transport = new StdioServerTransport();
await server.connect(transport);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void store.close().finally(() => process.exit(0));
  });
}