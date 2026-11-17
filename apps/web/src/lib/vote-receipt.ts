'use client';

/**
 * The one-time ballot receipt.
 *
 * The API returns the receipt code exactly once, in the response body of
 * `POST /elections/:id/vote`, and stores only its SHA-256. There is no endpoint
 * that can show it again — that is the whole point, and it is what makes the
 * ballot unlinkable to a voter afterwards.
 *
 * So this module holds it for exactly one page view:
 *  - written to `sessionStorage` for the instant between the cast and the
 *    receipt page, so a same-tab navigation does not lose it;
 *  - `takeReceipt()` removes it from storage on first read and keeps it in a
 *    module-level map instead, which survives React's StrictMode double-mount
 *    (an effect re-run must not blank the page) but not a reload.
 *
 * A reload therefore shows the "already shown" state, which is correct.
 */

export interface CastReceipt {
  electionId: string;
  electionTitle: string;
  receipt: string;
  seq: number;
  castDay: string;
}

const memory = new Map<string, CastReceipt>();

const key = (electionId: string) => `aass.receipt.${electionId}`;

export function stashReceipt(value: CastReceipt): void {
  memory.set(value.electionId, value);
  try {
    sessionStorage.setItem(key(value.electionId), JSON.stringify(value));
  } catch {
    // Private windows can refuse storage. The in-memory copy still carries the
    // receipt across the navigation, which is all that is actually required.
  }
}

export function takeReceipt(electionId: string): CastReceipt | null {
  const held = memory.get(electionId);
  if (held) return held;

  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(key(electionId));
  } catch {
    return null;
  }
  if (!raw) return null;

  // Consumed: from here on it exists only in memory for this page view.
  try {
    sessionStorage.removeItem(key(electionId));
  } catch {
    /* ignore */
  }

  try {
    const parsed = JSON.parse(raw) as CastReceipt;
    memory.set(electionId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

/** Clipboard with a fallback: some browsers and app views refuse the async API. */
export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Fall through to the selection-based path below.
  }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
