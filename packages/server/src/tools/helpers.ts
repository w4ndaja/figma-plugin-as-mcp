import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { Router } from "../bridge/router";

export type ToolResult = { ok: false; error: { code: string; message: string; suggestion?: string } } | { ok: true; data: unknown };

export function register(
  server: McpServer,
  _router: Router,
  name: string,
  description: string,
  schema: AnySchema,
  fn: (params: Record<string, unknown>) => Promise<ToolResult>,
) {
  server.registerTool(
    name,
    { description, inputSchema: schema },
    (args: unknown) => handle(fn, (args ?? {}) as Record<string, unknown>),
  );
}

async function handle(fn: (params: Record<string, unknown>) => Promise<ToolResult>, params: Record<string, unknown>) {
  let result: ToolResult;
  try {
    result = await fn(params);
  } catch (err) {
    result = { ok: false, error: { code: "TOOL_ERROR", message: (err as Error).message } };
  }
  return {
    isError: !result.ok,
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
  };
}
