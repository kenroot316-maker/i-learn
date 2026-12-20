/**
 * Client-side countdown wording for the OPEN enrollment period.
 *
 * "Closes in N days" is computed from the device clock — fine for copy, and
 * deliberately NOT used to open or close anything: the API still refuses
 * submissions after `closesAt`, so a wrong clock can only make the banner
 * optimistic, never let a family through.
 */

const DAY_MS = 86_400_000;

/** Whole days from the start of today until `iso` (negative once past). */
export function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((then - today.getTime()) / DAY_MS);
}

/**
 * The banner chip's text: "Closes today", "Closes in N days", or null when the
 * date has passed (the caller then just shows the date).
 */
export function closesInLabel(iso: string | null | undefined): string | null {
  const days = daysUntil(iso);
  if (days === null) return null;
  if (days < 0) return null;
  if (days === 0) return 'Closes today';
  return `Closes in ${days} day${days === 1 ? '' : 's'}`;
}
