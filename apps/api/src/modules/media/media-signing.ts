import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Short-lived signed media URLs.
 *
 * Why this exists: a plain <img src> cannot send an Authorization header, and
 * the web app keeps its JWT in localStorage, so a Next server route cannot read
 * it either. Rather than expose photos of minors behind a guessable URL, an
 * authenticated call mints a time-boxed signature and the media route validates
 * it. Same shape as a presigned object-storage URL.
 *
 * Honest tradeoff, recorded here because it is a real one: the token travels in
 * the query string, so it can reach an access log or a Referer header. It is
 * therefore given a short TTL and bound to a single asset id and campus, so a
 * leaked token is worth one image for a few minutes — not a session.
 */

export const MEDIA_TOKEN_TTL_SECONDS = 15 * 60;

export interface MediaTokenPayload {
  /** The single asset this token may fetch. */
  assetId: string;
  /** Campus the asset belongs to — becomes the RLS tenant for the read. */
  campusId: string;
  /** Unix seconds. */
  exp: number;
}

function secret(): string {
  const configured = process.env.MEDIA_SIGNING_SECRET ?? process.env.JWT_SECRET;
  if (configured?.trim()) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('MEDIA_SIGNING_SECRET or JWT_SECRET must be configured in production.');
  }
  return 'dev-secret-change-me';
}

function sign(body: string): string {
  return createHmac('sha256', secret()).update(body).digest('base64url');
}

/** Mints a token for one asset. TTL defaults to 15 minutes. */
export function signMediaToken(
  payload: Omit<MediaTokenPayload, 'exp'>,
  ttlSeconds = MEDIA_TOKEN_TTL_SECONDS,
): string {
  const full: MediaTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  return `${body}.${sign(body)}`;
}

/**
 * Validates a token. Returns null for anything that is not a well-formed,
 * unexpired, correctly-signed payload — never throws, so a bad token can only
 * ever produce a 404.
 */
export function verifyMediaToken(token: string | undefined): MediaTokenPayload | null {
  if (!token || typeof token !== 'string') return null;

  const separator = token.lastIndexOf('.');
  if (separator <= 0) return null;

  const body = token.slice(0, separator);
  const provided = token.slice(separator + 1);
  let expected: string;
  try {
    expected = sign(body);
  } catch {
    // Missing production key is a configuration failure, never a reason to
    // fall back to a public development secret or expose a 500 to token probes.
    return null;
  }

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof (payload as MediaTokenPayload).assetId !== 'string' ||
    typeof (payload as MediaTokenPayload).campusId !== 'string' ||
    typeof (payload as MediaTokenPayload).exp !== 'number'
  ) {
    return null;
  }

  const parsed = payload as MediaTokenPayload;
  if (parsed.exp * 1000 <= Date.now()) return null;
  return parsed;
}
