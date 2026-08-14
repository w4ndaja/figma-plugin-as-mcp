import { executeWrite } from "./write";

// FR-208: run many write ops serially in one request; aggregate per-op results and created ids
// so the server's undo stack can reverse the whole batch as one unit.
export async function batchWrite(ops: { tool: string; params: Record<string, unknown> }[]) {
  const results: { tool: string; ok: boolean; data?: unknown; error?: { code: string; message: string } }[] = [];
  const createdIds: string[] = [];
  const cloneIds: string[] = [];
  for (const op of ops) {
    try {
      const data = await executeWrite(op.tool, op.params);
      results.push({ tool: op.tool, ok: true, data });
      if (data.createdIds) createdIds.push(...(data.createdIds as string[]));
      if (data.cloneId) cloneIds.push(data.cloneId as string);
    } catch (err) {
      const e = err as Error & { code?: string };
      results.push({ tool: op.tool, ok: false, error: { code: e.code ?? "OP_ERROR", message: e.message } });
    }
  }
  return {
    ops: results,
    createdIds,
    cloneIds,
    okCount: results.filter((r) => r.ok).length,
    failCount: results.length - results.filter((r) => r.ok).length,
  };
}