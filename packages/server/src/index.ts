import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_PORT } from "@figma-free-mcp/contracts";
import { BridgeHost } from "./bridge/host.js";
import { Router } from "./bridge/router.js";
import { CommandStack } from "./state/stack.js";
import { installOfflineGuard } from "./state/log.js";
import { registerTools } from "./tools/index.js";

// FR-502/503: block any non-loopback network egress from the server process.
installOfflineGuard();

const port = Number(process.env.FREEMCP_PORT ?? DEFAULT_PORT);
const host = new BridgeHost(port);
const router = new Router(host, new CommandStack());

host.onPeerChange = (connected) => {
  console.error(`[bridge] Figma plugin ${connected ? "connected" : "disconnected"}`);
};
host.start();

const server = new McpServer({ name: "figma-free-mcp", version: "0.1.0" });
registerTools(server, router);

// Instructions go to stderr so they never corrupt the STDIO MCP channel on stdout.
console.error(`FreeMCP Figma bridge on http://127.0.0.1:${port}. Open the plugin in Figma to connect.`);

const transport = new StdioServerTransport();
await server.connect(transport);
