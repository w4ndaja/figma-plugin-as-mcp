import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  TOOL_DESCRIPTIONS,
  TOOL_PARAMS,
  WRITE_TOOL_NAMES,
  validateBatchOp,
} from "@figma-free-mcp/contracts";
import type { Router } from "../bridge/router";
import { register, type ToolResult } from "./helpers";

// FR-504: every write op requires explicit consent (confirm: true) before dispatch.
function withConsent(fn: (params: Record<string, unknown>) => Promise<ToolResult>) {
  return async (params: Record<string, unknown>): Promise<ToolResult> => {
    if (params.confirm !== true) {
      return {
        ok: false,
        error: {
          code: "CONSENT_REQUIRED",
          message: `"write" operations require explicit consent`,
          suggestion: "Pass confirm: true to grant consent for this write (and its batch).",
        },
      };
    }
    return fn(params);
  };
}

export function registerWriteTools(server: McpServer, router: Router) {
  for (const name of WRITE_TOOL_NAMES) {
    register(
      server,
      router,
      name,
      TOOL_DESCRIPTIONS[name],
      TOOL_PARAMS[name],
      withConsent(async (params) => router.call(name, params, true)),
    );
  }

  register(
    server,
    router,
    "batch_run",
    TOOL_DESCRIPTIONS.batch_run,
    TOOL_PARAMS.batch_run,
    withConsent(async (params) => {
      // Re-validate each op against its own schema (FR-404) before forwarding as one request.
      const ops = (params.ops as unknown[]).map(validateBatchOp);
      return router.call("batch_run", { ops }, true);
    }),
  );

  register(server, router, "undo", TOOL_DESCRIPTIONS.undo, TOOL_PARAMS.undo, async (params) => {
    const { undone, warnings } = await router.undo(params.count as number);
    return { ok: true, data: { undone, warnings } };
  });
}
