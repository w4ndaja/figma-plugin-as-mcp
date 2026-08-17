import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));

// Two entries:
//   dist/index.js — the detached bridge singleton (owns the plugin port and
//                   the single HelixDB connection; long-lived, spawned by
//                   ensureBridge from the figma-mcp entry).
//   dist/mcp.js   — figma-mcp, the single MCP entry: registers figma tools,
//                   memory tools, and harness tools as a thin client over the
//                   bridge (see src/mcp.ts).
await build({
  entryPoints: [resolve(root, "src/index.ts"), resolve(root, "src/mcp.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  outdir: resolve(root, "dist"),
  banner: { js: "#!/usr/bin/env node" },
  // Native/GPU-heavy deps must resolve from node_modules at runtime, not be
  // inlined into the bundle: HelixDB embedded (prebuilt uniffi binding) and
  // the HF transformers stack (onnxruntime native) — the latter is only ever
  // pulled by harness embedder code the bridge does not execute, but keeping
  // it external avoids bundling its platform-specific .node files either way.
  external: [
    "@modelcontextprotocol/sdk",
    "zod",
    "@helix-db/helix-db",
    "@helix-db/helix-db-embedded",
    "@huggingface/transformers",
    "onnxruntime-node",
  ],
});
