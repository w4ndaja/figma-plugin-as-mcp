/**
 * Task 8 (FR-604): audit-first gate.
 *
 * Audit-first is the deterministic rule that the worker reads variables,
 * components, styles and target nodes before it is permitted to write. It is
 * emitted as a compact rule card used to build the worker prompt.
 */

/**
 * Compact instruction text pinning the audit-first rule.
 */
export function auditFirstRule(): string {
  return (
    "AUDIT FIRST: read the target nodes, variables, components and styles " +
    "before any write, and state what you found."
  );
}