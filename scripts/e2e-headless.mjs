// Headless E2E for the FreeMCP Figma bridge, using ../aion/figma.md (Aion
// interface design brief) as the test scenario.
//
// Verifies the FULL pipeline up to the Figma canvas: MCP stdio client → Router
// → BridgeHost → HTTP long-poll (127.0.0.1:3700) → simulated plugin peer →
// result → MCP response. The real canvas needs the Figma desktop app; this
// harness proves everything before it (transport, dispatch, request-frame
// shapes, consent flag, tool availability for the scenario's deliverables).
//
// Usage:  npm run build:server && node scripts/e2e-headless.mjs
//         (when the always-on session server already holds 3700, run
//          FREEMCP_PORT=3710 node scripts/e2e-headless.mjs to co-exist)
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.FREEMCP_PORT ?? 3700);
const BASE = `http://127.0.0.1:${PORT}`;

// ---- tiny HTTP plugin peer (mirrors packages/plugin BridgeClient) ----------
let peerId = null;
let peerClosed = false;
const seenRequests = [];
const seenConfirms = [];

function cannedFor(tool, params) {
  // Aion scenario mapping: pages -> create_frame, tokens -> set_variable,
  // component library -> create_component/duplicate_node, batch -> batch_run.
  if (tool === "get_selection" || tool === "get_design_context" || tool === "get_metadata") {
    return {
      id: "page:aion",
      type: "PAGE",
      name: "Aion Dashboard",
      children: [
        { id: "frame:sidebar", type: "FRAME", name: "Sidebar", x: 0, y: 0, width: 240, height: 900 },
        { id: "frame:dashboard", type: "FRAME", name: "Dashboard", x: 240, y: 0, width: 1040, height: 900 },
      ],
    };
  }
  if (tool === "batch_run") {
    return { results: (params?.ops ?? []).map((op) => ({ tool: op.tool, id: `node:${op.tool}`, ok: true })) };
  }
  if (tool === "create_frame") return { id: "node:frame", name: params?.name ?? "frame" };
  if (tool === "create_text") return { id: "node:text", characters: params?.characters ?? "" };
  if (tool === "create_component") return { id: "component:button" };
  if (tool === "create_component_instance") return { id: "instance:button" };
  if (tool === "duplicate_node") return { id: "node:dupe" };
  if (tool === "set_variable") return { ok: true, bound: params?.variableId };
  if (tool === "apply_fill") return { ok: true };
  if (tool === "undo") return { ok: true, reversed: "top-entry" };
  if (tool === "delete_node") return { ok: true };
  return { ok: true };
}

async function peerRegister() {
  const id = "peer-e2e-" + Math.random().toString(36).slice(2);
  const res = await fetch(`${BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ version: 1, type: "register", id, name: "E2E Aion peer", capabilities: ["read", "write"] }),
  });
  if (res.status !== 200) throw new Error(`register failed: HTTP ${res.status}`);
  peerId = id;
}

async function peerLoop() {
  while (!peerClosed) {
    try {
      const res = await fetch(`${BASE}/next`);
      if (res.status === 204) continue;
      const msg = await res.json();
      if (msg.type !== "request") continue;
      seenRequests.push({ tool: msg.command.tool, params: msg.command.params, confirm: msg.confirm, requestId: msg.requestId });
      if (msg.confirm) seenConfirms.push(msg.command.tool);
      const data = cannedFor(msg.command.tool, msg.command.params);
      await fetch(`${BASE}/result`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ version: 1, type: "result", id: "r" + Math.random(), requestId: msg.requestId, ok: true, data }),
      });
    } catch (err) {
      if (peerClosed) return;
      console.error(`[peer] poll error: ${err.message}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

// ---- assertions -------------------------------------------------------------
let failures = 0;
const pass = (label) => console.log(`  PASS  ${label}`);
const fail = (label, detail) => { failures++; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`); };
const assert = (cond, label, detail) => (cond ? pass(label) : fail(label, detail));

const toolNames = (tools) => new Set((tools ?? []).map((t) => t.name));

// Server wraps every tool result as { ok: true, data } (or { ok: false, error }).
function unwrap(res, label) {
  const txt = res.content.map((c) => c.text ?? "").join("");
  try {
    const obj = JSON.parse(txt);
    return obj;
  } catch (err) {
    fail(`parse response (${label})`, `not JSON: ${txt.slice(0, 160)}`);
    return {};
  }
}

const REQUIRED_AION_TOOLS = [
  "ping", "get_selection", "get_design_context",      // read: pages + context
  "create_frame", "create_text", "create_component", "duplicate_node", "apply_fill", // write: pages + component library
  "set_variable",                                      // design tokens
  "batch_run", "undo",                                 // batch + consent/undo
  "to_react", "to_html", "to_vue",                     // design-to-code
];

// ---- run --------------------------------------------------------------------
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["packages/server/dist/index.js"],
  cwd: REPO,
  env: { ...process.env, FREEMCP_PORT: String(PORT) },
  stderr: "pipe",
});

console.log("FreeMCP Figma bridge — headless E2E (Aion scenario)");
console.log("1) MCP client → stdio → server; simulated plugin peer on", BASE);

const client = new Client({ name: "e2e-headless", version: "1.0.0" });
await client.connect(transport);

try {
  const { tools } = await client.listTools();
  const names = toolNames(tools);
  console.log(`   server exposes ${names.size} tools`);
  for (const t of REQUIRED_AION_TOOLS) {
    assert(names.has(t), `tool available: ${t}`, `missing from ${[...names].join(", ")}`);
  }

  console.log("2) plugin peer registers; server acks");
  await peerRegister();
  const peer = peerLoop();

  console.log("3) read round-trip: get_selection → long-poll → canned DesignContext → MCP");
  const sel = await client.callTool({ name: "get_selection", arguments: {} });
  const selData = unwrap(sel, "get_selection");
  assert(sel.ok !== false && selData.ok === true, "get_selection ok envelope", JSON.stringify(selData.error ?? ""));
  assert(selData.data?.id === "page:aion" && selData.data?.children?.length === 2,
    "get_selection returned canned Aion page tree");

  console.log("4) write round-trip: create_frame (Aion page) with consent + auto layout");
  const frameArgs = {
    name: "Page/Aion Dashboard",
    x: 0, y: 0, width: 1280, height: 900,
    layout: { mode: "VERTICAL", itemSpacing: 8, padding: { top: 16, right: 16, bottom: 16, left: 16 }, primaryAxisAlignItems: "MIN", counterAxisAlignItems: "MIN" },
    confirm: true,
  };
  const frame = await client.callTool({ name: "create_frame", arguments: frameArgs });
  const frameReq = seenRequests.find((r) => r.tool === "create_frame");
  assert(frameReq !== undefined, "server dispatched create_frame to peer");
  assert(frameReq.confirm === true, "confirm flag passed through request frame", `got ${frameReq.confirm}`);
  assert(frameReq.params.name === "Page/Aion Dashboard", "params.name preserved in frame");
  assert(frameReq.params.layout?.mode === "VERTICAL", "auto-layout mode preserved in frame");
  const frameData = unwrap(frame, "create_frame");
  assert(frameData.data?.id === "node:frame", "MCP received peer result");

  console.log("5) batch_run (Aion page set + component library) with consent");
  // FR-404: each op is re-validated against its base schema (no per-op confirm).
  const batchArgs = {
    ops: [
      { tool: "create_frame", params: { name: "Page/Task Detail", x: 0, y: 0, width: 1280, height: 900 } },
      { tool: "create_frame", params: { name: "Page/Design Lab", x: 0, y: 0, width: 1280, height: 900 } },
      { tool: "create_component", params: { name: "Component/Button", x: 0, y: 0, width: 96, height: 32 } },
      { tool: "create_text", params: { characters: "Aion", x: 0, y: 0 } },
    ],
    confirm: true,
  };
  const batch = await client.callTool({ name: "batch_run", arguments: batchArgs });
  const batchReq = seenRequests.find((r) => r.tool === "batch_run");
  assert(batchReq && batchReq.params.ops.length === 4, "batch_run carries all 4 Aion ops to peer", batchReq ? `got ${batchReq.params.ops.length}` : "no request");
  assert(batchReq.confirm === true, "batch consent flag forwarded");
  const batchData = unwrap(batch, "batch_run");
  assert(batchData.data?.results?.length === 4, "peer batch results (4) returned to MCP");

  console.log("6) design tokens + undo (FR-403 consent stack, server-local history)");
  const tok = await client.callTool({ name: "set_variable", arguments: { variableId: "var:primary", property: "fill", nodeId: "node:frame", confirm: true } });
  const tokReq = seenRequests.find((r) => r.tool === "set_variable");
  assert(tokReq !== undefined && tokReq.params.variableId === "var:primary", "set_variable dispatched with variableId");
  const und = await client.callTool({ name: "undo", arguments: {} });
  const undData = unwrap(und, "undo");
  assert(typeof undData.data?.undone === "number" && undData.data.undone >= 1,
    "undo popped >=1 write from server history", JSON.stringify(undData.data));

  peerClosed = true;
  await peer.catch(() => {});
  console.log(failures === 0 ? "\nRESULT: ALL E2E CHECKS PASSED" : `\nRESULT: ${failures} CHECK(S) FAILED`);
} finally {
  peerClosed = true;
  await client.close();
}
process.exit(failures === 0 ? 0 : 1);
