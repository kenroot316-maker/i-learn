import { ExcuseStatus } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { dayOf, manilaDayOf } from '../academic/academic.util';
import {
  checkLetterDate,
  NO_ATTENDANCE_HINT,
} from './excuse-state';
import { CreateExcuseDto } from './excuses.dto';
import { ExcusesService } from './excuses.service';

/**
 * The backfill wave (PO backlog): a letter may cover today or any PAST day —
 * never a future one — and a past-day letter is flagged `backfilled` so the
 * queue shows it was filed after the fact. On approval the same EXCUSED flip
 * applies to the historical attendance rows, whether or not any exist.
 */

const CAMPUS = 'campus-1';
/** Long-settled dates — no dependence on the wall clock, whichever day jest runs. */
const PAST_DATE = '2026-09-28';
const FUTURE_DATE = '2099-12-31';

/* --------------------------- the pure date gate ---------------------------- */

describe('checkLetterDate — the filing-date gate (pure)', () => {
  /** Manila 17:00 on Oct 16 — server instant and Manila day agree. */
  const manilaAfternoon = new Date('2026-10-16T09:00:00.000Z');

  it('flags a past-day letter as backfilled', () => {
    expect(checkLetterDate(dayOf('2026-10-15'), manilaAfternoon)).toEqual({
      ok: true,
      backfilled: true,
    });
  });

  it('today is allowed and is not a backfill', () => {
    expect(checkLetterDate(dayOf('2026-10-16'), manilaAfternoon)).toEqual({
      ok: true,
      backfilled: false,
    });
  });

  it('rejects a strictly-future day with a clear message', () => {
    const result = checkLetterDate(dayOf('2026-10-17'), manilaAfternoon);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('past date');
  });

  it('follows the Manila day, not the server clock: 20:00 UTC is already tomorrow in Manila', () => {
    // 2026-10-16T20:00Z is 04:00 Manila on Oct 17 — so Oct 16 is now a PAST day.
    const manilaPastMidnight = new Date('2026-10-16T20:00:00.000Z');
    expect(checkLetterDate(dayOf('2026-10-16'), manilaPastMidnight)).toEqual({
      ok: true,
      backfilled: true,
    });
    expect(checkLetterDate(dayOf('2026-10-17'), manilaPastMidnight)).toEqual({
      ok: true,
      backfilled: false,
    });
  });
});

/* ---------------------------- service plumbing ----------------------------- */

const parentCaller = {
  sub: 'parent-user-1',
  email: 'parent@aass.local',
  role: 'PARENT',
  name: 'Luz Santos',
};

const reviewerCaller = {
  sub: 'faculty-user-1',
  email: 'faculty@aass.local',
  role: 'FACULTY',
  name: 'Liwayway Cruz',
};

/** A prisma double where withTenant() runs its fn against the same mock tx. */
function mockPrisma(tx: Record<string, unknown>) {
  return {
    $transaction: (fn: (mock: unknown) => unknown) =>
      Promise.resolve(fn({ $executeRaw: async () => 0, ...tx })),
  };
}

const auditWrite = jest.fn().mockResolvedValue(undefined);
/** Notifications are best-effort in the service — a stub that never throws. */
const notificationsStub = {
  emit: jest.fn().mockResolvedValue(0),
  familyUserIds: jest.fn().mockResolvedValue([]),
};

function service(tx: Record<string, unknown>) {
  return new ExcusesService(mockPrisma(tx) as never, { write: auditWrite } as never, notificationsStub as never);
}

/** The happy-path tx for submit: student on campus, guardian linked, no duplicate. */
function submitTx() {
  const create = jest.fn().mockImplementation(({ data }) =>
    Promise.resolve({
      id: 'ex-new',
      campusId: CAMPUS,
      createdAt: new Date('2026-10-16T01:00:00.000Z'),
      ...data,
    }),
  );
  return {
    create,
    tx: {
      student: {
        findFirst: jest.fn().mockResolvedValue({
          id: 's-1',
          person: { firstName: 'Juan', lastName: 'Dela Cruz' },
        }),
      },
      guardian: { findFirst: jest.fn().mockResolvedValue({ id: 'g-1' }) },
      guardianStudent: {
        findFirst: jest.fn().mockResolvedValue({ studentId: 's-1' }),
      },
      excuseLetter: {
        findFirst: jest.fn().mockResolvedValue(null),
        create,
      },
    },
  };
}

describe('ExcusesService.submit — the backfill date gate', () => {
  beforeEach(() => {
    auditWrite.mockClear();
  });

  it('accepts a past-date letter, stored with backfilled=true, and audits it', async () => {
    const { tx, create } = submitTx();

    const view = await service(tx).submit(
      CAMPUS,
      { studentId: 's-1', date: PAST_DATE, reason: 'Fever — was absent before the filing.' } as CreateExcuseDto,
      parentCaller as never,
    );

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: CAMPUS,
        studentId: 's-1',
        date: dayOf(PAST_DATE),
        status: ExcuseStatus.PENDING,
        backfilled: true,
      }),
    });
    expect(view.backfilled).toBe(true);
    expect(view.date).toBe(PAST_DATE);
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'excuse.submitted',
        meta: expect.objectContaining({ backfilled: true, date: PAST_DATE }),
      }),
    );
  });

  it('accepts a same-day letter with backfilled=false', async () => {
    const { tx, create } = submitTx();
    // Computed in-test so "today" is the service's own Manila today.
    const todayIso = manilaDayOf(new Date()).toISOString().slice(0, 10);

    const view = await service(tx).submit(
      CAMPUS,
      { studentId: 's-1', date: todayIso, reason: 'Went to the dentist this morning.' } as CreateExcuseDto,
      parentCaller as never,
    );

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ backfilled: false, date: dayOf(todayIso) }),
    });
    expect(view.backfilled).toBe(false);
  });

  it('rejects a strictly-future date with a clear 400 before any write', async () => {
    const { tx, create } = submitTx();

    await expect(
      service(tx).submit(
        CAMPUS,
        { studentId: 's-1', date: FUTURE_DATE, reason: 'Planned trip.' } as CreateExcuseDto,
        parentCaller as never,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
    expect(auditWrite).not.toHaveBeenCalled();
  });

  it('still accepts a new letter when a REJECTED one exists for the same date — the duplicate guard only blocks PENDING', async () => {
    const { tx, create } = submitTx();

    await service(tx).submit(
      CAMPUS,
      { studentId: 's-1', date: PAST_DATE, reason: 'Refiled with the clinic certificate attached.' } as CreateExcuseDto,
      parentCaller as never,
    );

    // The duplicate lookup must be scoped to PENDING: a REJECTED row for the
    // same student+date can never match, so the refile above goes through.
    expect(tx.excuseLetter.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        campusId: CAMPUS,
        studentId: 's-1',
        date: dayOf(PAST_DATE),
        status: ExcuseStatus.PENDING,
      }),
      select: { id: true },
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------ service decide ----------------------------- */

const backfilledLetter = {
  id: 'ex-backfill-1',
  campusId: CAMPUS,
  studentId: 's-1',
  date: dayOf(PAST_DATE),
  reason: 'Fever — filed two days after the absence.',
  submittedById: 'parent-user-1',
  submittedByName: 'Luz Santos',
  status: ExcuseStatus.PENDING,
  decidedById: null,
  decidedByName: null,
  decidedAt: null,
  decisionNote: null,
  backfilled: true,
  createdAt: new Date('2026-09-30T01:00:00.000Z'),
};

describe('ExcusesService.decide — approval excuses the historical attendance', () => {
  beforeEach(() => {
    auditWrite.mockClear();
  });

  it('flips the past day’s attendance rows to EXCUSED (attendanceUpdated=1)', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const update = jest.fn().mockResolvedValue({
      ...backfilledLetter,
      status: ExcuseStatus.APPROVED,
      decidedById: reviewerCaller.sub,
      decidedByName: reviewerCaller.name,
      decidedAt: new Date('2026-09-30T02:00:00.000Z'),
      decisionNote: null,
    });
    const tx = {
      excuseLetter: {
        findFirst: jest.fn().mockResolvedValue(backfilledLetter),
        update,
      },
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-backfill-1' }]),
      },
      attendanceRecord: { updateMany },
      student: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 's-1',
            person: { firstName: 'Juan', lastName: 'Dela Cruz' },
            enrollments: [{ section: { name: 'G7-A' } }],
          },
        ]),
      },
    };

    const result = await service(tx).decide(CAMPUS, 'ex-backfill-1', { status: 'APPROVED' }, reviewerCaller as never);

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        campusId: CAMPUS,
        enrollmentId: { in: ['enrollment-backfill-1'] },
        date: dayOf(PAST_DATE),
        status: { not: 'EXCUSED' },
      },
      data: { status: 'EXCUSED' },
    });
    expect(result.attendanceUpdated).toBe(1);
    expect(result.backfilled).toBe(true);
    expect(result.status).toBe(ExcuseStatus.APPROVED);
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'attendance.excused',
        meta: expect.objectContaining({ excuseLetterId: 'ex-backfill-1', count: 1 }),
      }),
    );
  });

  it('approves a backfilled letter without attendance on file — records the excuse, never errors', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const update = jest.fn().mockResolvedValue({
      ...backfilledLetter,
      status: ExcuseStatus.APPROVED,
      decidedById: reviewerCaller.sub,
      decidedAt: new Date('2026-09-30T02:00:00.000Z'),
      decisionNote: NO_ATTENDANCE_HINT,
    });
    const tx = {
      excuseLetter: { findFirst: jest.fn().mockResolvedValue(backfilledLetter), update },
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-backfill-1' }]) },
      attendanceRecord: { updateMany },
      student: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const result = await service(tx).decide(CAMPUS, 'ex-backfill-1', { status: 'APPROVED' }, reviewerCaller as never);

    expect(result.attendanceUpdated).toBe(0);
    expect(result.decisionNote).toBe(NO_ATTENDANCE_HINT);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(auditWrite).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'attendance.excused' }),
    );
  });
});
