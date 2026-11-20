import { randomInt } from 'node:crypto';

/**
 * Admin-issued passwords, as pure functions.
 *
 * The admissions module mints machine-held secrets with `randomBytes(32)`
 * base64url (`mintSecret()` in admissions.public.service.ts). A password has a
 * different job: a human must type it into the sign-in form, often reading it
 * over a phone call, so the same shape would be hostile — 43 characters of
 * `-` and `_` is where transcription errors live. The randomness still comes
 * from node:crypto (`randomInt`, which is unbiased over the range, unlike a
 * `% alphabet.length` fold), but it indexes a 64-symbol alphabet that keeps
 * every class reachable while dropping the characters people misread:
 * I/O (upper), l/o (lower) and 0/1 (digits). The symbols are ones that
 * survive HTML inputs, URLs and CSV exports unescaped.
 *
 * Everything here is deliberately free of Prisma and DI so the parts that are
 * easy to get subtly wrong — the alphabet, the length, the class mix, what
 * counts as a usable admin-chosen password — can be unit-tested without a
 * database, like attendance-scan.util.ts.
 */

/** Length of a generated password: 12 characters over 64 symbols ≈ 72 bits. */
export const GENERATED_PASSWORD_LENGTH = 12;

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I, O
const LOWER = 'abcdefghijkmnpqrstuvwxyz'; // no l, o
const DIGITS = '23456789'; // no 0, 1
const SYMBOLS = '!@#$%^&*';

/** Every character a generated password may contain (24 + 24 + 8 + 8 = 64). */
export const PASSWORD_ALPHABET = UPPER + LOWER + DIGITS + SYMBOLS;

function pick(alphabet: string): string {
  return alphabet.charAt(randomInt(alphabet.length));
}

/**
 * A 12-character password with at least one character from each class, the
 * rest uniform over the full alphabet. The guaranteed four are shuffled in
 * (Fisher–Yates, crypto-random) so their positions are not predictable —
 * without the shuffle every password would open with an uppercase letter and
 * carry its symbol at a fixed index.
 */
export function generatePassword(): string {
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < GENERATED_PASSWORD_LENGTH) {
    chars.push(pick(PASSWORD_ALPHABET));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/**
 * The seeded demo default, which an explicitly chosen password must never be:
 * allowing it would make `PATCH /users/:id/password` a no-op on any account
 * that still carries the seed credential.
 */
export const KNOWN_DEFAULT_PASSWORD = 'ChangeMe_123';

/**
 * Light strength check for an admin-chosen password. Returns the reason it is
 * unusable, or null when it may be hashed. (Length is enforced in the DTO
 * too; this is the same rule kept next to the default-password refusal so the
 * two read as one policy.)
 */
export function explicitPasswordError(value: string): string | null {
  if (value.length < 10) {
    return 'Password must be at least 10 characters.';
  }
  // bcrypt only incorporates the first 72 UTF-8 bytes. Reject longer values
  // rather than silently treating distinct passwords as the same credential.
  if (Buffer.byteLength(value, 'utf8') > 72) {
    return 'Password must not exceed 72 UTF-8 bytes.';
  }
  if (value === KNOWN_DEFAULT_PASSWORD) {
    return 'That password is the well-known default — pick a different one.';
  }
  return null;
}
