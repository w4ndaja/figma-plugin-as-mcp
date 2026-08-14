/**
 * Task 11 (FR-601/620/622/623): harness-control tool plumbing.
 *
 * The harness-control surface is exactly three stateless MCP tools
 * (`figma.task`, `figma.recall`, `figma.status`) with no LLM and no Figma
 * bridge access of its own (FR-601). This module provides:
 *
 * - the `ToolResult` contract and `register()` helper (same convention as
 *   packages/server): every handler returns `{ ok, data }` or
 *   `{ ok:false, error:{ code, message } }`, serialized as JSON text content;
 * - the **bridge seam**: `Bridge.ping()` is the only bridge surface
 *   harness-control touches. The real `figma-mcp-bridge` server is reachable
 *   by worker processes only (FR-620), so the default `UnreachableBridge`
 *   reports disconnected until a worker-side probe is wired; tests inject a
 *   mock.
 * - `HarnessDeps`, the injectable wiring (store, bridge, LlmCpu, optional
 *   node-count provider) and `registerTools`, which registers the three tools.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { LlmCpu } from "../llm/types.js";
import type { MemoryStore } from "../memory/store.js";
import { registerRecall } from "./recall.js";
import { registerStatus, type CountNodes } from "./status.js";
import { registerTask } from "./task.js";

/** Canonical tool result: `{ ok, data }` or `{ ok:false, error }`. */
export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string } };

export function ok(data: unknown): ToolResult {
  return { ok: true, data };
}

export function err(code: string, message: string): ToolResult {
  return { ok: false, error: { code, message } };
}

/** Serialize a ToolResult as an MCP JSON text content block. */
export function toContent(result: ToolResult): {
  isError: boolean;
  content: [{ type: "text"; text: string }];
} {
  return {
    isError: !result.ok,
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
  };
}

/**
 * The Figma bridge seam (FR-620): harness-control only ever pings. The real
 * bridge server is worker-process-only; a future worker-side probe can plug in
 * here without touching the tools.
 */
export interface BridgePing {
  /** Whether the Figma plugin is reachable through the bridge. */
  connected: boolean;
  /** Round-trip latency in ms when the probe succeeded. */
  latencyMs?: number;
  /** Human-readable note (e.g. why the probe failed). */
  message?: string;
}

export interface Bridge {
  ping(): Promise<BridgePing>;
}

/** Default bridge: reports disconnected — real bridge is worker-side only. */
export class UnreachableBridge implements Bridge {
  async ping(): Promise<BridgePing> {
    return {
      connected: false,
      message:
        "figma-mcp-bridge is reachable by worker processes only (FR-620); " +
        "harness-control has no bridge access of its own",
    };
  }
}

/** Injectable wiring shared by the three tools. */
export interface HarnessDeps {
  /** HelixDB-backed memory (recall/record/context). */
  store: MemoryStore;
  /** Bridge ping seam (mocked in tests; UnreachableBridge by default). */
  bridge: Bridge;
  /** LlmCpu used by figma.task (JcodeLlmCpu by default in index.ts). */
  llm: LlmCpu;
  /** Optional node-count provider for figma.status. */
  countNodes?: CountNodes;
}

/** Register a single tool whose handler returns a ToolResult. */
export function register(
  server: McpServer,
  name: string,
  description: string,
  schema: AnySchema,
  fn: (params: Record<string, unknown>) => Promise<ToolResult>,
): void {
  server.registerTool(
    name,
    { description, inputSchema: schema },
    (args: unknown) => run(fn, (args ?? {}) as Record<string, unknown>),
  );
}

async function run(
  fn: (params: Record<string, unknown>) => Promise<ToolResult>,
  params: Record<string, unknown>,
): Promise<ReturnType<typeof toContent>> {
  let result: ToolResult;
  try {
    result = await fn(params);
  } catch (err) {
    result = {
      ok: false,
      error: { code: "TOOL_ERROR", message: (err as Error).message },
    };
  }
  return toContent(result);
}

/** Register the three stateless harness-control tools (FR-601). */
export function registerTools(server: McpServer, deps: HarnessDeps): void {
  registerTask(server, deps);
  registerRecall(server, deps);
  registerStatus(server, deps);
}
