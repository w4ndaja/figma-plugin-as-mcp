import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  TOOL_DESCRIPTIONS,
  TOOL_PARAMS,
  type DesignContext,
  type VariableMapping,
} from "@figma-free-mcp/contracts";
import type { Router } from "../bridge/router";
import { register } from "./helpers";
import { designToEl, mapVariables } from "../codegen/mappers";
import { toReactRoot } from "../codegen/react";
import { toVueSfc } from "../codegen/vue";
import { toHtmlPage } from "../codegen/html";

type CtxResult =
  | { ok: true; ctx: DesignContext }
  | { ok: false; error: { code: string; message: string; suggestion?: string } };

// Exported for regression tests (Task 15 live E2E: { nodes: [...] } unwrap).
export async function contextFor(router: Router, nodeId: string): Promise<CtxResult> {
  const r = await router.call("get_design_context", { nodeId }, false, false);
  if (!r.ok) return r;
  // Live-E2E finding (Task 15): the bridge returns { nodes: [DesignContext] } (normalizeNode
  // wrapper), so unwrap the node before feeding the mappers.
  const data = r.data as { nodes?: DesignContext[] };
  const node = data?.nodes?.[0];
  if (!node) {
    return {
      ok: false,
      error: { code: "EMPTY_CONTEXT", message: `get_design_context returned no node for ${nodeId}` },
    };
  }
  return { ok: true, ctx: node };
}

async function variablesFor(router: Router): Promise<VariableMapping[]> {
  const r = await router.call("get_variables", {}, false, false);
  if (!r.ok) return [];
  return ((r.data as { variables: VariableMapping[] }).variables ?? []);
}

// Design-to-code tools fetch the DesignContext + variables through the bridge, then run the
// server-side mappers (FR-301..305). Asset exports from uses_figma_export handle images/codegen.
export function registerCodegenTools(server: McpServer, router: Router) {
  register(server, router, "to_react", TOOL_DESCRIPTIONS.to_react, TOOL_PARAMS.to_react, async (params) => {
    const ctx = await contextFor(router, params.nodeId as string);
    if (!ctx.ok) return ctx;
    const variables = await variablesFor(router);
    const { cssVars, varRefs } = mapVariables(ctx.ctx.variableBindings, variables);
    const el = designToEl(ctx.ctx);
    for (const [prop, ref] of Object.entries(varRefs)) if (el.style[prop]) el.style[prop] = ref;
    return {
      ok: true,
      data: {
        language: "react",
        code: toReactRoot(el, params.includeStyles === true),
        cssVariables: cssVars,
      },
    };
  });

  register(server, router, "to_vue", TOOL_DESCRIPTIONS.to_vue, TOOL_PARAMS.to_vue, async (params) => {
    const ctx = await contextFor(router, params.nodeId as string);
    if (!ctx.ok) return ctx;
    const variables = await variablesFor(router);
    const { cssVars, varRefs } = mapVariables(ctx.ctx.variableBindings, variables);
    const el = designToEl(ctx.ctx);
    for (const [prop, ref] of Object.entries(varRefs)) if (el.style[prop]) el.style[prop] = ref;
    return { ok: true, data: { language: "vue", code: toVueSfc(el), cssVariables: cssVars } };
  });

  register(server, router, "to_html", TOOL_DESCRIPTIONS.to_html, TOOL_PARAMS.to_html, async (params) => {
    const ctx = await contextFor(router, params.nodeId as string);
    if (!ctx.ok) return ctx;
    const variables = await variablesFor(router);
    const { cssVars, varRefs } = mapVariables(ctx.ctx.variableBindings, variables);
    const el = designToEl(ctx.ctx);
    for (const [prop, ref] of Object.entries(varRefs)) if (el.style[prop]) el.style[prop] = ref;
    return { ok: true, data: { language: "html", code: toHtmlPage(el), cssVariables: cssVars } };
  });
}