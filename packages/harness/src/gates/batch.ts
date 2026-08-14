/**
 * Task 8 (FR-604): batch gate.
 *
 * Every write batch is capped at BATCH_LIMIT operations. The rule card is
 * emitted into the worker prompt; `batchSizeOk` is the enforcement helper the
 * orchestration calls before submitting a batch.
 */

/** Maximum operations allowed in a single write batch (FR-604). */
export const BATCH_LIMIT = 12;

/**
 * Compact instruction text pinning the 12-op batch cap.
 */
export function batchRule(): string {
  return "BATCH ≤ 12: split work into batches of at most 12 operations.";
}

/**
 * True when `ops` forms an acceptable batch (length within BATCH_LIMIT).
 */
export function batchSizeOk<T>(ops: readonly T[]): boolean {
  return ops.length <= BATCH_LIMIT;
}