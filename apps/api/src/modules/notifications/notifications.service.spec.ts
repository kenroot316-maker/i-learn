import { NotificationsService } from './notifications.service';

/**
 * Unit tests for the inbox mechanics — mirrors the excuses.service.spec.ts
 * mocking style: a prisma double where withTenant() runs its fn against the
 * same mock tx, and the service is constructed by hand. No database.
 */

const CAMPUS = 'campus-1';
const ME = 'user-me';

const caller = { sub: 'registrar-user-1', email: 'registrar@aass.local', role: 'REGISTRAR', name: 'Rina Reyes' };

/** A prisma double where withTenant() runs its fn against the same mock tx. */
let lastTenantTx: Record<string, unknown> | null = null;

function mockPrisma(tx: Record<string, unknown>) {
  return {
    $transaction: (fn: (mock: unknown) => unknown) => {
      const client = { $executeRaw: async () => 0, ...tx };
      lastTenantTx = client;
      return Promise.resolve(fn(client));
    },
  };
}

const auditWrite = jest.fn().mockResolvedValue(undefined);
const auditWriteInTransaction = jest.fn().mockResolvedValue(undefined);

beforeEach(() => {
  auditWrite.mockReset().mockResolvedValue(undefined);
  auditWriteInTransaction.mockReset().mockResolvedValue(undefined);
  lastTenantTx = null;
});

function service(tx: Record<string, unknown>) {
  return new NotificationsService(
    mockPrisma(tx) as never,
    { write: auditWrite, writeInTransaction: auditWriteInTransaction } as never,
  );
}

/* ---------------------------------- emit ----------------------------------- */

describe('NotificationsService.emit — the fan-out', () => {
  it('writes one row per recipient (N rows for N users)', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 3 });
    const findMany = jest.fn().mockResolvedValue([{ id: 'u-1' }, { id: 'u-2' }, { id: 'u-3' }]);
    const tx = { user: { findMany }, notification: { createMany } };

    const written = await service(tx).emit(CAMPUS, ['u-1', 'u-2', 'u-3'], {
      type: 'GRADE_FINALIZED',
      title: 'Grades are in',
      link: '/student/grades',
    });

    expect(written).toBe(3);
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ['u-1', 'u-2', 'u-3'] }, campusId: CAMPUS, active: true },
      select: { id: true },
    });
    const { data } = createMany.mock.calls[0][0];
    expect(data).toHaveLength(3);
    expect(data.map((row: { userId: string }) => row.userId)).toEqual(['u-1', 'u-2', 'u-3']);
    for (const row of data) {
      expect(row).toEqual({
        campusId: CAMPUS,
        userId: row.userId,
        type: 'GRADE_FINALIZED',
        title: 'Grades are in',
        body: null,
        link: '/student/grades',
      });
    }
  });

  it('tolerates an empty recipient list as a no-op', async () => {
    const createMany = jest.fn();
    const findMany = jest.fn();
    const tx = { user: { findMany }, notification: { createMany } };

    const written = await service(tx).emit(CAMPUS, [], {
      type: 'GRADE_FINALIZED',
      title: 'Grades are in',
    });

    expect(written).toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('excludes inactive and off-campus recipient ids before inserting inbox rows', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'active-campus-user' }]);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { user: { findMany }, notification: { createMany } };

    const written = await service(tx).emit(
      CAMPUS,
      ['active-campus-user', 'inactive-user', 'other-campus-user'],
      { type: 'ANNOUNCEMENT', title: 'Campus update' },
    );

    expect(written).toBe(1);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['active-campus-user', 'inactive-user', 'other-campus-user'] },
        campusId: CAMPUS,
        active: true,
      },
      select: { id: true },
    });
    expect(createMany.mock.calls[0][0].data.map((row: { userId: string }) => row.userId))
      .toEqual(['active-campus-user']);
  });

  it('deduplicates repeated user ids instead of double-notifying', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const findMany = jest.fn().mockResolvedValue([{ id: 'u-1' }]);
    const tx = { user: { findMany }, notification: { createMany } };

    const written = await service(tx).emit(CAMPUS, ['u-1', 'u-1', 'u-1'], {
      type: 'ANNOUNCEMENT',
      title: 'Fire drill',
    });

    expect(written).toBe(1);
    expect(createMany.mock.calls[0][0].data).toHaveLength(1);
  });
});

/* ------------------------------ unreadCount -------------------------------- */

describe('NotificationsService.unreadCount — the badge math', () => {
  it('counts only the caller’s rows with no readAt', async () => {
    const count = jest.fn().mockResolvedValue(7);
    const tx = { notification: { count } };

    const unread = await service(tx).unreadCount(CAMPUS, ME);

    expect(unread).toBe(7);
    expect(count).toHaveBeenCalledWith({
      where: { campusId: CAMPUS, userId: ME, readAt: null },
    });
  });
});

/* ------------------------------- listMine ---------------------------------- */

describe('NotificationsService.listMine — page shape and ordering', () => {
  it('asks prisma for the caller’s rows newest-first and reports unread separately', async () => {
    const rows = [
      { id: 'n-2', campusId: CAMPUS, userId: ME, type: 'ANNOUNCEMENT', title: 'New', body: null, link: null, readAt: null, createdAt: new Date('2026-10-16T02:00:00.000Z') },
      { id: 'n-1', campusId: CAMPUS, userId: ME, type: 'EXCUSE_DECISION', title: 'Old', body: 'ok', link: '/parent/payments', readAt: new Date('2026-10-15T09:00:00.000Z'), createdAt: new Date('2026-10-15T08:00:00.000Z') },
    ];
    // Two counts run in parallel: the filtered total and the unread total.
    const count = jest
      .fn()
      .mockImplementation(({ where }) =>
        Promise.resolve(where.readAt === null ? 1 : 12),
      );
    const findMany = jest.fn().mockResolvedValue(rows);
    const tx = { notification: { count, findMany } };

    const payload = await service(tx).listMine(CAMPUS, ME, { limit: 8, offset: 0 });

    expect(findMany).toHaveBeenCalledWith({
      where: { campusId: CAMPUS, userId: ME },
      orderBy: { createdAt: 'desc' },
      take: 8,
      skip: 0,
    });
    expect(payload.total).toBe(12);
    expect(payload.unreadCount).toBe(1);
    expect(payload.items.map((n) => n.id)).toEqual(['n-2', 'n-1']); // newest first, as prisma was asked
    expect(payload.items[0].readAt).toBeNull();
    expect(payload.items[1].readAt).toBe('2026-10-15T09:00:00.000Z'); // wire dates are ISO strings
  });

  it('honours unreadOnly and clamps an oversized limit to the ceiling', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const tx = { notification: { count, findMany } };

    await service(tx).listMine(CAMPUS, ME, { limit: 1000, unreadOnly: true });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { campusId: CAMPUS, userId: ME, readAt: null },
        take: 50, // MAX_LIMIT, not 1000
      }),
    );
  });
});

/* ------------------------------- markRead ---------------------------------- */

describe('NotificationsService.markRead — only your own row moves', () => {
  it('pins the where clause to the caller’s userId', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { notification: { updateMany } };

    const result = await service(tx).markRead(CAMPUS, ME, 'n-1');

    expect(result).toEqual({ marked: 1 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'n-1', campusId: CAMPUS, userId: ME, readAt: null },
      data: { readAt: expect.any(Date) },
    });
  });

  it('a foreign or unknown id is a quiet no-op, not an error', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const tx = { notification: { updateMany } };

    const result = await service(tx).markRead(CAMPUS, ME, 'someone-elses-row');

    expect(result).toEqual({ marked: 0 });
  });
});

/* ------------------------------ markAllRead -------------------------------- */

describe('NotificationsService.markAllRead — the sweep', () => {
  it('marks every unread row of the caller and reports the count', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 5 });
    const tx = { notification: { updateMany } };

    const result = await service(tx).markAllRead(CAMPUS, ME);

    expect(result).toEqual({ marked: 5 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { campusId: CAMPUS, userId: ME, readAt: null },
      data: { readAt: expect.any(Date) },
    });
  });
});

/* --------------------------- audience fan-out ----------------------------- */

describe('NotificationsService.announceToAudience — tenant-safe recipients', () => {
  it('discovers active audience members inside the campus RLS transaction before emitting', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'faculty-1' }, { id: 'faculty-2' }]);
    const createMany = jest.fn().mockResolvedValue({ count: 2 });
    const tx = { user: { findMany }, notification: { createMany } };

    const result = await service(tx).announceToAudience(
      CAMPUS,
      ['FACULTY'],
      { type: 'ANNOUNCEMENT', title: 'Campus bulletin' },
    );

    expect(result).toBe(2);
    expect(findMany).toHaveBeenCalledWith({
      where: { campusId: CAMPUS, active: true, role: { in: ['FACULTY'] } },
      select: { id: true },
    });
    expect(createMany).toHaveBeenCalledTimes(1);
    const { data } = createMany.mock.calls[0][0];
    expect(data.map((row: { userId: string }) => row.userId)).toEqual(['faculty-1', 'faculty-2']);
    expect(data.every((row: { campusId: string; type: string }) =>
      row.campusId === CAMPUS && row.type === 'ANNOUNCEMENT')).toBe(true);
  });
});

/* -------------------------------- announce --------------------------------- */

describe('NotificationsService.announce — the campus broadcast', () => {
  it('fans the announcement out to every user linked to the campus', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'u-1' }, { id: 'u-2' }, { id: 'u-3' }]);
    const createMany = jest.fn().mockResolvedValue({ count: 3 });
    const tx = { user: { findMany }, notification: { createMany } };

    const result = await service(tx).announce(
      CAMPUS,
      { title: 'Enrollment for SY 2027 opens Monday', link: '/registrar/enrollment' },
      caller as never,
    );

    expect(result).toEqual({ delivered: 3 });
    // Organization-level accounts (no campusId) can never match this query.
    expect(findMany).toHaveBeenCalledWith({
      where: { campusId: CAMPUS, active: true },
      select: { id: true },
    });
    const { data } = createMany.mock.calls[0][0];
    expect(data).toHaveLength(3);
    for (const row of data) {
      expect(row.type).toBe('ANNOUNCEMENT');
      expect(row.title).toBe('Enrollment for SY 2027 opens Monday');
      expect(row.campusId).toBe(CAMPUS);
    }
    expect(auditWriteInTransaction).toHaveBeenCalledWith(
      lastTenantTx,
      expect.objectContaining({ action: 'notification.announced', entity: 'Notification' }),
    );
    expect(auditWrite).not.toHaveBeenCalled();
  });

  it('does not report a notification broadcast when its in-transaction audit append fails', async () => {
    const auditFailure = new Error('audit append unavailable');
    auditWriteInTransaction.mockRejectedValueOnce(auditFailure);
    const findMany = jest.fn().mockResolvedValue([{ id: 'u-1' }]);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { user: { findMany }, notification: { createMany } };

    await expect(
      service(tx).announce(CAMPUS, { title: 'Campus update' }, caller as never),
    ).rejects.toBe(auditFailure);

    expect(createMany).toHaveBeenCalledTimes(1);
    expect(auditWriteInTransaction).toHaveBeenCalledWith(
      lastTenantTx,
      expect.objectContaining({ action: 'notification.announced', meta: expect.objectContaining({ delivered: 1 }) }),
    );
    expect(auditWrite).not.toHaveBeenCalled();
  });

  it('a campus with no users delivers nothing and still audits', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const createMany = jest.fn();
    const tx = { user: { findMany }, notification: { createMany } };

    const result = await service(tx).announce(CAMPUS, { title: 'Hello' }, caller as never);

    expect(result).toEqual({ delivered: 0 });
    expect(createMany).not.toHaveBeenCalled();
    expect(auditWriteInTransaction).toHaveBeenCalledWith(
      lastTenantTx,
      expect.objectContaining({ action: 'notification.announced', meta: expect.objectContaining({ delivered: 0 }) }),
    );
    expect(auditWrite).not.toHaveBeenCalled();
  });
});


describe('NotificationsService.familyUserIds — relationship isolation', () => {
  it('campus-scopes student and guardian recipients and locks links during lookup', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([{ userId: 'student-user' }])
      .mockResolvedValueOnce([
        { userId: 'parent-user-1' },
        { userId: 'parent-user-2' },
      ]);
    const tx = { $queryRaw: queryRaw };

    const recipients = await service(tx).familyUserIds(CAMPUS, 'student-1');

    expect(queryRaw).toHaveBeenCalledTimes(2);
    const studentSql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(studentSql).toContain('FROM "Student" s');
    expect(studentSql).toContain('s."campusId"');
    expect(studentSql).toContain('FOR SHARE OF s');
    const guardianSql = (queryRaw.mock.calls[1][0] as TemplateStringsArray).join('?');
    expect(guardianSql).toContain('INNER JOIN "Guardian"');
    expect(guardianSql).toContain('INNER JOIN "Student"');
    expect(guardianSql).toContain('g."campusId"');
    expect(guardianSql).toContain('s."campusId"');
    expect(guardianSql).toContain('FOR SHARE OF gs');
    expect(recipients).toEqual(['student-user', 'parent-user-1', 'parent-user-2']);
  });
});

describe('NotificationsService.emitForFamily — atomic relationship delivery', () => {
  it('holds student and guardian relationship locks through active-user validation and inbox insertion', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([{ userId: 'student-user' }])
      .mockResolvedValueOnce([{ userId: 'parent-user' }]);
    const findMany = jest.fn().mockResolvedValue([
      { id: 'student-user' },
      { id: 'parent-user' },
    ]);
    const createMany = jest.fn().mockResolvedValue({ count: 2 });
    const tx = { $queryRaw: queryRaw, user: { findMany }, notification: { createMany } };

    const written = await service(tx).emitForFamily(CAMPUS, 'student-1', {
      type: 'PAYMENT_RECORDED',
      title: 'Payment received',
    });

    expect(written).toBe(2);
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect((queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?'))
      .toContain('FOR SHARE OF s');
    const relationshipSql = (queryRaw.mock.calls[1][0] as TemplateStringsArray).join('?');
    expect(relationshipSql).toContain('FOR SHARE OF gs, g, s');
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ['student-user', 'parent-user'] }, campusId: CAMPUS, active: true },
      select: { id: true },
    });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[0][0].data.map((row: { userId: string }) => row.userId))
      .toEqual(['student-user', 'parent-user']);
  });

  it('does not create inbox rows when the student has no linked family accounts', async () => {
    const queryRaw = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const findMany = jest.fn();
    const createMany = jest.fn();
    const tx = { $queryRaw: queryRaw, user: { findMany }, notification: { createMany } };

    const written = await service(tx).emitForFamily(CAMPUS, 'student-1', {
      type: 'EXCUSE_DECISION',
      title: 'Excuse reviewed',
    });

    expect(written).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });
});
