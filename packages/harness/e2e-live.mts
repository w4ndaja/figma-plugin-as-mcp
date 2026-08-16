/**
 * Live Task 15 E2E driver (v2): spawns server/dist/index.js on :3700, drives
 * the real plugin via minimal MCP/JSON-RPC over stdio, writes a transcript
 * file, and self-terminates after 45s so output is never lost.
 */
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Repo root = two levels up from packages/harness so the driver is portable.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOG = join(ROOT, "e2e-live.out.log");
writeFileSync(LOG, "");

const log = (line) => {
  appendFileSync(LOG, line + "\n");
  process.stdout.write(line + "\n");
};

const server = spawn(
  process.execPath,
  [join(ROOT, "packages/server/dist/index.js")],
  { env: { ...process.env, FREEMCP_PORT: "3700" }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
);

let buf = "";
const pending = new Map();
let msgId = 0;

server.stdout.setEncoding("utf8");
server.stdout.on("data", (d) => {
  buf += d;
  for (;;) {
    const nl = buf.indexOf("\n");
    if (nl < 0) return;
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    }
  }
});
server.stderr.setEncoding("utf8");
server.stderr.on("data", (d) => log("[server-stderr] " + d.trim()));
server.on("error", (e) => log("[spawn-error] " + e.message));
server.on("exit", (c) => log("[server-exit] " + c));

function send(method, params) {
  const id = ++msgId;
  const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
  server.stdin.write(body + "\n");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

function notify(method, params) {
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(tool, args) {
  const r = await send("tools/call", { name: tool, arguments: args ?? {} });
  return r;
}

const die = setTimeout(() => {
  log("[driver] 45s self-timeout reached");
  try { server.kill(); } catch { /* ignore */ }
  process.exit(1);
}, 45000);

try {
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "task15-e2e", version: "2" } });
  notify("notifications/initialized", {});
  await sleep(2500);

  const ping = await call("ping");
  log("PING=" + JSON.stringify(ping).slice(0, 200));

  const t3 = await call("batch_run", {
    confirm: true,
    ops: [
      {
        tool: "create_frame",
        params: {
          name: "E2E/TokenFrame",
          x: 140, y: 6200, width: 320, height: 120,
          layout: { mode: "VERTICAL", itemSpacing: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, primaryAxisAlignItems: "MIN", counterAxisAlignItems: "MIN" },
          primaryAxisSizing: "FIXED", counterAxisSizing: "FIXED",
        },
      },
    ],
  });
  log("T3=" + JSON.stringify(t3).slice(0, 300));
  const frameId = (JSON.parse(t3.content?.[0]?.text ?? "{}").data?.createdIds?.[0]) ?? "50:9999";

  const t3b = await call("create_text", {
    name: "Title", parent: frameId, characters: "E2E Token Frame",
    x: 156, y: 6216, fontSize: 18, fontWeight: 600, fontFamily: "Inter",
    color: { r: 0.902, g: 0.929, b: 0.953 }, textAutoResize: "HEIGHT", confirm: true,
  });
  log("T3b=" + JSON.stringify(t3b).slice(0, 250));

  const t4 = await call("apply_fill", {
    nodeId: frameId, confirm: true,
    fill: { type: "SOLID", color: { r: 0.086, g: 0.106, b: 0.133 }, opacity: 1 },
  });
  log("T4=" + JSON.stringify(t4).slice(0, 250));

  const rb = await call("get_design_context", { nodeId: frameId, maxDepth: 2 });
  const node = JSON.parse(rb.content?.[0]?.text ?? "{}").data?.nodes?.[0];
  log("T4-readback=" + (node ? `${node.name} ${JSON.stringify(node.fills?.[0]?.color)} children:${node.children?.length}` : "none"));

  const t5 = await call("to_react", { nodeId: frameId });
  log("T5=" + JSON.stringify(t5).slice(0, 400));
} catch (err) {
  log("[driver-error] " + err.message);
} finally {
  clearTimeout(die);
  try { server.kill(); } catch { /* ignore */ }
  process.exit(0);
}