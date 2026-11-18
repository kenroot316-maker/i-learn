import { createHash } from 'node:crypto';
import { authVersionForUser, authVersionMatches } from './auth-version';

const passwordHash = '$2b$10$existing-user-password-hash';
const role = 'SUPER_ADMIN';
const campusId = null;

function legacyFingerprint(): string {
  return createHash('sha256')
    .update(passwordHash)
    .update('\0')
    .update(role)
    .update('\0')
    .update(campusId ?? '')
    .digest('hex');
}

describe('auth session-generation compatibility', () => {
  it('preserves the exact legacy fingerprint for generation-zero users', () => {
    const legacy = legacyFingerprint();

    expect(authVersionForUser(passwordHash, role, campusId)).toBe(legacy);
    expect(authVersionForUser(passwordHash, role, campusId, 0)).toBe(legacy);
    expect(authVersionMatches(passwordHash, role, campusId, legacy, 0)).toBe(true);
  });

  it('changes the fingerprint as soon as an account lifecycle transition advances its generation', () => {
    const legacy = legacyFingerprint();
    const afterDisable = authVersionForUser(passwordHash, role, campusId, 1);
    const afterReEnable = authVersionForUser(passwordHash, role, campusId, 2);

    expect(afterDisable).not.toBe(legacy);
    expect(afterReEnable).not.toBe(legacy);
    expect(afterReEnable).not.toBe(afterDisable);
    expect(authVersionMatches(passwordHash, role, campusId, legacy, 1)).toBe(false);
    expect(authVersionMatches(passwordHash, role, campusId, legacy, 2)).toBe(false);
    expect(authVersionMatches(passwordHash, role, campusId, afterDisable, 1)).toBe(true);
    expect(authVersionMatches(passwordHash, role, campusId, afterReEnable, 2)).toBe(true);
  });

  it('continues to bind the fingerprint to password, role and campus', () => {
    const current = authVersionForUser(passwordHash, role, campusId, 1);

    expect(authVersionMatches('different-password-hash', role, campusId, current, 1)).toBe(false);
    expect(authVersionMatches(passwordHash, 'FACULTY', campusId, current, 1)).toBe(false);
    expect(authVersionMatches(passwordHash, role, 'campus-other', current, 1)).toBe(false);
  });
});
