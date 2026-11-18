import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Stable, non-reversible fingerprint for the current credential + access
 * scope. It is carried inside the signed JWT, never returned as profile data.
 * A persistent per-user generation also makes disable/re-enable cycles
 * permanently invalidate pre-existing tokens. No session table is required.
 */
export function authVersionForUser(
  passwordHash: string,
  role: string,
  campusId: string | null | undefined,
  sessionGeneration = 0,
): string {
  const hash = createHash('sha256')
    .update(passwordHash)
    .update('\0')
    .update(role)
    .update('\0')
    .update(campusId ?? '');

  // Generation 0 is the rollout compatibility state. Preserve the exact
  // pre-generation fingerprint so deployment does not sign out every active
  // user. The first disable/re-enable transition increments to 1 and adds an
  // epoch suffix, permanently invalidating all generation-0 tokens.
  if (sessionGeneration > 0) {
    hash.update('\0').update(String(sessionGeneration));
  }

  return hash.digest('hex');
}

export function authVersionMatches(
  passwordHash: string,
  role: string,
  campusId: string | null | undefined,
  supplied: unknown,
  sessionGeneration = 0,
): boolean {
  if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/i.test(supplied)) return false;

  const expected = Buffer.from(authVersionForUser(passwordHash, role, campusId, sessionGeneration), 'hex');
  const actual = Buffer.from(supplied, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
