/**
 * Task 8 (FR-604): auto-undo gate.
 *
 * If a batch fails, the worker must undo the batch's writes before reporting
 * the failure — a failed batch is never left partially applied. `undoOnFailure`
 * decides per entry whether an undo is owed: failed and not yet undone.
 */

/** Minimal shape of a batch execution entry the undo gate inspects. */
export interface BatchEntry {
  /** Whether the write for this entry succeeded. */
  ok: boolean;
  /** Whether the entry's write has already been undone. */
  undone?: boolean;
}

/**
 * Compact instruction text pinning the auto-undo-failed-batch rule.
 */
export function undoRule(): string {
  return (
    "AUTO-UNDO: if a batch fails, undo its writes before reporting the " +
    "failure; never leave a partial batch."
  );
}

/**
 * True when `entry` failed and has not been undone yet, i.e. an undo is owed.
 */
export function undoOnFailure(entry: BatchEntry): boolean {
  return !entry.ok && !entry.undone;
}