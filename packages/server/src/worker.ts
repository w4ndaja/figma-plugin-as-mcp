/**
 * Worker-facing MCP server (thin client) — the agent-side surface of the
 * split bridge architecture (FR-620).
 *
 * The main bridge server (`dist/index.js`) owns the plugin port (3700) and
 * is a long-lived process the Figma plugin connects to; exactly one exists
 * per user, tracked by `~/.figma-bridge-mcp/pid`. This entry is what the
 * harness worker's MCP config spawns (`.jcode/mcp.json` -> dist/worker.js).
 * It never listens on the port itself: on startup it runs `ensureBridge()`
 * (spawns/reuses the main bridge) and then forwards every tool call over
 * `POST /dispatch` to the bridge, which queues it for the plugin and waits
 * for the result (see bridge/supervisor.ts + bridge/host.ts).
 *
 * The tool surface is identical to the full server (read/write/codegen +
 * ping) because `registerTools` is reused with a `Router` whose dispatch
 * seam is the remote HTTP dispatcher.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { BridgeDispatch } from "./bridge/host.js";
import { Router } from "./bridge/router.js";
import { ensureBridge } from "@figma-free-mcp/contracts";
import { CommandStack } from "./state/stack.js";
import { registerTools } from "./tools/index.js";

/** Forward dispatch to the main bridge over HTTP (POST /dispatch). */
export class RemoteDispatch implements BridgeDispatch {
  constructor(private readonly baseUrl: string) {}

  async dispatch(
    requestId: string,
    tool: string,
    params: unknown,
    confirm: boolean,
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool, params, confirm }),
      });
    } catch (err) {
      throw Object.assign(
        new Error(`figma bridge ${this.baseUrl} unreachable: ${(err as Error).message}`),
        {
          code: "BRIDGE_UNREACHABLE",
          suggestion:
            "The main bridge is started automatically by this MCP server; check ~/.figma-bridge-mcp/pid and that port 3700 is free.",
        },
      );
    }
    const body = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: unknown; error?: { code?: string; message?: string; suggestion?: string } }
      | null;
    if (!body || body.ok !== true) {
      const e = body?.error;
      throw Object.assign(new Error(e?.message ?? `dispatch failed (http ${res.status})`), {
        code: e?.code ?? "BRIDGE_ERROR",
        ...(e?.suggestion ? { suggestion: e.suggestion } : {}),
      });
    }
    return body.data;
  }
}

export async function createWorkerServer(
  baseUrlOverride?: string,
): Promise<McpServer> {
  const { baseUrl, reused } = baseUrlOverride
    ? { baseUrl: baseUrlOverride, reused: true }
    : await ensureBridge();
  const router = new Router(new RemoteDispatch(baseUrl), new CommandStack());
  const server = new McpServer({ name: "figma-bridge-client", version: "0.1.0" });
  registerTools(server, router);
  console.error(
    `figma-bridge-client: worker surface ready, forwarding to main bridge at ${baseUrl} ` +
      `(${reused ? "reused" : "spawned"})`,
  );
  return server;
}

const server = await createWorkerServer();
const transport = new StdioServerTransport();
await server.connect(transport);
