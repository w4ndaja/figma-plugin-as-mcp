import { DEFAULT_PORT, PROTOCOL_VERSION } from "@figma-free-mcp/contracts/protocol";
import { BridgeClient } from "./bridge/client";
import { getPageChildren, readMetadata, readNodeById, readScreenshot, readSelection } from "./figma/read";
import { getComponents, getStyles, getVariables } from "./figma/variables";
import { executeWrite } from "./figma/write";
import { batchWrite } from "./figma/batch";

const client = new BridgeClient(`http://127.0.0.1:${DEFAULT_PORT}`, "FreeMCP Figma Bridge");

// Debug panel: shows live bridge state so we can see failures instead of guessing.
const STATUS_HTML = `<div id="s" style="font-family:ui-monospace,monospace;font-size:12px;padding:8px;white-space:pre-wrap">starting…</div>
<script>
  const el = document.getElementById("s");
  window.onmessage = (e) => {
    const d = e.data && (e.data.pluginMessage ?? e.data);
    el.textContent = (d && d.text) || JSON.stringify(d);
  };
</script>`;

figma.showUI(STATUS_HTML, { width: 300, height: 140 });
client.onStatus = (text) => figma.ui.postMessage({ text });

function genId(): string {
  return Math.random().toString(36).slice(2);
}

// FR-402: translate MCP tool calls into Figma Plugin API commands.
async function dispatch(tool: string, params: Record<string, unknown>): Promise<unknown> {
  switch (tool) {
    case "ping":
      return { pong: true };
    case "get_selection":
      return readSelection(params.maxDepth as number | undefined);
    case "get_design_context":
      return readNodeById(params.nodeId as string, params.maxDepth as number | undefined);
    case "get_metadata":
      return readMetadata(params.nodeId as string | undefined);
    case "get_screenshot":
      return readScreenshot(
        params.nodeId as string,
        (params.format as "png" | "jpg" | "svg") ?? "png",
        params.scale as number | undefined,
      );
    case "get_variables":
      return getVariables();
    case "get_styles":
      return getStyles();
    case "get_components":
      return getComponents();
    case "get_page_children":
      return getPageChildren();
    case "batch_run": {
      const data = await batchWrite(params.ops as { tool: string; params: Record<string, unknown> }[]);
      focus(data);
      return data;
    }
    default: {
      const data = await executeWrite(tool, params);
      focus(data);
      return data;
    }
  }
}

// After a write, zoom the canvas onto the created nodes so the agent sees its result.
function focus(data: Record<string, unknown>) {
  const nodes = ((data?.createdIds as string[] | undefined) ?? [])
    .map((id) => figma.getNodeById(id))
    .filter((n): n is SceneNode => n != null);
  if (nodes.length) figma.viewport.scrollAndZoomIntoView(nodes);
}

client.setRequestHandler(async (req) => {
  try {
    const data = await dispatch(req.command.tool, (req.command.params ?? {}) as Record<string, unknown>);
    return { version: PROTOCOL_VERSION, type: "result", id: genId(), requestId: req.requestId, ok: true, data };
  } catch (err) {
    const e = err as Error & { code?: string; suggestion?: string };
    return {
      version: PROTOCOL_VERSION,
      type: "result",
      id: genId(),
      requestId: req.requestId,
      ok: false,
      error: { code: e.code ?? "PLUGIN_ERROR", message: e.message, suggestion: e.suggestion },
    };
  }
});

client.connect();
