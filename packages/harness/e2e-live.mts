/**
 * Live Task 15 E2E driver (v3, FR-620 bridge split): drives the HARNESS
 * (`figma.task` wait:false + `figma.status` polling), NOT a second bridge.
 *
 * Architecture change vs v2: the main bridge on :3700 is a long-lived,
 * supervisor-owned process (`~/.figma-bridge-mcp/pid`, src/bridge/supervisor).
 * Workers reuse it via the thin `figma-mcp-bridge` client (dist/worker.js).
 * This driver spawns harness-control (packages/harness/dist/index.js) over
 * stdio, runs the 5 quickstart tasks through the real worker path, then
 * recalls a decision and reports memory counts — the SC-023/SC-025 gate.
 */
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOG = join(ROOT, "e2e-live.out.log");
writeFileSync(LOG, "=== Task 15 E2E v3 (harness figma.task, shared bridge) ===\n");

const log = (line) => {
  appendFileSync(LOG, line + "\n");
  process.stdout.write(line + "\n");
};

const TASKS = [
  "Read the current Figma selection and summarize the top-level frame structure.",
  "Pull the file's variables and list the color token names.",
  "Create one simple frame with a title text node (confirm true).",
  "Change the fill of the created frame to a token color, then read back to verify.",
  "Generate React code for the frame you built.",
];

const harness = spawn(process.execPath, [join(ROOT, "packages/harness/dist/index.js")], {
  cwd: ROOT,
  env: { ...process.env, HARNESS_WORKER_CWD: ROOT },
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});

let buf = "";
const pending = new Map();
let msgId = 0;

harness.stdout.setEncoding("utf8");
harness.stdout.on("data", (d) => {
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
harness.stderr.setEncoding("utf8");
harness.stderr.on("data", (d) => log("[harness-stderr] " + d.trim()));
harness.on("error", (e) => log("[spawn-error] " + e.message));
harness.on("exit", (c) => log("[harness-exit] " + c));

function send(method, params) {
  const id = ++msgId;
  const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
  harness.stdin.write(body + "\n");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
function notify(method, params) {
  harness.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(tool, args) {
  return send("tools/call", { name: tool, arguments: args ?? {} });
}
/** Unwrap the MCP tool result envelope -> the harness `ok(...)` payload. */
const unwrap = (r) => {
  const text = r?.content?.[0]?.text;
  if (!text) throw new Error("empty tool result: " + JSON.stringify(r));
  const parsed = JSON.parse(text);
  if (!parsed.ok) throw new Error("harness error: " + JSON.stringify(parsed.error));
  return parsed.data;
};

const die = setTimeout(() => {
  log("[driver] 600s self-timeout reached");
  try { harness.kill(); } catch { /* ignore */ }
  process.exit(1);
}, 600000);

async function waitForTask(taskNo) {
  const deadline = Date.now() + 180000;
  for (;;) {
    const st = unwrap(await call("figma.status", {}));
    const active = st.active ?? {};
    if (!active.running) {
      if (active.error) throw new Error(`task ${taskNo} failed: ${active.error}`);
      if (active.finishedAt) return active;
      // startedAt null -> no run yet; keep polling until something starts.
    }
    if (Date.now() > deadline) throw new Error(`task ${taskNo} timed out`);
    await sleep(2000);
  }
}

try {
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "task15-e2e-v3", version: "3" } });
  notify("notifications/initialized", {});
  await sleep(1500);

  const initial = unwrap(await call("figma.status", {}));
  log("INITIAL status: bridge=" + JSON.stringify(initial.bridge) + " memory=" + JSON.stringify(initial.memory));
  // FR-620: harness-control's own ping seam always reports disconnected — the
  // real plugin connection lives on the shared bridge (GET /health).
  let connected = false;
  try {
    const h = (await (await fetch("http://127.0.0.1:3700/health")).json()) as { connected?: boolean };
    connected = h.connected === true;
  } catch { /* bridge not reachable */ }
  log(`bridge /health connected=${connected}`);
  if (!connected) {
    log("[driver] plugin not connected; open Figma + the FreeMCP plugin, then rerun.");
    process.exit(1);
  }

  for (let i = 0; i < TASKS.length; i++) {
    const brief = TASKS[i];
    log(`\n-- TASK ${i + 1}/5: ${brief}`);
    const started = unwrap(await call("figma.task", { brief, wait: false }));
    log(`started: ${JSON.stringify(started)}`);
    const active = await waitForTask(i + 1);
    const s = active.summary ?? {};
    const taskSummary = s.summary ?? s; // active.summary = { summary: TaskSummary, attempts }
    log(`finished: ok=${JSON.stringify(taskSummary.ok)} summaryLen=${typeof taskSummary.summary === "string" ? taskSummary.summary.length : "?"} attempts=${JSON.stringify(s.attempts)} error=${JSON.stringify(active.error)}`);
    const st = unwrap(await call("figma.status", {}));
    log(`lastTask: ${JSON.stringify(st.lastTask)}`);
  }

  const status = unwrap(await call("figma.status", {}));
  log("\nFINAL status: memory=" + JSON.stringify(status.memory) + " lastTask=" + JSON.stringify(status.lastTask));

  const recall = await call("figma.recall", { question: "what frame structure did we build and why", k: 3 });
  log("RECALL=" + JSON.stringify(recall).slice(0, 1500));
} catch (err) {
  log("[driver-error] " + (err instanceof Error ? err.message : String(err)));
} finally {
  clearTimeout(die);
  try { harness.kill(); } catch { /* ignore */ }
  process.exit(0);
}
