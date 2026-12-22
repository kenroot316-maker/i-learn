import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * OAuth security primitives for the i-learn AI authorization-code flow.
 *
 * These helpers do not issue, persist, or authorize tokens by themselves.
 * Callers must persist only token digests, bind codes to a user/client/redirect
 * URI, enforce one-time use and expiry transactionally, and re-resolve the
 * current i-learn account before accepting an access token.
 */

/** Create a high-entropy URL-safe opaque secret (32 bytes = 256 bits by default). */
export function createOpaqueSecret(byteLength = 32): string {
  if (!Number.isInteger(byteLength) || byteLength < 32 || byteLength > 128) {
    throw new RangeError('Opaque secrets must contain between 32 and 128 random bytes.');
  }
  return randomBytes(byteLength).toString('base64url');
}

/** SHA-256 digest suitable for storing high-entropy opaque token/code hashes. */
export function digestOpaqueSecret(secret: string): string {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new TypeError('A non-empty secret is required.');
  }
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

function constantTimeTextEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** RFC 7636 verifier syntax: 43–128 unreserved characters. */
export function isValidPkceVerifier(verifier: string): boolean {
  return typeof verifier === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(verifier);
}

/**
 * Validate an OAuth PKCE S256 proof. The plain method is intentionally
 * unsupported; invalid syntax, unknown methods, and malformed challenges fail closed.
 */
export function verifyPkceS256(
  verifier: string,
  challenge: string,
  method: string,
): boolean {
  if (method !== 'S256' || !isValidPkceVerifier(verifier)) return false;
  if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return false;

  const expected = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return constantTimeTextEqual(expected, challenge);
}
