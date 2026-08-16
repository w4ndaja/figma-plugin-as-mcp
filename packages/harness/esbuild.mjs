import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));

// The harness bundles pure TS but leaves native/GPU-heavy deps external:
// HelixDB embedded ships a prebuilt native binding (uniffi), and transformers
// loads ONNX artifacts from disk — both must resolve from node_modules at
// runtime, not be inlined into the bundle.
const shared = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  banner: { js: "#!/usr/bin/env node" },
  external: [
    "@modelcontextprotocol/sdk",
    "zod",
    "@helix-db/helix-db",
    "@helix-db/helix-db-embedded",
    "@huggingface/transformers",
  ],
};

// Two stdio MCP servers from one package:
//   dist/index.js   — harness-control (figma.task / figma.recall / figma.status)
//   dist/memory.js  — figma-memory worker tools (memory.context / record / recall)
await build({
  ...shared,
  entryPoints: { index: resolve(root, "src/index.ts") },
  outdir: resolve(root, "dist"),
});

await build({
  ...shared,
  entryPoints: { memory: resolve(root, "src/memory-entry.ts") },
  outdir: resolve(root, "dist"),
});