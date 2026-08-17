/**
 * Public memory surface for the harness package — consumed by the bridge
 * server (`packages/server`, which owns the single HelixDB connection) and
 * by the thin-client memory store (HttpMemoryStore).
 */
export * from "./store.js";
export { openHelixMemory, HelixMemoryStore, defaultDataDir, splitSections } from "./helix.js";
export { HttpBridge, HttpMemoryStore, harnessBridgeEntry } from "./http-client.js";
export { NODE_LABELS, type NodeLabel } from "./schema.js";
export type { Embedder } from "./embed.js";
