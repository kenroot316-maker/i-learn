import { buildAttendancePayload, buildChildDetail, buildChildrenPayload, buildFaithPayload, buildFinancePayload, buildGradesPayload, currentEnrollment } from './portal-data';

describe('buildGradesPayload MAPEH publication', () => {
  it('keeps parent and component grades private until every component load is reviewed', async () => {
    const components = [{ id: 'sub-music' }, { id: 'sub-arts' }];
    const parent = {
      id: 'sub-mapeh',
      code: 'MAPEH',
      name: 'MAPEH',
      units: null,
      parentSubjectId: null,
      components,
      parentSubject: null,
    };
    const componentSubject = (id: string, name: string) => ({
      id,
      code: id.toUpperCase(),
      name,
      units: null,
      parentSubjectId: parent.id,
      components: [],
      parentSubject: { id: parent.id, components },
    });
    const grade = (subject: any, subjectId: string, loadId: string) => ({
      enrollmentId: 'enr-1',
      sectionSubjectId: loadId,
      subjectId,
      component: 'FINAL',
      rawScore: 90,
      baseScore: 100,
      transmuted: 92,
      remarks: 'Passed',
      lockedAt: null,
      subject,
      termId: 'term-q1',
      term: {
        id: 'term-q1',
        code: 'Q1',
        type: 'QUARTER',
        startsAt: new Date('2026-06-01T00:00:00.000Z'),
        endsAt: new Date('2026-08-31T00:00:00.000Z'),
        academicYear: { code: '2026-2027' },
      },
      enrollment: { section: { id: 'sec-1', levelType: 'JHS' } },
    });

    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: {
        findMany: jest.fn().mockResolvedValue([
          grade(parent, parent.id, 'load-music'),
          grade(componentSubject('sub-music', 'Music'), 'sub-music', 'load-music'),
          grade(componentSubject('sub-arts', 'Arts'), 'sub-arts', 'load-arts'),
        ]),
      },
      classRecordReview: {
        findMany: jest.fn(async (args: any) =>
          args.where.status === 'REVIEWED' ? [{ sectionSubjectId: 'load-music' }] : [],
        ),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'load-music', subjectId: 'sub-music' },
          { id: 'load-arts', subjectId: 'sub-arts' },
        ]),
      },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms).toEqual([]);
    expect(tx.grade.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        campusId: 'campus-1',
        enrollmentId: { in: ['enr-1'] },
        enrollment: { campusId: 'campus-1', studentId: 'student-1', student: { campusId: 'campus-1' }, section: { campusId: 'campus-1' } },
        subject: { campusId: 'campus-1' },
        term: { campusId: 'campus-1' },
      },
    }));
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        campusId: 'campus-1',
        sectionId: 'sec-1',
        termId: 'term-q1',
        subjectId: { in: ['sub-arts', 'sub-music'] },
      }),
    }));
  });

  it('does not count MAPEH components separately when a reviewed legacy family lacks its parent aggregate', async () => {
    const components = [{ id: 'sub-music' }, { id: 'sub-arts' }];
    const makeGrade = (id: string, name: string, loadId: string, final: number) => ({
      enrollmentId: 'enr-1', sectionSubjectId: loadId, subjectId: id, component: 'FINAL',
      rawScore: final, baseScore: 100, transmuted: final, remarks: 'Passed', lockedAt: null,
      subject: {
        id, code: id.toUpperCase(), name, units: null, parentSubjectId: 'sub-mapeh',
        components: [], parentSubject: { id: 'sub-mapeh', components },
      },
      termId: 'term-q1',
      term: {
        id: 'term-q1', code: 'Q1', type: 'QUARTER',
        startsAt: new Date('2026-06-01T00:00:00.000Z'),
        endsAt: new Date('2026-08-31T00:00:00.000Z'),
        academicYear: { code: '2026-2027' },
      },
      enrollment: { section: { id: 'sec-1', levelType: 'JHS' } },
    });
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: {
        findMany: jest.fn().mockResolvedValue([
          makeGrade('sub-music', 'Music', 'load-music', 80),
          makeGrade('sub-arts', 'Arts', 'load-arts', 100),
        ]),
      },
      classRecordReview: {
        findMany: jest.fn(async (args: any) =>
          args.where.status === 'REVIEWED'
            ? [{ sectionSubjectId: 'load-music' }, { sectionSubjectId: 'load-arts' }]
            : [],
        ),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'load-music', subjectId: 'sub-music' },
          { id: 'load-arts', subjectId: 'sub-arts' },
        ]),
      },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms[0].subjects).toHaveLength(2);
    expect(payload.terms[0].gwa).toBeNull();
  });

  it('counts the reviewed MAPEH parent aggregate once in the portal GWA', async () => {
    const components = [{ id: 'sub-music' }, { id: 'sub-arts' }];
    const parent = {
      id: 'sub-mapeh', code: 'MAPEH', name: 'MAPEH', units: null,
      parentSubjectId: null, components, parentSubject: null,
    };
    const makeSubject = (id: string, name: string) => ({
      id, code: id.toUpperCase(), name, units: null, parentSubjectId: parent.id,
      components: [], parentSubject: { id: parent.id, components },
    });
    const makeGrade = (subject: any, subjectId: string, loadId: string, final: number) => ({
      enrollmentId: 'enr-1', sectionSubjectId: loadId, subjectId, component: 'FINAL',
      rawScore: final, baseScore: 100, transmuted: final, remarks: 'Passed', lockedAt: null,
      subject, termId: 'term-q1',
      term: {
        id: 'term-q1', code: 'Q1', type: 'QUARTER',
        startsAt: new Date('2026-06-01T00:00:00.000Z'),
        endsAt: new Date('2026-08-31T00:00:00.000Z'),
        academicYear: { code: '2026-2027' },
      },
      enrollment: { section: { id: 'sec-1', levelType: 'JHS' } },
    });
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: {
        findMany: jest.fn().mockResolvedValue([
          makeGrade(parent, parent.id, 'load-music', 90),
          makeGrade(makeSubject('sub-music', 'Music'), 'sub-music', 'load-music', 80),
          makeGrade(makeSubject('sub-arts', 'Arts'), 'sub-arts', 'load-arts', 100),
        ]),
      },
      classRecordReview: {
        findMany: jest.fn(async (args: any) =>
          args.where.status === 'REVIEWED'
            ? [{ sectionSubjectId: 'load-music' }, { sectionSubjectId: 'load-arts' }]
            : [],
        ),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'load-music', subjectId: 'sub-music' },
          { id: 'load-arts', subjectId: 'sub-arts' },
        ]),
      },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms[0].subjects).toHaveLength(3);
    expect(payload.terms[0].gwa).toBe(90);
  });

  it('does not let a reviewed MAPEH family publish a component grade attached to a sibling load', async () => {
    const components = [{ id: 'sub-music' }, { id: 'sub-arts' }];
    const grade = {
      enrollmentId: 'enr-1', sectionSubjectId: 'load-arts', subjectId: 'sub-music',
      component: 'FINAL', rawScore: 90, baseScore: 100, transmuted: 90, remarks: 'Passed',
      subject: {
        id: 'sub-music', code: 'MUSIC', name: 'Music', units: null,
        parentSubjectId: 'sub-mapeh', components: [],
        parentSubject: { id: 'sub-mapeh', components },
      },
      termId: 'term-q1',
      term: {
        id: 'term-q1', code: 'Q1', type: 'QUARTER',
        startsAt: new Date('2026-06-01T00:00:00.000Z'),
        endsAt: new Date('2026-08-31T00:00:00.000Z'),
        academicYear: { code: '2026-2027' },
      },
      enrollment: { section: { id: 'sec-1', levelType: 'JHS' } },
    };
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: { findMany: jest.fn().mockResolvedValue([grade]) },
      classRecordReview: {
        findMany: jest.fn(async (args: any) =>
          args.where.status === 'REVIEWED'
            ? [{ sectionSubjectId: 'load-music' }, { sectionSubjectId: 'load-arts' }]
            : [],
        ),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'load-music', subjectId: 'sub-music' },
          { id: 'load-arts', subjectId: 'sub-arts' },
        ]),
      },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms).toEqual([]);
  });

});


describe('buildGradesPayload ordinary grade publication', () => {
  it('does not publish a locked grade without an explicit REVIEWED class-record approval', async () => {
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: {
        findMany: jest.fn().mockResolvedValue([{
          enrollmentId: 'enr-1',
          sectionSubjectId: 'load-math',
          subjectId: 'sub-math',
          component: 'FINAL',
          rawScore: 90,
          baseScore: 100,
          transmuted: 90,
          remarks: 'Passed',
          lockedAt: new Date('2026-08-01T00:00:00.000Z'),
          subject: {
            id: 'sub-math',
            code: 'MATH',
            name: 'Mathematics',
            units: null,
            parentSubjectId: null,
            components: [],
            parentSubject: null,
          },
          termId: 'term-q1',
          term: {
            id: 'term-q1',
            code: 'Q1',
            type: 'QUARTER',
            startsAt: new Date('2026-06-01T00:00:00.000Z'),
            endsAt: new Date('2026-08-31T00:00:00.000Z'),
            academicYear: { code: '2026-2027' },
          },
          enrollment: { section: { id: 'sec-1', levelType: 'JHS' } },
        }]),
      },
      classRecordReview: { findMany: jest.fn().mockResolvedValue([]) },
      sectionSubject: { findMany: jest.fn().mockResolvedValue([{ id: 'load-math', sectionId: 'sec-1', termId: 'term-q1' }]) },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms).toEqual([]);
  });

  it('does not publish an approved grade whose load belongs to a different section', async () => {
    const grade = {
      enrollmentId: 'enr-1',
      sectionSubjectId: 'foreign-load',
      subjectId: 'sub-math',
      component: 'FINAL',
      rawScore: 90,
      baseScore: 100,
      transmuted: 90,
      remarks: 'Passed',
      lockedAt: null,
      subject: {
        id: 'sub-math', code: 'MATH', name: 'Mathematics', units: null,
        parentSubjectId: null, components: [], parentSubject: null,
      },
      termId: 'term-q1',
      term: {
        id: 'term-q1', code: 'Q1', type: 'QUARTER',
        startsAt: new Date('2026-06-01T00:00:00.000Z'),
        endsAt: new Date('2026-08-31T00:00:00.000Z'),
        academicYear: { code: '2026-2027' },
      },
      enrollment: { section: { id: 'sec-1', levelType: 'JHS' } },
    };
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: { findMany: jest.fn().mockResolvedValue([grade]) },
      classRecordReview: {
        findMany: jest.fn().mockResolvedValue([
          { sectionSubjectId: 'foreign-load', termId: 'term-q1', status: 'REVIEWED' },
        ]),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'foreign-load', sectionId: 'sec-elsewhere', termId: 'term-q1' },
        ]),
      },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms).toEqual([]);
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { campusId: 'campus-1', OR: [{ sectionId: 'sec-1', termId: 'term-q1' }] },
    }));
  });


  it('does not publish an approved grade when its term belongs to another academic year', async () => {
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      grade: {
        findMany: jest.fn().mockResolvedValue([{
          enrollmentId: 'enr-1',
          sectionSubjectId: 'load-math',
          subjectId: 'sub-math',
          component: 'FINAL',
          rawScore: 90,
          baseScore: 100,
          transmuted: 90,
          remarks: 'Passed',
          lockedAt: null,
          subject: {
            id: 'sub-math', code: 'MATH', name: 'Mathematics', units: null,
            parentSubjectId: null, components: [], parentSubject: null,
          },
          termId: 'term-next-year',
          term: {
            id: 'term-next-year', code: 'Q1', type: 'QUARTER',
            startsAt: new Date('2027-06-01T00:00:00.000Z'),
            endsAt: new Date('2027-08-31T00:00:00.000Z'),
            academicYear: { id: 'ay-2027', code: '2027-2028' },
          },
          enrollment: {
            academicYearId: 'ay-2026',
            section: { id: 'sec-1', levelType: 'JHS', academicYearId: 'ay-2026' },
          },
        }]),
      },
      classRecordReview: {
        findMany: jest.fn().mockResolvedValue([
          { sectionSubjectId: 'load-math', termId: 'term-next-year', status: 'REVIEWED' },
        ]),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'load-math', sectionId: 'sec-1', termId: 'term-next-year' },
        ]),
      },
    } as any;

    const payload = await buildGradesPayload(tx, 'student-1', 'campus-1');

    expect(payload.terms).toEqual([]);
  });

});


describe('currentEnrollment', () => {
  it('queries only ENROLLED records before selecting the latest academic year', async () => {
    const active = {
      id: 'enr-active', status: 'ENROLLED',
      section: { id: 'sec-active', name: 'Grade 8', gradeLevel: '8', levelType: 'JHS', program: null },
      academicYear: { id: 'ay-current', code: '2026-2027', startsAt: new Date('2026-06-01T00:00:00.000Z'), endsAt: new Date('2027-03-31T00:00:00.000Z') },
    };
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([active]) },
    } as any;

    await expect(currentEnrollment(tx, 'student-1', 'campus-1')).resolves.toEqual(active);
    expect(tx.enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', status: 'ENROLLED', student: { campusId: 'campus-1' }, section: { campusId: 'campus-1' }, academicYear: { campusId: 'campus-1' } },
    }));
  });

  it('returns null when the learner has no active enrollment', async () => {
    const tx = { enrollment: { findMany: jest.fn().mockResolvedValue([]) } } as any;

    await expect(currentEnrollment(tx, 'student-1', 'campus-1')).resolves.toBeNull();
    expect(tx.enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', status: 'ENROLLED', student: { campusId: 'campus-1' }, section: { campusId: 'campus-1' } },
    }));
  });
});


describe('buildAttendancePayload monthly summary', () => {
  it('counts the complete Manila month independently of the recent activity limit', async () => {
    const monthRows = [
      ...Array.from({ length: 405 }, () => ({ status: 'PRESENT' })),
      { status: 'LATE' },
      { status: 'ABSENT' },
    ];
    const recentRows = Array.from({ length: 30 }, (_, index) => ({
      id: `attendance-${index}`,
      date: new Date(Date.UTC(2026, 10, 20 - index)),
      createdAt: new Date(Date.UTC(2026, 10, 20 - index)),
      subject: null,
      status: 'PRESENT',
      note: null,
    }));
    const findMany = jest.fn()
      .mockResolvedValueOnce(monthRows)
      .mockResolvedValueOnce(recentRows);
    const tx = {
      enrollment: { findMany: jest.fn().mockResolvedValue([{ id: 'enr-1' }]) },
      attendanceRecord: { findMany },
    } as any;

    const payload = await buildAttendancePayload(tx, 'student-1', 'campus-1');

    expect(payload.summary.total).toBe(407);
    expect(payload.summary.PRESENT).toBe(405);
    expect(payload.summary.LATE).toBe(1);
    expect(payload.summary.ABSENT).toBe(1);
    // LATE counts as attended, matching the faculty attendance summary.
    expect(payload.summary.rate).toBe(99.8);
    expect(payload.recent).toHaveLength(30);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        campusId: 'campus-1',
        enrollmentId: { in: ['enr-1'] },
        enrollment: { campusId: 'campus-1', studentId: 'student-1', student: { campusId: 'campus-1' }, section: { campusId: 'campus-1' } },
        loadId: null,
        date: expect.objectContaining({ gte: expect.any(Date), lt: expect.any(Date) }),
      }),
      select: { status: true },
    }));
    expect(findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        campusId: 'campus-1',
        enrollment: { campusId: 'campus-1', studentId: 'student-1', student: { campusId: 'campus-1' }, section: { campusId: 'campus-1' } },
      }),
      take: 30,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }));
  });
});


describe('buildFinancePayload allocation ledger', () => {
  it('attributes unlinked FIFO payments to the assessments their fee items belong to', async () => {
    const assessments = [
      { id: 'assessment-ay1', academicYearId: 'ay-1', total: 100, createdAt: new Date('2025-06-01T00:00:00.000Z'), items: [{ id: 'item-1', name: 'Tuition', amount: 100 }] },
      { id: 'assessment-ay2', academicYearId: 'ay-2', total: 100, createdAt: new Date('2026-06-01T00:00:00.000Z'), items: [{ id: 'item-2', name: 'Tuition', amount: 100 }] },
    ];
    const payment = (id: string, amount: number, status: string, allocations: any[], assessmentId: string | null = null) => ({
      id, orNumber: `OR-${id}`, amount, status, method: 'CASH', assessmentId,
      reference: null, note: null, paidAt: new Date('2026-11-20T00:00:00.000Z'),
      allocations: allocations.map((allocation, index) => ({
        amount: allocation.amount,
        assessmentItemId: allocation.assessmentItemId ?? `item-${id}-${index}`,
        assessmentItem: {
          assessmentId: allocation.assessmentItem.assessmentId,
          assessment: {
            studentId: allocation.assessmentItem.assessmentId === 'another-student-assessment' ? 'student-2' : 'student-1',
          },
        },
      })),
    });
    const payments = [
      payment('fifo', 150, 'CONFIRMED', [
        { amount: 100, assessmentItem: { assessmentId: 'assessment-ay1' } },
        { amount: 30, assessmentItem: { assessmentId: 'assessment-ay2' } },
        // Corrupt/legacy cross-student allocation must not affect this learner's balance.
        { amount: 500, assessmentItem: { assessmentId: 'another-student-assessment' } },
      ]),
      payment('pending', 20, 'PENDING', [
        { amount: 20, assessmentItem: { assessmentId: 'assessment-ay2' } },
      ]),
      payment('refunded', 10, 'REFUNDED', [
        { amount: 10, assessmentItem: { assessmentId: 'assessment-ay2' } },
      ]),
    ];
    const tx = {
      assessment: { findMany: jest.fn().mockResolvedValue(assessments) },
      payment: { findMany: jest.fn().mockResolvedValue(payments) },
      academicYear: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'ay-1', code: '2025-2026' },
          { id: 'ay-2', code: '2026-2027' },
        ]),
      },
    } as any;

    const payload = await buildFinancePayload(tx, 'student-1', 'campus-1');

    expect(payload.assessmentTotal).toBe(200);
    expect(payload.paid).toBe(150);
    expect(payload.balance).toBe(50);
    expect(payload.assessments.map((a) => ({ id: a.id, paid: a.paid, balance: a.balance }))).toEqual([
      { id: 'assessment-ay1', paid: 100, balance: 0 },
      { id: 'assessment-ay2', paid: 50, balance: 50 },
    ]);
    expect(tx.assessment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', student: { campusId: 'campus-1' } },
    }));
    expect(tx.academicYear.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['ay-1', 'ay-2'] }, campusId: 'campus-1' },
    }));
    expect(tx.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', student: { campusId: 'campus-1' } },
      include: {
        allocations: {
          where: { campusId: 'campus-1', assessmentItem: { assessment: { campusId: 'campus-1', studentId: 'student-1' } } },
          select: {
            amount: true,
            assessmentItemId: true,
            assessmentItem: {
              select: {
                assessmentId: true,
                assessment: { select: { studentId: true } },
              },
            },
          },
        },
      },
    }));
  });

  it('reconstructs legacy confirmed receipts without allocation rows into the portal balance', async () => {
    const tx = {
      assessment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'assessment-legacy', academicYearId: 'ay-1', total: 100, createdAt: new Date('2026-06-01T00:00:00.000Z'), items: [{ id: 'item-legacy', name: 'Tuition', amount: 100 }] },
        ]),
      },
      payment: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'legacy-receipt',
          orNumber: 'OR-LEGACY',
          amount: 40,
          assessmentId: null,
          status: 'CONFIRMED',
          method: 'CASH',
          reference: null,
          note: null,
          paidAt: new Date('2026-10-01T00:00:00.000Z'),
          allocations: [],
        }]),
      },
      academicYear: { findMany: jest.fn().mockResolvedValue([{ id: 'ay-1', code: '2026-2027' }]) },
    } as any;

    const payload = await buildFinancePayload(tx, 'student-1', 'campus-1');

    expect(payload.paid).toBe(40);
    expect(payload.balance).toBe(60);
    expect(payload.assessments[0]).toMatchObject({ id: 'assessment-legacy', paid: 40, balance: 60 });
  });

  it('does not turn unallocated overpayment credit into a negative balance', async () => {
    const tx = {
      assessment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'assessment-1', academicYearId: 'ay-1', total: 100, createdAt: new Date('2026-06-01T00:00:00.000Z'), items: [{ id: 'item-1', name: 'Tuition', amount: 100 }] },
        ]),
      },
      payment: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'credit', orNumber: 'OR-CREDIT', amount: 150, assessmentId: null, status: 'CONFIRMED',
          method: 'CASH', reference: null, note: null, paidAt: new Date(),
          allocations: [{
            amount: 100,
            assessmentItemId: 'item-1',
            assessmentItem: { assessmentId: 'assessment-1', assessment: { studentId: 'student-1' } },
          }],
        }]),
      },
      academicYear: { findMany: jest.fn().mockResolvedValue([{ id: 'ay-1', code: '2026-2027' }]) },
    } as any;

    const payload = await buildFinancePayload(tx, 'student-1', 'campus-1');

    expect(payload.paid).toBe(150);
    expect(payload.balance).toBe(0);
    expect(payload.assessments[0].balance).toBe(0);
  });
});


describe('buildFaithPayload campus isolation', () => {
  it('scopes formation events, personal formation records, and attendance to the active campus', async () => {
    const tx = {
      serviceHourLog: { findMany: jest.fn().mockResolvedValue([]) },
      sacramentRecord: { findMany: jest.fn().mockResolvedValue([]) },
      formationEvent: { findMany: jest.fn().mockResolvedValue([]) },
      retreatAttendance: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;

    const payload = await buildFaithPayload(tx, 'student-1', 'campus-1');

    expect(payload.events).toEqual([]);
    expect(tx.serviceHourLog.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1' },
    }));
    expect(tx.sacramentRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1' },
    }));
    expect(tx.formationEvent.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { campusId: 'campus-1', startsAt: expect.any(Object) },
    }));
    expect(tx.formationEvent.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { campusId: 'campus-1', startsAt: expect.any(Object) },
    }));
    expect(tx.retreatAttendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', eventId: { in: [] } },
    }));
  });
});


describe('portal child tenant scoping', () => {
  it('filters parent child links by guardian and student campus', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = { guardianStudent: { findMany } } as any;

    await expect(buildChildrenPayload(tx, 'guardian-1', 'campus-1')).resolves.toEqual({ children: [] });

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { guardianId: 'guardian-1', student: { campusId: 'campus-1' } },
    }));
  });

  it('passes campus scope through every child summary builder', async () => {
    const guardianStudent = jest.fn().mockResolvedValue([{
      guardianId: 'guardian-1',
      studentId: 'student-1',
      relationship: 'MOTHER',
      student: { id: 'student-1', lrn: 'LRN-1', person: { firstName: 'A', lastName: 'Learner' } },
    }]);
    const enrollment = { findMany: jest.fn().mockResolvedValue([]) };
    const assessment = { findMany: jest.fn().mockResolvedValue([]) };
    const payment = { findMany: jest.fn().mockResolvedValue([]) };
    const tx = { guardianStudent: { findMany: guardianStudent }, enrollment, assessment, payment } as any;

    const result = await buildChildrenPayload(tx, 'guardian-1', 'campus-1');

    expect(result.children).toHaveLength(1);
    expect(enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ studentId: 'student-1', campusId: 'campus-1' }),
    }));
    expect(assessment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', student: { campusId: 'campus-1' } },
    }));
    expect(payment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', campusId: 'campus-1', student: { campusId: 'campus-1' } },
    }));
  });

  it('scopes child detail identity lookup to the active campus', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const tx = { student: { findFirst } } as any;

    await expect(buildChildDetail(tx, 'student-1', 'campus-1')).resolves.toBeNull();

    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'student-1', campusId: 'campus-1' },
    }));
  });
});
