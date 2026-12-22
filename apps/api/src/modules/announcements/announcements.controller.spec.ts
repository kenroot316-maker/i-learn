import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { isoDay, manilaDayOf } from '../academic/academic.util';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { AuditService } from '../audit/audit.service';
import { AnnouncementsController } from './announcements.controller';
import { SUSPENSION_CLOSING_LINE, suspensionTitle } from './suspension.util';

/**
 * Controller-level behaviour of the suspension broadcast. PrismaService is
 * mocked at the boundary withTenant() actually uses ($transaction + the tx
 * client for campus rows, the plain client for network rows), so the RLS
 * scoping decision (withTenant vs plain) is part of what these tests observe.
 */

const CAMPUS_ID = 'campus-main';
const ORG_ID = 'org-main';
const TODAY = isoDay(manilaDayOf(new Date()));

interface Row {
  id: string;
  campusId: string | null;
  title: string;
  body: string;
  audience: string[];
  pinned: boolean;
  publishedAt: Date;
  author: { name: string } | null;
}

function row(overrides: Partial<Row>): Row {
  return {
    id: 'ann-1',
    campusId: CAMPUS_ID,
    title: 'Ordinary notice',
    body: 'Body',
    audience: ['ALL'],
    pinned: false,
    publishedAt: new Date('2026-10-15T02:00:00Z'),
    author: { name: 'Admin Person' },
    ...overrides,
  };
}

/**
 * Re-audit #78 defaults: the Campus lookup echoes the requested id back as a
 * same-org campus and the caller resolves as un-org-bound, so every legacy
 * test keeps its old reach; org-fence tests override campus/user explicitly.
 */
async function buildController(
  txAnnouncement: Record<string, jest.Mock>,
  plainAnnouncement: Record<string, jest.Mock>,
  overrides: { campus?: Record<string, jest.Mock>; user?: Record<string, jest.Mock> } = {},
) {
  const tx = { $executeRaw: jest.fn().mockResolvedValue(1), announcement: txAnnouncement };
  const campus: Record<string, jest.Mock> = {
    findUnique: jest.fn(async (args: { where: { id: string } }) => ({
      id: args.where.id,
      organizationId: ORG_ID,
    })),
    findMany: jest.fn(async () => [{ id: CAMPUS_ID }]),
    ...overrides.campus,
  };
  const user: Record<string, jest.Mock> = {
    findUnique: jest.fn(async () => ({ organizationId: null })),
    ...overrides.user,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [AnnouncementsController],
  })
    .useMocker((token) => {
      if (token === PrismaService) {
        return {
          $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
          announcement: plainAnnouncement,
          campus,
          user,
        };
      }
      if (token === AuditService) {
        return { write: jest.fn().mockResolvedValue(undefined) };
      }
      return jest.fn();
    })
    .compile();
  return {
    controller: moduleRef.get(AnnouncementsController),
    audit: moduleRef.get(AuditService) as unknown as { write: jest.Mock },
    campus,
    user,
  };
}

const user = (overrides: Partial<{ sub: string; email: string; role: string; campusId: string | null; name: string }> = {}) => ({
  user: {
    sub: 'user-1',
    email: 'admin@aass.local',
    role: 'CAMPUS_ADMIN',
    campusId: CAMPUS_ID,
    name: 'Admin Person',
    ...overrides,
  },
});

describe('AnnouncementsController — POST /announcements/suspension', () => {
  it('a campus admin posts a pinned all-audience notice for their own campus, with the standardized title/body', async () => {
    const created = row({
      id: 'ann-susp',
      title: suspensionTitle(TODAY),
      body: `Signal No. 3 over Metro Manila.\n\n${SUSPENSION_CLOSING_LINE}`,
      audience: ['ALL'],
      pinned: true,
    });
    const txAnn = {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(created),
    };
    const { controller, audit } = await buildController(txAnn, {});

    const result = await tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
      controller.createSuspension(
        { date: TODAY, reason: 'Signal No. 3 over Metro Manila.' },
        user(),
      ),
    );

    expect(txAnn.create).toHaveBeenCalledTimes(1);
    const data = txAnn.create.mock.calls[0][0].data;
    expect(data.title).toBe(suspensionTitle(TODAY));
    expect(data.title).toBe(`[SUSPENSION] Classes suspended — ${human(TODAY)} (Manila)`);
    expect(data.campusId).toBe(CAMPUS_ID);
    expect(data.authorId).toBe('user-1');
    expect(data.audience).toEqual(['ALL']);
    expect(data.pinned).toBe(true);
    expect(data.body).toBe(`Signal No. 3 over Metro Manila.\n\n${SUSPENSION_CLOSING_LINE}`);
    // Duplicate check ran inside the tenant scope, on the deterministic title.
    expect(txAnn.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { title: suspensionTitle(TODAY), campusId: CAMPUS_ID } }),
    );
    expect(result.pinned).toBe(true);
    expect(result.suspensionDate).toBe(TODAY);
    expect(result.scope).toBe('campus');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'announcement.suspension', campusId: CAMPUS_ID }),
    );
  });

  it('rejects a same-day duplicate for the same campus with 409', async () => {
    const txAnn = {
      findFirst: jest.fn().mockResolvedValue({ id: 'ann-existing' }),
      create: jest.fn(),
    };
    const { controller } = await buildController(txAnn, {});

    await expect(
      tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
        controller.createSuspension({ date: TODAY, reason: 'Again' }, user()),
      ),
    ).rejects.toThrow(ConflictException);
    expect(txAnn.create).not.toHaveBeenCalled();
  });

  it('the same day on ANOTHER campus is not a duplicate (campus rows live in separate scopes)', async () => {
    // campus-main has a notice; campus-north's own duplicate check runs in
    // campus-north's RLS scope and finds nothing.
    const created = row({ title: suspensionTitle(TODAY) });
    const txAnn = {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(created),
    };
    const { controller } = await buildController(txAnn, {});

    await tenantStorage.run({ campusId: 'campus-north' }, async () =>
      controller.createSuspension({ date: TODAY, reason: 'Flooding' }, user({ campusId: 'campus-north' })),
    );
    expect(txAnn.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { title: suspensionTitle(TODAY), campusId: 'campus-north' } }),
    );
  });

  it('a SUPER_ADMIN without a campus target posts network-wide (campusId null, plain client)', async () => {
    const created = row({ campusId: null, title: suspensionTitle(TODAY) });
    const plain = {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(created),
    };
    const { controller, audit } = await buildController({}, plain);

    const result = await controller.createSuspension(
      { date: TODAY, reason: 'Nationwide strike' },
      user({ role: 'SUPER_ADMIN', campusId: null, email: 'super@aass.local' }),
    );

    expect(plain.create).toHaveBeenCalledTimes(1);
    expect(plain.create.mock.calls[0][0].data.campusId).toBeNull();
    expect(plain.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { title: suspensionTitle(TODAY), campusId: null } }),
    );
    expect(result.scope).toBe('network');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'announcement.suspension', campusId: null }),
    );
  });

  it('a SUPER_ADMIN may narrow the broadcast to one campus', async () => {
    const created = row({ title: suspensionTitle(TODAY) });
    const txAnn = {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(created),
    };
    const { controller, campus } = await buildController(txAnn, {});

    await controller.createSuspension(
      { date: TODAY, reason: 'Flooding', campusId: CAMPUS_ID },
      user({ role: 'SUPER_ADMIN', campusId: null }),
    );
    expect(txAnn.create).toHaveBeenCalledTimes(1);
    expect(txAnn.create.mock.calls[0][0].data.campusId).toBe(CAMPUS_ID);
    // Re-audit #78: the explicit target campus is validated before the write.
    expect(campus.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CAMPUS_ID } }),
    );
  });

  it('cannot narrow the suspension broadcast to a foreign-organization campus (Re-audit #78)', async () => {
    const txAnn = {
      findFirst: jest.fn(),
      create: jest.fn(),
    };
    const { controller } = await buildController(txAnn, {}, {
      user: { findUnique: jest.fn().mockResolvedValue({ organizationId: ORG_ID }) },
      campus: {
        findUnique: jest.fn().mockResolvedValue({ id: 'campus-foreign', organizationId: 'org-other' }),
      },
    });

    await expect(
      controller.createSuspension(
        { date: TODAY, reason: 'Flooding', campusId: 'campus-foreign' },
        user({ role: 'SUPER_ADMIN', campusId: null }),
      ),
    ).rejects.toThrow('Campus belongs to a different organization.');
    expect(txAnn.create).not.toHaveBeenCalled();
    // The fence fires before the duplicate check or any write.
    expect(txAnn.findFirst).not.toHaveBeenCalled();
  });

  it('a campus role with no campus is refused, and an impossible day is a 400', async () => {
    const { controller } = await buildController({}, {});

    await expect(
      controller.createSuspension(
        { date: TODAY, reason: 'x' },
        user({ campusId: null }),
      ),
    ).rejects.toThrow(ForbiddenException);

    await tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
      expect(
        controller.createSuspension({ date: '2026-02-30', reason: 'x' }, user()),
      ).rejects.toThrow(/real calendar day/),
    );
  });
});

describe('AnnouncementsController — POST /announcements (create)', () => {
  it('a SUPER_ADMIN publishing to a nonexistent campus gets a 400 and no announcement write (Re-audit #78)', async () => {
    const txAnn = { create: jest.fn() };
    const plain = { create: jest.fn() };
    const { controller, campus } = await buildController(txAnn, plain, {
      campus: { findUnique: jest.fn().mockResolvedValue(null) },
    });

    await expect(
      controller.create(
        { title: 'Hello', body: 'Body', campusId: 'campus-ghost' },
        user({ role: 'SUPER_ADMIN', campusId: null }),
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.create(
        { title: 'Hello', body: 'Body', campusId: 'campus-ghost' },
        user({ role: 'SUPER_ADMIN', campusId: null }),
      ),
    ).rejects.toThrow('Campus not found.');
    expect(campus.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'campus-ghost' } }),
    );
    expect(txAnn.create).not.toHaveBeenCalled();
    expect(plain.create).not.toHaveBeenCalled();
  });

  it('a SUPER_ADMIN cannot publish into another organization’s campus (Re-audit #78)', async () => {
    const txAnn = { create: jest.fn() };
    const plain = { create: jest.fn() };
    const { controller } = await buildController(txAnn, plain, {
      user: { findUnique: jest.fn().mockResolvedValue({ organizationId: ORG_ID }) },
      campus: {
        findUnique: jest.fn().mockResolvedValue({ id: 'campus-foreign', organizationId: 'org-other' }),
      },
    });

    await expect(
      controller.create(
        { title: 'Hello', body: 'Body', campusId: 'campus-foreign' },
        user({ role: 'SUPER_ADMIN', campusId: null }),
      ),
    ).rejects.toThrow('Campus belongs to a different organization.');
    expect(txAnn.create).not.toHaveBeenCalled();
    expect(plain.create).not.toHaveBeenCalled();
  });

  it('a SUPER_ADMIN publishing to a same-organization campus succeeds (the fence passes it through)', async () => {
    const created = row({ id: 'ann-org' });
    const txAnn = { create: jest.fn().mockResolvedValue(created) };
    const { controller, audit, campus } = await buildController(txAnn, {}, {
      user: { findUnique: jest.fn().mockResolvedValue({ organizationId: ORG_ID }) },
    });

    const result = await controller.create(
      { title: 'Hello', body: 'Body', campusId: CAMPUS_ID },
      user({ role: 'SUPER_ADMIN', campusId: null }),
    );
    expect(campus.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CAMPUS_ID } }),
    );
    expect(txAnn.create).toHaveBeenCalledTimes(1);
    expect(txAnn.create.mock.calls[0][0].data.campusId).toBe(CAMPUS_ID);
    expect(result.scope).toBe('campus');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'announcement.published', campusId: CAMPUS_ID }),
    );
  });

  it('a campus admin posting for their own campus never triggers the campus-target validation', async () => {
    const created = row({ id: 'ann-ca' });
    const txAnn = { create: jest.fn().mockResolvedValue(created) };
    const { controller, campus } = await buildController(txAnn, {});

    await tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
      controller.create({ title: 'Hello', body: 'Body' }, user()),
    );
    // The CAMPUS_ADMIN branch resolves its own campus from tenant context —
    // the Re-audit #78 validation only guards the SUPER_ADMIN target lookup.
    expect(campus.findUnique).not.toHaveBeenCalled();
    expect(txAnn.create).toHaveBeenCalledTimes(1);
  });
});

describe('AnnouncementsController — DELETE /announcements/:id (SUPER_ADMIN probe)', () => {
  it('the probe enumerates only the caller’s own org campuses (Re-audit #78)', async () => {
    const found = { id: 'ann-del', campusId: CAMPUS_ID, authorId: 'user-1', title: 'Notice' };
    const txAnn = {
      findUnique: jest.fn(async (args: { where: { id: string } }) =>
        args.where.id === 'ann-del' ? found : null,
      ),
      delete: jest.fn().mockResolvedValue(found),
    };
    const plain = { findUnique: jest.fn().mockResolvedValue(null) };
    const { controller, audit, campus } = await buildController(txAnn, plain, {
      user: { findUnique: jest.fn().mockResolvedValue({ organizationId: ORG_ID }) },
    });

    const result = await controller.remove('ann-del', user({ role: 'SUPER_ADMIN', campusId: null }));

    expect(result).toEqual({ ok: true });
    const args = campus.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ organizationId: ORG_ID });
    expect(args.select).toEqual({ id: true });
    expect(txAnn.delete).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'announcement.deleted', campusId: CAMPUS_ID }),
    );
  });

  it('an un-org-bound SUPER_ADMIN keeps the unfiltered probe', async () => {
    const found = { id: 'ann-del', campusId: CAMPUS_ID, authorId: 'user-1', title: 'Notice' };
    const txAnn = {
      findUnique: jest.fn(async () => found),
      delete: jest.fn().mockResolvedValue(found),
    };
    const plain = { findUnique: jest.fn().mockResolvedValue(null) };
    const { controller, campus } = await buildController(txAnn, plain, {
      campus: { findMany: jest.fn().mockResolvedValue([{ id: CAMPUS_ID }, { id: 'campus-north' }]) },
    });

    await controller.remove('ann-del', user({ role: 'SUPER_ADMIN', campusId: null }));

    const args = campus.findMany.mock.calls[0][0];
    expect(args.where).toBeUndefined();
  });
});

describe('AnnouncementsController — GET /announcements/suspension/active', () => {
  it('returns the latest active suspension for the tenant (campus scope via withTenant), or null', async () => {
    const stale = row({
      id: 'ann-old',
      title: suspensionTitle('2026-10-10'), // days ago — over
      publishedAt: new Date('2026-10-10T01:00:00Z'),
    });
    const current = row({
      id: 'ann-now',
      title: suspensionTitle(TODAY),
      publishedAt: new Date('2026-10-15T02:00:00Z'),
    });
    const ordinary = row({ id: 'ann-plain', title: 'Fire drill next week' });
    const txAnn = { findMany: jest.fn().mockResolvedValue([ordinary, current, stale]) };
    const { controller } = await buildController(txAnn, {});

    const result = await tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
      controller.activeSuspension(user({ role: 'STUDENT' })),
    );

    expect(txAnn.findMany).toHaveBeenCalledTimes(1); // via withTenant
    expect(result).not.toBeNull();
    expect(result?.id).toBe('ann-now');
    expect(result?.suspensionDate).toBe(TODAY);
  });

  it('returns null when nothing is active (stale or non-suspension rows only)', async () => {
    const stale = row({ id: 'ann-old', title: suspensionTitle('2026-10-10') });
    const txAnn = { findMany: jest.fn().mockResolvedValue([stale]) };
    const { controller } = await buildController(txAnn, {});

    const result = await tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
      controller.activeSuspension(user()),
    );
    expect(result).toBeNull();
  });

  it('network-wide callers (no tenant context) read the plain client — network rows only', async () => {
    const plain = { findMany: jest.fn().mockResolvedValue([]) };
    const { controller } = await buildController({}, plain);

    const result = await controller.activeSuspension(
      user({ role: 'SUPER_ADMIN', campusId: null }),
    );
    expect(plain.findMany).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });
});

describe('AnnouncementsController — GET /announcements?suspension=1', () => {
  it('filters to active suspension notices, newest first, without requiring pinned', async () => {
    const stale = row({ id: 'ann-old', title: suspensionTitle('2026-10-10') });
    const current = row({ id: 'ann-now', title: suspensionTitle(TODAY) });
    const plain = {
      findMany: jest.fn().mockResolvedValue([current, stale, row({ id: 'ann-plain' })]),
    };
    const { controller } = await buildController({}, plain);

    const result = await controller.list({ suspension: '1' }, user({ role: 'STUDENT' }));

    const call = plain.findMany.mock.calls[0][0];
    expect(call.orderBy).toEqual([{ publishedAt: 'desc' }]);
    expect(call.where).toEqual({
      OR: [{ audience: { has: 'ALL' } }, { audience: { has: 'STUDENT' } }],
    });
    expect(result.map((r: { id: string }) => r.id)).toEqual(['ann-now']);
  });

  it('the plain list is untouched (pinned first, no filtering)', async () => {
    const plain = { findMany: jest.fn().mockResolvedValue([row({ id: 'a' }), row({ id: 'b' })]) };
    const { controller } = await buildController({}, plain);

    const result = await controller.list({}, user({ role: 'STUDENT' }));
    expect(plain.findMany.mock.calls[0][0].orderBy).toEqual([
      { pinned: 'desc' },
      { publishedAt: 'desc' },
    ]);
    expect(result.map((r: { id: string }) => r.id)).toEqual(['a', 'b']);
  });
});

/** '2026-10-16' → 'Oct 16, 2026' — mirrors suspensionTitle's human format. */
function human(dateISO: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, m, d] = dateISO.split('-').map(Number);
  return `${months[m - 1]} ${d}, ${y}`;
}
