import { Prisma } from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { assertFlagsCopySource, flagsCopyPayload } from './tenancy.rules';

/**
 * The tenancy rules the network console leans on, as pure functions:
 * the N5 flags-copy contract (same-org source, VERBATIM replace).
 *
 * Ported from legacy's tenancy.rules.spec.ts with item #10; the N1 archive
 * guard describe blocks are deliberately absent — this repo's Campus carries no
 * status column, so assertCampusStatusChange has no schema basis here (the
 * same named adaptation item #9 recorded for the transfer surface).
 */

describe('assertFlagsCopySource — the same-org contract', () => {
  const target = { id: 'target', organizationId: 'org-1' };

  it('404s a missing source campus', () => {
    expect(() => assertFlagsCopySource(null, target)).toThrow(NotFoundException);
    expect(() => assertFlagsCopySource(null, target)).toThrow('Source campus not found');
  });

  it('400s a cross-organization source (flags must not leak between orgs)', () => {
    expect(() =>
      assertFlagsCopySource({ id: 'src', organizationId: 'org-2' }, target),
    ).toThrow(BadRequestException);
    expect(() =>
      assertFlagsCopySource({ id: 'src', organizationId: 'org-2' }, target),
    ).toThrow('Source campus belongs to a different organization.');
  });

  it('allows a same-organization source', () => {
    expect(() => assertFlagsCopySource({ id: 'src', organizationId: 'org-1' }, target)).not.toThrow();
  });
});

describe('flagsCopyPayload — verbatim replace, never merge', () => {
  it('passes the source JSON through unchanged (target flags are REPLACED)', () => {
    const source = { elections: { enabled: true, tier: 'ADVANCED' }, tasks: { enabled: true } };
    const payload = flagsCopyPayload(source as Prisma.JsonValue);
    expect(payload).toEqual(source);
    // A merge with the target's older flags would resurrect flags the source
    // turned off — the payload must be exactly the source object.
    expect(payload).not.toHaveProperty('attendance');
  });

  it('copies arrays and scalars too — the column is raw Json, not just objects', () => {
    expect(flagsCopyPayload(['a', 'b'] as unknown as Prisma.JsonValue)).toEqual(['a', 'b']);
    expect(flagsCopyPayload('flat' as unknown as Prisma.JsonValue)).toBe('flat');
  });

  it('copies a null source as DbNull (target becomes unconfigured — fails closed)', () => {
    expect(flagsCopyPayload(null)).toBe(Prisma.DbNull);
    expect(flagsCopyPayload(undefined)).toBe(Prisma.DbNull);
  });
});
