import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TOOL_DESCRIPTIONS, TOOL_PARAMS } from "@figma-free-mcp/contracts";
import type { Router } from "../bridge/router";
import { register } from "./helpers";

// Reads are pure bridge dispatches — all domain logic lives in the Figma plugin
// (node normalizer, variables, styles, export). At the server layer they are identical.
export function registerReadTools(server: McpServer, router: Router) {
  for (const name of [
    "get_selection",
    "get_design_context",
    "get_metadata",
    "get_screenshot",
    "get_variables",
    "get_styles",
    "get_components",
    "get_page_children",
  ]) {
    register(server, router, name, TOOL_DESCRIPTIONS[name], TOOL_PARAMS[name], async (params) =>
      router.call(name, params, false),
    );
  }
}
