/**
 * Task 11: `figma.status` — plugin connectivity, last task, memory counts.
 *
 * Three compact answers for the main session:
 *
 * - `bridge`: the Figma plugin's connectivity via the Bridge ping seam
 *   (FR-620). A throwing/unreachable bridge degrades to `connected: false`
 *   with the message, never failing the tool.
 * - `lastTask`: the most recent Task in memory (from `store.context()`).
 * - `memory`: node counts per schema label plus total. The default
 *   `countNodesByLabel` prefers the store's own count method when one exists
 *   (the thin-client HttpMemoryStore asks the bridge — the single HelixDB
 *   owner); for a local HelixMemoryStore it queries the HelixDB client
 *   directly (reaching the private client through a narrowly-scoped runtime
 *   cast). The `countNodes` seam keeps the tool decoupled.
 */
import { z } from "zod";
import { g, readBatch, type Client } from "@helix-db/helix-db";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { NODE_LABELS, type NodeLabel } from "../memory/schema.js";
import type { MemoryHit, MemoryStore } from "../memory/store.js";
import { clip } from "../worker/summarize.js";
import { err, ok, register, type Bridge, type HarnessDeps } from "./helpers.js";
import { getActiveRun } from "./active.js";

export interface MemoryCounts {
  /** Node count per schema label (labels with zero nodes are present as 0). */
  byLabel: Partial<Record<NodeLabel, number>>;
  /** Sum across all labels. */
  total: number;
  /** True when a store without a HelixDB client yielded partial counts only. */
  partial?: boolean;
}

export type CountNodes = (store: MemoryStore) => Promise<MemoryCounts>;

/** Full per-label counts via the HelixDB client (HelixMemoryStore shape). */
export async function countNodesByLabel(store: MemoryStore): Promise<MemoryCounts> {
  // Thin-client store: the bridge (single owner) counts from its own client.
  const httpCounts = (store as unknown as {
    countNodesByLabel?: () => Promise<MemoryCounts>;
  }).countNodesByLabel;
  if (httpCounts) return httpCounts.call(store);
  const client = (store as unknown as { client?: Client }).client;
  if (client) {
    const byLabel: Partial<Record<NodeLabel, number>> = {};
    for (const label of NODE_LABELS) {
      const res = await client.query<{ x: Record<string, unknown>[] }>(
        readBatch()
          .varAs("x", g().nWithLabel(label).valueMap())
          .returning(["x"])
          .toQueryRequest(),
      ).send();
      byLabel[label] = res.x.length;
    }
    const total = NODE_LABELS.reduce((sum, label) => sum + (byLabel[label] ?? 0), 0);
    return { byLabel, total };
  }
  // Non-Helix store: derive what the compact working set exposes (partial).
  const ctx = await store.context();
  const byLabel: Partial<Record<NodeLabel, number>> = {
    Task: ctx.tasks.length,
    Decision: ctx.decisions.length,
  };
  return {
    byLabel,
    total: ctx.tasks.length + ctx.decisions.length,
    partial: true,
  };
}

/** Ping the bridge without letting a probe failure fail the status tool. */
async function safePing(bridge: Bridge): Promise<BridgePingResult> {
  try {
    const p = await bridge.ping();
    return { connected: p.connected, latencyMs: p.latencyMs ?? null, message: p.message ?? null };
  } catch (err) {
    return {
      connected: false,
      latencyMs: null,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

interface BridgePingResult {
  connected: boolean;
  latencyMs: number | null;
  message: string | null;
}

function renderTask(task: MemoryHit): { id: string; brief: string; ok: unknown; summary: string } {
  return {
    id: String(task.id),
    brief: clip(String(task.props.brief ?? ""), 200),
    ok: task.props.ok,
    summary: clip(String(task.props.summary ?? ""), 200),
  };
}

export function registerStatus(server: McpServer, deps: HarnessDeps): void {
  register(
    server,
    "figma.status",
    "Harness status: Figma plugin connectivity (bridge ping seam), the last " +
      "task, and per-label memory node counts.",
    z.object({}),
    async (_params) => {
      const countNodes = deps.countNodes ?? countNodesByLabel;
      const [bridge, memory, ctx] = await Promise.all([
        safePing(deps.bridge),
        countNodes(deps.store),
        deps.store.context(),
      ]);
      const lastTask = ctx.tasks[0] ? renderTask(ctx.tasks[0]) : null;
      // In-process state of the most recent detached (wait:false) run so the
      // main session can poll running -> finished/failed (src/tools/active.ts).
      const active = getActiveRun();
      return ok({ bridge, lastTask, memory, active });
    },
  );
}
