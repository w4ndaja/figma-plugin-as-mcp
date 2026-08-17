/**
 * figma-mcp — the single MCP entry (consolidated).
 *
 * One stdio McpServer registers the FULL tool surface in one process,
 * replacing the previous split (figma-mcp-bridge worker client, figma-harness,
 * figma-memory):
 *
 *   - figma tools (read/write/codegen + ping)  — server tool group
 *   - memory.context / memory.record / memory.recall — capped memory tools
 *   - figma.task / figma.recall / figma.status  — harness tools
 *
 * This entry is always a thin client over the detached bridge singleton
 * (single-owner HelixDB + plugin port, FR-610/620): `ensureBridge()` reuses a
 * live bridge or revives a stale one, and every tool call forwards over the
 * bridge's loopback HTTP surface (`POST /dispatch` + `/memory/*`). The bridge
 * itself auto-ingests every figma tool result into HelixDB (GraphRecorder), so
 * reads made from THIS server also populate the design graph automatically.
 *
 * Workers spawned by `figma.task` (JcodeLlmCpu → `jcode run`) boot with the
 * repo's `.jcode/mcp.json`, which points back at this same entry; their
 * figma-mcp instance reuses the running bridge, so no process ever binds the
 * plugin port except the detached singleton.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureBridge, defaultBridgeEntry } from "@figma-free-mcp/contracts";
import { HttpBridge, HttpMemoryStore } from "@figma-free-mcp/harness/memory";
import { LocalEmbedder, TestEmbedder } from "@figma-free-mcp/harness/memory/embed";
import { registerMemoryTools } from "@figma-free-mcp/harness/memory-mcp";
import { registerTools as registerHarnessTools } from "@figma-free-mcp/harness/tools";
import { JcodeLlmCpu } from "@figma-free-mcp/harness/llm/jcode";
import type { BridgeDispatch } from "./bridge/host.js";
import { Router } from "./bridge/router.js";
import { CommandStack } from "./state/stack.js";
import { registerTools as registerFigmaTools } from "./tools/index.js";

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
            "The main bridge is started automatically by this MCP server; check ~/.figma-bridge-mcp/pid and that the plugin port is free.",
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

/** Repo root: dist (packages/server/dist) and src are 2 levels under it. */
export function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../..");
}

/**
 * Build the consolidated figma-mcp McpServer. `baseUrlOverride` bypasses
 * ensureBridge for tests that mount their own BridgeHost.
 */
export async function createFigmaMcpServer(baseUrlOverride?: string): Promise<McpServer> {
  const { baseUrl, reused } = baseUrlOverride
    ? { baseUrl: baseUrlOverride, reused: true }
    : await ensureBridge({ bridgeEntry: defaultBridgeEntry() });
  const embedder = process.env.HARNESS_EMBEDDER === "test" ? new TestEmbedder() : new LocalEmbedder();
  const store = new HttpMemoryStore(baseUrl, embedder);

  const server = new McpServer({ name: "figma-mcp", version: "0.1.0" });
  // figma tools: read/write/codegen + ping (thin client forwarding to the bridge).
  registerFigmaTools(server, new Router(new RemoteDispatch(baseUrl), new CommandStack()));
  // memory tools: capped worker memory (context / record / recall).
  registerMemoryTools(server, { store, embedder });
  // harness tools: figma.task / figma.recall / figma.status. Workers spawned
  // by figma.task boot from the repo (their .jcode/mcp.json points at this
  // same entry); the worker must be jcode CLI, pinned by HARNESS_WORKER_CWD or
  // the repo root, so it resolves the repo's MCP config.
  registerHarnessTools(server, {
    store,
    bridge: new HttpBridge(baseUrl),
    llm: new JcodeLlmCpu({ cwd: process.env.HARNESS_WORKER_CWD || repoRoot() }),
  });

  console.error(
    `figma-mcp: single entry ready (figma tools + memory.* + figma.task/recall/status). ` +
      `Bridge: ${baseUrl} (${reused ? "reused" : "spawned"}); ` +
      "memory and plugin port owned by the bridge singleton.",
  );
  return server;
}

const server = await createFigmaMcpServer();
const transport = new StdioServerTransport();
await server.connect(transport);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => process.exit(0)); // thin client owns no DB/port
}