/**
 * Scratch verification: SC-023 recall over the REAL re-seeded store with the
 * LocalEmbedder pin (.harness/llm.json -> "local"). Spawns harness-control
 * from the repo root, runs figma.status + figma.recall, prints hits.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const harness = spawn("cmd", ["/c", "npx tsx packages/harness/src/index.ts"], {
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
harness.stderr.on("data", (d) => process.stderr.write("[harness-stderr] " + d.trim() + "\n"));

function send(method, params) {
  const id = ++msgId;
  harness.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const unwrap = (r) => {
  const text = r?.content?.[0]?.text;
  if (!text) throw new Error("empty tool result: " + JSON.stringify(r));
  const parsed = JSON.parse(text);
  if (!parsed.ok) throw new Error("harness error: " + JSON.stringify(parsed.error));
  return parsed.data;
};

async function main() {
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "recall-smoke", version: "1" } });
  await sleep(1500);

  const st = unwrap(await send("tools/call", { name: "figma.status", arguments: {} }));
  console.log("status memory:", JSON.stringify(st.memory));

  const queries = [
    "apply design tokens to a button component",
    "which colors and radii come from the token library",
    "create a top bar with a primary button",
  ];
  for (const q of queries) {
    const data = unwrap(await send("tools/call", { name: "figma.recall", arguments: { question: q } }));
    console.log(`\nQ: ${q}`);
    const hits = data.hits ?? data;
    for (const h of hits) {
      const score = h.score === undefined ? "?" : Number(h.score).toFixed(3);
      const section = h.provenance?.section ?? "?";
      console.log(`  [${score}] ${h.label ?? "?"} :: ${section} :: ${String(h.text ?? "?").slice(0, 60)}`);
    }
  }
  harness.kill();
}

main().catch((e) => {
  console.error("smoke failed:", e.message);
  harness.kill();
  process.exit(1);
});

setTimeout(() => harness.kill(), 120000);