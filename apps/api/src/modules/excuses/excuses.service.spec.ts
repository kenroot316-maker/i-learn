import { ExcuseStatus } from '@prisma/client';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { dayOf } from '../academic/academic.util';
import {
  NO_ATTENDANCE_HINT,
  normalizeNote,
  storedDecisionNote,
  validateDecision,
} from './excuse-state';
import { CreateExcuseDto } from './excuses.dto';
import { ExcusesService } from './excuses.service';

/**
 * The decision state machine — the three rules a reviewer can trip over:
 * only PENDING is decidable, a rejection needs a note, and an approval flips
 * the day's attendance to EXCUSED when any record exists (and says so when
 * none does).
 */

const CAMPUS = 'campus-1';
const LETTER_DATE = dayOf('2026-10-13');

describe('validateDecision — the pure state machine', () => {
  it('accepts approving a PENDING letter', () => {
    expect(
      validateDecision({ currentStatus: ExcuseStatus.PENDING, decision: 'APPROVED' }),
    ).toEqual({ ok: true });
  });

  it('is pending-only: a decided letter can never be re-decided', () => {
    const approved = validateDecision({
      currentStatus: ExcuseStatus.APPROVED,
      decision: 'REJECTED',
      note: 'too late',
    });
    const rejected = validateDecision({
      currentStatus: ExcuseStatus.REJECTED,
      decision: 'APPROVED',
    });
    expect(approved.ok).toBe(false);
    expect(rejected.ok).toBe(false);
    if (!approved.ok) expect(approved.status).toBe(409);
    if (!rejected.ok) expect(rejected.status).toBe(409);
  });

  it('requires a note when rejecting', () => {
    const noNote = validateDecision({ currentStatus: ExcuseStatus.PENDING, decision: 'REJECTED' });
    const blankNote = validateDecision({
      currentStatus: ExcuseStatus.PENDING,
      decision: 'REJECTED',
      note: '   ',
    });
    const withNote = validateDecision({
      currentStatus: ExcuseStatus.PENDING,
      decision: 'REJECTED',
      note: 'The clinic certificate already covers this date.',
    });
    expect(noNote.ok).toBe(false);
    expect(blankNote.ok).toBe(false);
    expect(withNote).toEqual({ ok: true });
  });

  it('normalizes blank notes to null', () => {
    expect(normalizeNote(undefined)).toBeNull();
    expect(normalizeNote('  ')).toBeNull();
    expect(normalizeNote(' confirmed with adviser ')).toBe('confirmed with adviser');
  });
});

describe('storedDecisionNote — the no-attendance hint', () => {
  it('appends the hint when an approval flipped zero attendance rows', () => {
    expect(
      storedDecisionNote({ decision: 'APPROVED', attendanceUpdated: 0 }),
    ).toBe(NO_ATTENDANCE_HINT);
    expect(
      storedDecisionNote({ decision: 'APPROVED', note: 'Ok', attendanceUpdated: 0 }),
    ).toBe(`Ok — ${NO_ATTENDANCE_HINT}`);
  });

  it('keeps the reviewer note untouched otherwise', () => {
    expect(storedDecisionNote({ decision: 'APPROVED', note: 'Ok', attendanceUpdated: 2 })).toBe('Ok');
    expect(storedDecisionNote({ decision: 'REJECTED', note: 'No proof' })).toBe('No proof');
  });
});

/* ------------------------------ service decide ----------------------------- */

const pendingLetter = {
  id: 'ex-1',
  campusId: CAMPUS,
  studentId: 's-1',
  date: LETTER_DATE,
  reason: 'Fever',
  submittedById: 'guardian-user-1',
  submittedByName: 'Luz Santos',
  status: ExcuseStatus.PENDING,
  decidedById: null,
  decidedByName: null,
  decidedAt: null,
  decisionNote: null,
  createdAt: new Date('2026-10-14T01:00:00.000Z'),
};

const caller = { sub: 'faculty-user-1', email: 'faculty@aass.local', role: 'FACULTY', name: 'Liwayway Cruz' };

/** A prisma double where withTenant() runs its fn against the same mock tx. */
function mockPrisma(tx: Record<string, unknown>) {
  return {
    $transaction: (fn: (mock: unknown) => unknown) =>
      Promise.resolve(fn({
        $executeRaw: async () => 0,
        $queryRaw: async () => [{ id: 'ex-1' }],
        ...tx,
      })),
  };
}

const auditWrite = jest.fn().mockResolvedValue(undefined);
/** Notifications are best-effort in the service — a stub that never throws. */
const notificationsStub = {
  emit: jest.fn().mockResolvedValue(0),
  emitForFamily: jest.fn().mockResolvedValue(0),
  familyUserIds: jest.fn().mockResolvedValue([]),
};

function service(tx: Record<string, unknown>) {
  return new ExcusesService(mockPrisma(tx) as never, { writeInTransaction: auditWrite } as never, notificationsStub as never);
}

describe('ExcusesService.decide — approval flips attendance (mocked prisma)', () => {
  beforeEach(() => {
    auditWrite.mockClear();
  });

  it('sets matching attendance rows to EXCUSED when records exist', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    // The service only reads update()'s return, so return the approved letter.
    const update = jest.fn().mockResolvedValue({
      ...pendingLetter,
      status: ExcuseStatus.APPROVED,
      decidedById: caller.sub,
      decidedByName: caller.name,
      decidedAt: new Date('2026-10-14T02:00:00.000Z'),
      decisionNote: null,
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ex-1' }]),
      excuseLetter: {
        findFirst: jest.fn().mockResolvedValue(pendingLetter),
        update,
      },
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-1' }, { id: 'enrollment-2' }]),
      },
      attendanceRecord: { updateMany },
      student: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 's-1',
            person: { firstName: 'Maria', lastName: 'Santos' },
            enrollments: [{ section: { name: 'St. Luke' } }],
          },
        ]),
      },
    };

    const result = await service(tx).decide(CAMPUS, 'ex-1', { status: 'APPROVED' }, caller as never);

    // The decision transaction locks the campus-owned letter before reading
    // its status, so competing reviewers cannot both decide a PENDING row.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const lockSql = (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(lockSql).toContain('FOR UPDATE');
    expect(tx.excuseLetter.findFirst).toHaveBeenCalledWith({
      where: { id: 'ex-1', campusId: CAMPUS },
    });

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        campusId: CAMPUS,
        enrollmentId: { in: ['enrollment-1', 'enrollment-2'] },
        date: LETTER_DATE,
        status: { not: 'EXCUSED' },
      },
      data: { status: 'EXCUSED' },
    });
    expect(result.attendanceUpdated).toBe(2);
    expect(result.status).toBe(ExcuseStatus.APPROVED);
    expect(result.studentName).toBe('Maria Santos');
    expect(result.sectionName).toBe('St. Luke');
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({ excuseLetter: expect.any(Object), attendanceRecord: expect.any(Object) }),
      expect.objectContaining({ action: 'excuse.decided', entity: 'ExcuseLetter' }),
    );
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({ excuseLetter: expect.any(Object), attendanceRecord: expect.any(Object) }),
      expect.objectContaining({
        action: 'attendance.excused',
        meta: expect.objectContaining({ excuseLetterId: 'ex-1', count: 2 }),
      }),
    );
  });

  it('keeps the excuse decision and attendance correction in one transaction when audit fails', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const update = jest.fn().mockResolvedValue({
      ...pendingLetter,
      status: ExcuseStatus.APPROVED,
      decidedById: caller.sub,
      decidedByName: caller.name,
      decidedAt: new Date('2026-10-14T02:00:00.000Z'),
      decisionNote: null,
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ex-1' }]),
      excuseLetter: { findFirst: jest.fn().mockResolvedValue(pendingLetter), update },
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-1' }]) },
      attendanceRecord: { updateMany },
      student: { findMany: jest.fn().mockResolvedValue([]) },
    };
    auditWrite.mockRejectedValueOnce(new Error('audit store unavailable'));

    await expect(
      service(tx).decide(CAMPUS, 'ex-1', { status: 'APPROVED' }, caller as never),
    ).rejects.toThrow('audit store unavailable');

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(notificationsStub.emitForFamily).not.toHaveBeenCalled();
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({ excuseLetter: expect.any(Object), attendanceRecord: expect.any(Object) }),
      expect.objectContaining({ action: 'excuse.decided', entityId: 'ex-1' }),
    );
  });

  it('approves without flipping anything when no attendance record exists, and hints why', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const update = jest.fn().mockResolvedValue({
      ...pendingLetter,
      status: ExcuseStatus.APPROVED,
      decidedById: caller.sub,
      decidedAt: new Date('2026-10-14T02:00:00.000Z'),
      decisionNote: NO_ATTENDANCE_HINT,
    });
    const tx = {
      excuseLetter: { findFirst: jest.fn().mockResolvedValue(pendingLetter), update },
      enrollment: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceRecord: { updateMany },
      student: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const result = await service(tx).decide(CAMPUS, 'ex-1', { status: 'APPROVED' }, caller as never);

    expect(result.attendanceUpdated).toBe(0);
    expect(result.decisionNote).toBe(NO_ATTENDANCE_HINT);
    expect(auditWrite).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'attendance.excused' }),
    );
  });

  it('refuses to decide a letter that is not PENDING', async () => {
    const tx = {
      excuseLetter: {
        findFirst: jest.fn().mockResolvedValue({ ...pendingLetter, status: ExcuseStatus.APPROVED }),
        update: jest.fn(),
      },
      attendanceRecord: { updateMany: jest.fn() },
      student: { findMany: jest.fn().mockResolvedValue([]) },
    };

    await expect(
      service(tx).decide(CAMPUS, 'ex-1', { status: 'REJECTED', decisionNote: 'nope' }, caller as never),
    ).rejects.toThrow(ConflictException);
    expect(tx.attendanceRecord.updateMany).not.toHaveBeenCalled();
  });

  it('rejecting stores the note and never touches attendance', async () => {
    const updateMany = jest.fn();
    const update = jest.fn().mockResolvedValue({
      ...pendingLetter,
      status: ExcuseStatus.REJECTED,
      decidedById: caller.sub,
      decidedAt: new Date('2026-10-14T02:00:00.000Z'),
      decisionNote: 'Certificate required.',
    });
    const tx = {
      excuseLetter: { findFirst: jest.fn().mockResolvedValue(pendingLetter), update },
      attendanceRecord: { updateMany },
      student: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const result = await service(tx).decide(
      CAMPUS,
      'ex-1',
      { status: 'REJECTED', decisionNote: 'Certificate required.' },
      caller as never,
    );

    expect(updateMany).not.toHaveBeenCalled();
    expect(result.status).toBe(ExcuseStatus.REJECTED);
    expect(result.decisionNote).toBe('Certificate required.');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: ExcuseStatus.REJECTED }),
      }),
    );
  });
});

/* ------------------------------ service submit ----------------------------- */

const parentCaller = {
  sub: 'parent-user-1',
  email: 'parent@aass.local',
  role: 'PARENT',
  name: 'Luz Santos',
};

function submitTx(overrides: {
  guardianLink?: unknown;
  duplicate?: unknown;
}) {
  const create = jest.fn().mockImplementation(({ data }) =>
    Promise.resolve({
      id: 'ex-new',
      campusId: CAMPUS,
      createdAt: new Date('2026-10-14T01:00:00.000Z'),
      ...data,
    }),
  );
  return {
    create,
    tx: {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 's-1' }]),
      student: {
        findFirst: jest.fn().mockResolvedValue({
          id: 's-1',
          person: { firstName: 'Maria', lastName: 'Santos' },
        }),
      },
      guardian: { findFirst: jest.fn().mockResolvedValue({ id: 'g-1' }) },
      guardianStudent: {
        // The service takes a row lock so unlink cannot race submission.
        $queryRaw: jest.fn().mockResolvedValue(
          'guardianLink' in overrides
            ? overrides.guardianLink ? [{ studentId: 's-1' }] : []
            : [{ studentId: 's-1' }],
        ),
      },
      excuseLetter: {
        findFirst: jest.fn().mockResolvedValue(
          'duplicate' in overrides ? overrides.duplicate : null,
        ),
        create,
      },
    },
  };
}

describe('ExcusesService.submit — guardian ownership and the duplicate rule', () => {
  beforeEach(() => {
    auditWrite.mockClear();
  });

  it('a parent files for their own child: PENDING letter created and audited', async () => {
    const { tx, create } = submitTx({});

    const view = await service(tx).submit(
      CAMPUS,
      { studentId: 's-1', date: '2026-10-13', reason: '  Fever  ' } as CreateExcuseDto,
      parentCaller as never,
    );

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: CAMPUS,
        studentId: 's-1',
        date: LETTER_DATE,
        reason: 'Fever', // trimmed
        submittedById: parentCaller.sub,
        submittedByName: parentCaller.name,
        status: ExcuseStatus.PENDING,
      }),
    });
    expect(tx.guardianStudent.$queryRaw).toHaveBeenCalled();
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const studentLockSql = (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(studentLockSql).toContain('FOR UPDATE');
    expect(view.status).toBe(ExcuseStatus.PENDING);
    expect(view.studentName).toBe('Maria Santos');
    expect(view.date).toBe('2026-10-13');
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({ excuseLetter: expect.any(Object) }),
      expect.objectContaining({
        action: 'excuse.submitted',
        entity: 'ExcuseLetter',
        entityId: 'ex-new',
      }),
    );
  });


  it('does not return a submitted letter when its audit append fails', async () => {
    const { tx, create } = submitTx({});
    auditWrite.mockRejectedValueOnce(new Error('audit store unavailable'));

    await expect(
      service(tx).submit(
        CAMPUS,
        { studentId: 's-1', date: '2026-10-13', reason: 'Fever' } as CreateExcuseDto,
        parentCaller as never,
      ),
    ).rejects.toThrow('audit store unavailable');

    expect(create).toHaveBeenCalledTimes(1);
    expect(auditWrite).toHaveBeenCalledWith(
      expect.objectContaining({ excuseLetter: expect.any(Object) }),
      expect.objectContaining({ action: 'excuse.submitted', entityId: 'ex-new' }),
    );
  });

  it('403s when GuardianStudent does not link the caller to this student', async () => {
    const { tx, create } = submitTx({ guardianLink: null });

    await expect(
      service(tx).submit(
        CAMPUS,
        { studentId: 's-1', date: '2026-10-13', reason: 'Fever' } as CreateExcuseDto,
        parentCaller as never,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
    expect(auditWrite).not.toHaveBeenCalled();
  });

  it('409s on a duplicate PENDING letter for the same student and date', async () => {
    const { tx, create } = submitTx({ duplicate: { id: 'ex-existing' } });

    await expect(
      service(tx).submit(
        CAMPUS,
        { studentId: 's-1', date: '2026-10-13', reason: 'Fever' } as CreateExcuseDto,
        parentCaller as never,
      ),
    ).rejects.toThrow(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an empty reason before touching the database', async () => {
    const { tx, create } = submitTx({});

    await expect(
      service(tx).submit(
        CAMPUS,
        { studentId: 's-1', date: '2026-10-13', reason: '   ' } as CreateExcuseDto,
        parentCaller as never,
      ),
    ).rejects.toThrow('Please tell the school why your child was absent.');
    expect(create).not.toHaveBeenCalled();
  });
});


describe('ExcusesService parent reads — guardian link isolation', () => {
  function parentReadTx() {
    const queryRaw = jest.fn().mockResolvedValue([{ studentId: 's-1' }]);
    return {
      queryRaw,
      tx: {
        guardian: { findFirst: jest.fn().mockResolvedValue({ id: 'g-1' }) },
        $queryRaw: queryRaw,
        excuseLetter: {
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([]),
          groupBy: jest.fn().mockResolvedValue([]),
        },
        student: { findMany: jest.fn().mockResolvedValue([]) },
      },
    };
  }

  it('locks and campus-scopes child links before listing parent excuse letters', async () => {
    const { tx, queryRaw } = parentReadTx();

    await service(tx).list(CAMPUS, {} as never, parentCaller as never);

    // Queue priority must be applied by PostgreSQL before pagination, not
    // after the newest-N window has already excluded older pending letters.
    expect(tx.excuseLetter.findMany).toHaveBeenCalledWith({
      where: { campusId: CAMPUS, studentId: { in: ['s-1'] } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });

    expect(tx.guardian.findFirst).toHaveBeenCalledWith({
      where: { userId: parentCaller.sub, campusId: CAMPUS },
      select: { id: true },
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('INNER JOIN "Student"');
    expect(sql).toContain('s."campusId"');
    expect(sql).toContain('FOR KEY SHARE OF gs');
  });

  it('locks and campus-scopes child links before calculating parent summary', async () => {
    const { tx, queryRaw } = parentReadTx();

    await service(tx).summary(CAMPUS, parentCaller as never);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('s."campusId"');
    expect(sql).toContain('FOR KEY SHARE OF gs');
    expect(tx.excuseLetter.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ campusId: CAMPUS, studentId: { in: ['s-1'] } }) }),
    );
  });
});
