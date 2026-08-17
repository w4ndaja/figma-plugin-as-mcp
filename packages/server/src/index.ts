import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_PORT } from "@figma-free-mcp/contracts";
import { BridgeHost } from "./bridge/host.js";
import { Router } from "./bridge/router.js";
import { CommandStack } from "./state/stack.js";
import { installOfflineGuard } from "./state/log.js";
import { registerTools } from "./tools/index.js";
import { publishBridgePid, unpublishBridgePid, BRIDGE_PID_FILE } from "./bridge/supervisor.js";

// FR-502/503: block any non-loopback network egress from the server process.
installOfflineGuard();

const port = Number(process.env.FREEMCP_PORT ?? DEFAULT_PORT);
const pidFile = process.env.FIGMA_BRIDGE_PID_FILE ?? BRIDGE_PID_FILE;
const host = new BridgeHost(port);
const router = new Router(host, new CommandStack());

host.onPeerChange = (connected) => {
  console.error(`[bridge] Figma plugin ${connected ? "connected" : "disconnected"}`);
};
await host.start();
// Publish ownership so worker-facing MCP servers (`dist/worker.js`) can find
// the active main bridge without spawning a second listener (bridge split).
publishBridgePid(process.pid, host.boundPort, pidFile);

const server = new McpServer({ name: "figma-free-mcp", version: "0.1.0" });
registerTools(server, router);

// Instructions go to stderr so they never corrupt the STDIO MCP channel on stdout.
console.error(`FreeMCP Figma bridge on http://127.0.0.1:${port}. Open the plugin in Figma to connect.`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    unpublishBridgePid(process.pid, pidFile);
    process.exit(0);
  });
}

// The MCP stdio surface is best-effort: when this process runs detached
// (spawned by the supervisor), stdin/stdout are closed and there is nothing
// to serve — the HTTP /dispatch surface is the real worker entry (FR-620).
try {
  const transport = new StdioServerTransport();
  await server.connect(transport);
} catch (err) {
  console.error(`[bridge] stdio MCP surface unavailable (detached run): ${(err as Error).message}`);
}
