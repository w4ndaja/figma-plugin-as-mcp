/**
 * Task 8 (FR-604): consent gate.
 *
 * Every write operation must carry `confirm: true`. The rule card is emitted
 * into the worker prompt; `hasConsent` is the enforcement helper that checks a
 * params object before a write goes through.
 */

/**
 * Compact instruction text pinning the confirm: true consent rule.
 */
export function consentRule(): string {
  return "CONSENT: every write op must carry confirm: true; never write without it.";
}

/**
 * True when `params` explicitly consents to the write via confirm: true.
 */
export function hasConsent(params: { confirm?: boolean } | null | undefined): boolean {
  return params?.confirm === true;
}