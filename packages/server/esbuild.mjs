import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));

// Two entries for the bridge split:
//   dist/index.js — the main bridge server (owns the plugin port; long-lived).
//   dist/worker.js — the worker-facing MCP thin client (forwards to the bridge).
await build({
  entryPoints: [resolve(root, "src/index.ts"), resolve(root, "src/worker.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  outdir: resolve(root, "dist"),
  banner: { js: "#!/usr/bin/env node" },
  external: ["@modelcontextprotocol/sdk", "zod"],
});
