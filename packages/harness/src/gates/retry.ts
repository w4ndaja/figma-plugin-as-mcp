/**
 * Task 8 (FR-604): retry gate.
 *
 * A retryable failure may be retried at most MAX_RETRIES times, then the
 * worker reports the reason instead of the raw stack. `retryAllowed` is the
 * enforcement helper used by the orchestration loop (Task 10): it counts
 * retries already performed, so retries #1 and #2 are permitted and the loop
 * stops before a third.
 */

/** Maximum retries on a retryable failure (FR-604). */
export const MAX_RETRIES = 2;

/**
 * Compact instruction text pinning the max-2-retries policy.
 */
export function retryRule(): string {
  return (
    "RETRY ≤ 2: on a retryable failure, retry at most 2 times, then report " +
    "the reason instead of the stack."
  );
}

/**
 * True when another retry is permitted after `attempts` retries already
 * performed. Rejects negative counts.
 */
export function retryAllowed(attempts: number): boolean {
  return attempts >= 0 && attempts < MAX_RETRIES;
}