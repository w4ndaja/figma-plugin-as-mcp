import { randomUUID } from "node:crypto";
import { isWriteTool } from "@figma-free-mcp/contracts";
import type { BridgeDispatch } from "./host";
import { CommandStack, type UndoEntry } from "../state/stack";
import { OpLog } from "../state/log";

export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; suggestion?: string } };

export class Router {
  private writeQueue: Promise<unknown> = Promise.resolve();
  readonly log = new OpLog();

  constructor(
    private host: BridgeDispatch,
    private stack: CommandStack,
  ) {}

  async call(
    tool: string,
    params: Record<string, unknown>,
    confirm: boolean,
    track = true,
  ): Promise<ToolResult> {
    this.log.record(tool);
    const isWrite = isWriteTool(tool) || tool === "batch_run";
    const run = async (): Promise<ToolResult> => {
      try {
        const data = await this.host.dispatch(randomUUID(), tool, params, confirm);
        if (track && isWrite) {
          this.stack.push({
            id: randomUUID(),
            tool,
            params,
            result: (data ?? {}) as UndoEntry["result"],
          });
        }
        return { ok: true, data };
      } catch (err) {
        const e = err as Error & { code?: string; suggestion?: string };
        return {
          ok: false,
          error: { code: e.code ?? "BRIDGE_ERROR", message: e.message, suggestion: e.suggestion },
        };
      }
    };
    // FR-403/SC-009: serialize write ops so a batch never interleaves with another write.
    if (isWrite) {
      const next = this.writeQueue.then(run, run);
      this.writeQueue = next.catch(() => {});
      return next;
    }
    return run();
  }

  async undo(count: number): Promise<{ undone: number; warnings: string[] }> {
    const warnings: string[] = [];
    let undone = 0;
    for (let i = 0; i < count; i++) {
      const entry = this.stack.pop();
      if (!entry) break;
      const reversed = await this.reverse(entry);
      if (!reversed.ok) {
        warnings.push(`"${entry.tool}": ${reversed.error.message}`);
      }
      undone++;
    }
    return { undone, warnings };
  }

  private async reverse(entry: UndoEntry): Promise<ToolResult> {
    const ids = [
      ...(entry.result?.createdIds ?? []),
      ...(entry.result?.cloneIds ?? []),
      ...(entry.result?.cloneId ? [entry.result.cloneId] : []),
    ];
    if (ids.length) {
      const deleted: string[] = [];
      for (const id of ids) {
        const r = await this.call("delete_node", { nodeId: id, confirm: true }, true, false);
        if (r.ok) deleted.push(id);
        else return r;
      }
      return { ok: true, data: { reversed: "delete", ids: deleted } };
    }
    if (entry.result?.prior && ["apply_fill", "set_auto_layout", "set_variable", "apply_style", "set_constraints", "set_effect"].includes(entry.tool)) {
      return this.call(
        entry.tool,
        { ...(entry.result.prior as Record<string, unknown>), confirm: true },
        true,
        false,
      );
    }
    if (entry.tool === "delete_node") {
      return {
        ok: false,
        error: {
          code: "UNDO_UNSUPPORTED",
          message: "Cannot undo node deletion",
          suggestion: "Deletion is not restorable; re-create the node manually.",
        },
      };
    }
    return { ok: false, error: { code: "UNDO_UNSUPPORTED", message: `No undo strategy for "${entry.tool}"` } };
  }
}
