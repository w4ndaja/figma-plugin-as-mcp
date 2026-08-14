import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Router } from "../bridge/router";
import { registerReadTools } from "./read";
import { registerWriteTools } from "./write";
import { registerCodegenTools } from "./codegen";

export function registerTools(server: McpServer, router: Router) {
  registerReadTools(server, router);
  registerWriteTools(server, router);
  registerCodegenTools(server, router);

  server.registerTool(
    "ping",
    { description: "Health check; returns bridge connectivity and latency." },
    async () => {
      const t0 = Date.now();
      const r = await router.call("ping", {}, false, false);
      const latencyMs = Date.now() - t0;
      const result = r.ok
        ? { ok: true, connected: true, latencyMs }
        : { ok: false, connected: false, message: r.error.message };
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );
}