import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Stable, non-reversible fingerprint for the current credential + access
 * scope. It is carried inside the signed JWT, never returned as profile data.
 * No new database/session table is required: changing the bcrypt hash, role or
 * campus changes this fingerprint and invalidates previously issued tokens.
 */
export function authVersionForUser(
  passwordHash: string,
  role: string,
  campusId: string | null | undefined,
  sessionGeneration = 0,
): string {
  return createHash('sha256')
    .update(passwordHash)
    .update('\0')
    .update(role)
    .update('\0')
    .update(campusId ?? '')
    .update('\0')
    .update(String(sessionGeneration))
    .digest('hex');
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
