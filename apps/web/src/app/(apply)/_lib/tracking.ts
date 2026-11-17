'use client';

/**
 * The one-time tracking code, held for exactly as long as it can honestly be
 * held.
 *
 * The API returns the code once, in the body of `POST .../submit`, and stores
 * only its SHA-256 — the same shape as the election receipt
 * (`lib/vote-receipt.ts`), and for the same reason: a stored plaintext code
 * would make it a password, and a password is a thing that can be stolen rather
 * than a claim stub.
 *
 * Two readers, because the two pages genuinely want different things:
 *   - `takeTrackingOnce()` — the confirmation page. Reads once and removes it
 *     from `sessionStorage`, keeping it in a module-level map so React's
 *     StrictMode double-mount does not blank the page but a reload does. A
 *     reload therefore shows the honest "already shown" state.
 *   - `readTracking()` — the status page, which is the applicant's home base and
 *     gets refreshed. It never consumes, because a consumed code would make the
 *     page unreachable on the second visit.
 */

export interface TrackingClaim {
  reference: string;
  code: string;
  learnerName?: string;
}

const memory = new Map<string, TrackingClaim>();

const key = (reference: string) => `aass.apply.track.${reference}`;

function fromSession(reference: string): TrackingClaim | null {
  try {
    const raw = window.sessionStorage.getItem(key(reference));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TrackingClaim>;
    if (!parsed?.reference || !parsed.code) return null;
    return { reference: parsed.reference, code: parsed.code, learnerName: parsed.learnerName };
  } catch {
    return null;
  }
}

/** Write it once, at the moment it arrives. */
export function stashTracking(claim: TrackingClaim): void {
  memory.set(claim.reference, claim);
  try {
    window.sessionStorage.setItem(key(claim.reference), JSON.stringify(claim));
  } catch {
    // A private window can refuse storage. The in-memory copy still carries it
    // across the navigation, which is all that is actually required.
  }
}

/** Non-consuming. Memory first, so a page reached by a client-side link works. */
export function readTracking(reference: string): TrackingClaim | null {
  const held = memory.get(reference);
  if (held) return held;
  const stored = fromSession(reference);
  if (stored) memory.set(reference, stored);
  return stored;
}

/** Consuming. The confirmation page uses this, and a reload lands on "already shown". */
export function takeTrackingOnce(reference: string): TrackingClaim | null {
  const held = memory.get(reference);
  if (held) return held;

  const stored = fromSession(reference);
  if (!stored) return null;

  // Consumed: from here on it exists only in memory for this page view.
  try {
    window.sessionStorage.removeItem(key(reference));
  } catch {
    /* ignore */
  }
  memory.set(reference, stored);
  return stored;
}

export function forgetTracking(reference: string): void {
  memory.delete(reference);
  try {
    window.sessionStorage.removeItem(key(reference));
  } catch {
    /* ignore */
  }
}
