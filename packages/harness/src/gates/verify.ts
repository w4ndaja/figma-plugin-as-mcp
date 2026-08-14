/**
 * Task 8 (FR-604): read-back verification gate.
 *
 * After a write batch the worker must re-read the affected nodes and confirm
 * the change before continuing or reporting success. This module only carries
 * the rule card; success/failure classification lives with the batch
 * orchestration (Task 10), which pairs it with the retry and undo gates.
 */

/**
 * Compact instruction text pinning the read-back verification rule.
 */
export function readBackRule(): string {
  return (
    "READ-BACK: after each batch, re-read the affected nodes and confirm the " +
    "change before continuing or reporting success."
  );
}