// Strict Figma-sandbox evaluation test for the built plugin bundle.
// Rejects any dependency on Node-only globals (process, Buffer, require, etc.).
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../dist/main.js", import.meta.url), "utf8");
const statuses = [];

const ctx = {
  console,
  setTimeout: () => 0,
  clearTimeout: () => {},
  fetch: async () => {
    throw new Error("fetch not allowed in sandbox test");
  },
  figma: {
    showUI: () => {},
    ui: { postMessage: (m) => statuses.push(m) },
    getNodeById: () => null,
    viewport: { scrollAndZoomIntoView: () => {} },
    command: "run",
  },
};

vm.createContext(ctx);
vm.runInContext(code, ctx, { filename: "main.js" });
console.log("TOP-LEVEL EVAL OK");
console.log("status messages:", JSON.stringify(statuses));