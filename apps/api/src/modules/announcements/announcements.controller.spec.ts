import { ConflictException, ForbiddenException } from '@nestjs/common';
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

async function buildController(
  txAnnouncement: Record<string, jest.Mock>,
  plainAnnouncement: Record<string, jest.Mock>,
  writeInTransaction = jest.fn().mockResolvedValue(undefined),
) {
  const transactions: Array<{ $executeRaw: jest.Mock; $queryRaw: jest.Mock; announcement: Record<string, jest.Mock> }> = [];
  const moduleRef = await Test.createTestingModule({
    controllers: [AnnouncementsController],
  })
    .useMocker((token) => {
      if (token === PrismaService) {
        return {
          $transaction: jest.fn(async (cb: (t: any) => unknown) => {
            // withTenant sets the tenant GUC before invoking its callback;
            // network writes intentionally use this transaction without that step.
            const tx: {
              $executeRaw: jest.Mock;
              $queryRaw: jest.Mock;
              announcement: Record<string, jest.Mock>;
            } = {
              $executeRaw: jest.fn().mockImplementation(async () => {
                tx.announcement = txAnnouncement;
                return 1;
              }),
              $queryRaw: jest.fn().mockResolvedValue([]),
              announcement: plainAnnouncement,
            };
            transactions.push(tx);
            return cb(tx);
          }),
          announcement: plainAnnouncement,
        };
      }
      if (token === AuditService) {
        return {
          write: jest.fn(),
          writeInTransaction,
        };
      }
      return jest.fn();
    })
    .compile();
  return {
    controller: moduleRef.get(AnnouncementsController),
    audit: moduleRef.get(AuditService) as unknown as {
      write: jest.Mock;
      writeInTransaction: jest.Mock;
    },
    transactions,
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
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactions[0],
      expect.objectContaining({ action: 'announcement.suspension', campusId: CAMPUS_ID }),
    );
  });

  it('rejects a same-day duplicate for the same campus with 409', async () => {
    const txAnn = {
      findFirst: jest.fn().mockResolvedValue({ id: 'ann-existing' }),
      create: jest.fn(),
    };
    const { controller, transactions } = await buildController(txAnn, {});

    await expect(
      tenantStorage.run({ campusId: CAMPUS_ID }, async () =>
        controller.createSuspension({ date: TODAY, reason: 'Again' }, user()),
      ),
    ).rejects.toThrow(ConflictException);
    expect(transactions[0].$queryRaw).toHaveBeenCalledTimes(1);
    expect(transactions[0].$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      txAnn.findFirst.mock.invocationCallOrder[0],
    );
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

  it('a SUPER_ADMIN posts network-wide under a transaction lock without tenant scope', async () => {
    const created = row({ campusId: null, title: suspensionTitle(TODAY) });
    const plain = {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(created),
    };
    const { controller, audit, transactions } = await buildController({}, plain);

    const result = await controller.createSuspension(
      { date: TODAY, reason: 'Nationwide strike' },
      user({ role: 'SUPER_ADMIN', campusId: null, email: 'super@aass.local' }),
    );

    expect(plain.create).toHaveBeenCalledTimes(1);
    expect(plain.create.mock.calls[0][0].data.campusId).toBeNull();
    expect(plain.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { title: suspensionTitle(TODAY), campusId: null } }),
    );
    expect(transactions[0].$queryRaw).toHaveBeenCalledTimes(1);
    expect(transactions[0].$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      plain.findFirst.mock.invocationCallOrder[0],
    );
    expect(transactions[0].$executeRaw).not.toHaveBeenCalled();
    expect(result.scope).toBe('network');
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactions[0],
      expect.objectContaining({ action: 'announcement.suspension', campusId: null }),
    );
  });

  it('a SUPER_ADMIN may narrow the broadcast to one campus', async () => {
    const created = row({ title: suspensionTitle(TODAY) });
    const txAnn = {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(created),
    };
    const { controller } = await buildController(txAnn, {});

    await controller.createSuspension(
      { date: TODAY, reason: 'Flooding', campusId: CAMPUS_ID },
      user({ role: 'SUPER_ADMIN', campusId: null }),
    );
    expect(txAnn.create).toHaveBeenCalledTimes(1);
    expect(txAnn.create.mock.calls[0][0].data.campusId).toBe(CAMPUS_ID);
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

describe('AnnouncementsController — POST /announcements', () => {
  it('does not report an announcement published when its audit append fails', async () => {
    const auditFailure = new Error('audit append unavailable');
    const writeInTransaction = jest.fn().mockRejectedValue(auditFailure);
    const txAnn = {
      create: jest.fn().mockResolvedValue(row({ id: 'ann-created', title: 'Campus update' })),
    };
    const { controller, audit, transactions } = await buildController(txAnn, {}, writeInTransaction);

    await expect(
      tenantStorage.run({ campusId: CAMPUS_ID }, () =>
        controller.create({ title: 'Campus update', body: 'A notice.' }, user()),
      ),
    ).rejects.toBe(auditFailure);

    expect(txAnn.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactions[0],
      expect.objectContaining({
        action: 'announcement.published',
        entityId: 'ann-created',
        campusId: CAMPUS_ID,
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('commits a campus announcement and its audit entry on the same tenant transaction', async () => {
    const created = row({ id: 'ann-created', title: 'Campus update' });
    const txAnn = { create: jest.fn().mockResolvedValue(created) };
    const { controller, audit, transactions } = await buildController(txAnn, {});

    await tenantStorage.run({ campusId: CAMPUS_ID }, () =>
      controller.create({ title: 'Campus update', body: 'A notice.' }, user()),
    );

    expect(txAnn.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactions[0],
      expect.objectContaining({
        action: 'announcement.published',
        entityId: 'ann-created',
        campusId: CAMPUS_ID,
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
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

describe('AnnouncementsController — DELETE /announcements/:id', () => {
  it('deletes a campus announcement and appends the audit row in the same tenant transaction', async () => {
    const owned = { ...row({ title: 'Campus update' }), authorId: 'user-1' };
    const plain = { findUnique: jest.fn().mockResolvedValue(null) };
    const txAnn = {
      findUnique: jest.fn().mockResolvedValue(owned),
      delete: jest.fn().mockResolvedValue(owned),
    };
    const { controller, audit, transactions } = await buildController(txAnn, plain);

    await tenantStorage.run({ campusId: CAMPUS_ID }, () => controller.remove('ann-1', user()));

    expect(txAnn.delete).toHaveBeenCalledWith({ where: { id: 'ann-1' } });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactions[1],
      expect.objectContaining({
        action: 'announcement.deleted',
        entityId: 'ann-1',
        campusId: CAMPUS_ID,
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('keeps network-wide deletion outside tenant scope but atomic with its audit row', async () => {
    const networkRow = { ...row({ campusId: null, title: 'Network update' }), authorId: 'user-1' };
    const plain = {
      findUnique: jest.fn().mockResolvedValue(networkRow),
      delete: jest.fn().mockResolvedValue(networkRow),
    };
    const { controller, audit, transactions } = await buildController({}, plain);

    await controller.remove('ann-1', user({ role: 'SUPER_ADMIN', campusId: null }));

    expect(plain.delete).toHaveBeenCalledWith({ where: { id: 'ann-1' } });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactions[0],
      expect.objectContaining({
        action: 'announcement.deleted',
        entityId: 'ann-1',
        campusId: null,
      }),
    );
    // No set_config call: a network write uses $transaction directly, not withTenant.
    expect(transactions[0].$executeRaw).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });
});

/** '2026-10-16' → 'Oct 16, 2026' — mirrors suspensionTitle's human format. */
function human(dateISO: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, m, d] = dateISO.split('-').map(Number);
  return `${months[m - 1]} ${d}, ${y}`;
}
