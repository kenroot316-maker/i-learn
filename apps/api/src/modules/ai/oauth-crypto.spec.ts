import { createHash } from 'node:crypto';
import {
  createOpaqueSecret,
  digestOpaqueSecret,
  isValidPkceVerifier,
  verifyPkceS256,
} from './oauth-crypto';

describe('i-learn AI OAuth crypto primitives', () => {
  it('creates unique URL-safe opaque secrets with at least 256 bits of entropy', () => {
    const first = createOpaqueSecret();
    const second = createOpaqueSecret();

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it('rejects weak or invalid requested secret lengths', () => {
    expect(() => createOpaqueSecret(16)).toThrow(RangeError);
    expect(() => createOpaqueSecret(31)).toThrow(RangeError);
    expect(() => createOpaqueSecret(129)).toThrow(RangeError);
    expect(() => createOpaqueSecret(32.5)).toThrow(RangeError);
  });

  it('produces a deterministic SHA-256 digest without returning the raw secret', () => {
    const secret = 'high-entropy-example-token';
    const digest = digestOpaqueSecret(secret);

    expect(digest).toBe(createHash('sha256').update(secret, 'utf8').digest('hex'));
    expect(digest).not.toBe(secret);
    expect(digestOpaqueSecret(secret)).toBe(digest);
    expect(() => digestOpaqueSecret('')).toThrow(TypeError);
  });

  it('accepts RFC 7636 verifier syntax and rejects invalid lengths or characters', () => {
    expect(isValidPkceVerifier('a'.repeat(43))).toBe(true);
    expect(isValidPkceVerifier('a'.repeat(128))).toBe(true);
    expect(isValidPkceVerifier('a'.repeat(42))).toBe(false);
    expect(isValidPkceVerifier('a'.repeat(129))).toBe(false);
    expect(isValidPkceVerifier('a'.repeat(42) + ' ')).toBe(false);
  });

  it('validates S256 PKCE and rejects mismatched, malformed, or plain proofs', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');

    expect(verifyPkceS256(verifier, challenge, 'S256')).toBe(true);
    expect(verifyPkceS256(verifier, 'A'.repeat(43), 'S256')).toBe(false);
    expect(verifyPkceS256(verifier, verifier, 'plain')).toBe(false);
    expect(verifyPkceS256('short', challenge, 'S256')).toBe(false);
    expect(verifyPkceS256(verifier, 'not-a-challenge', 'S256')).toBe(false);
  });
});
