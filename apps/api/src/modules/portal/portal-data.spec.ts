import { buildAttendancePayload, buildGradesPayload, currentEnrollment } from './portal-data';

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

    const payload = await buildGradesPayload(tx, 'student-1');

    expect(payload.terms).toEqual([]);
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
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

    const payload = await buildGradesPayload(tx, 'student-1');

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

    const payload = await buildGradesPayload(tx, 'student-1');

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

    const payload = await buildGradesPayload(tx, 'student-1');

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

    const payload = await buildGradesPayload(tx, 'student-1');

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

    const payload = await buildGradesPayload(tx, 'student-1');

    expect(payload.terms).toEqual([]);
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [{ sectionId: 'sec-1', termId: 'term-q1' }] },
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

    const payload = await buildGradesPayload(tx, 'student-1');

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

    await expect(currentEnrollment(tx, 'student-1')).resolves.toEqual(active);
    expect(tx.enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', status: 'ENROLLED' },
    }));
  });

  it('returns null when the learner has no active enrollment', async () => {
    const tx = { enrollment: { findMany: jest.fn().mockResolvedValue([]) } } as any;

    await expect(currentEnrollment(tx, 'student-1')).resolves.toBeNull();
    expect(tx.enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { studentId: 'student-1', status: 'ENROLLED' },
    }));
  });
});


describe('buildAttendancePayload monthly summary', () => {
  it('counts the complete Manila month independently of the recent activity limit', async () => {
    const monthRows = [
      ...Array.from({ length: 405 }, () => ({ status: 'PRESENT' })),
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

    const payload = await buildAttendancePayload(tx, 'student-1');

    expect(payload.summary.total).toBe(406);
    expect(payload.summary.PRESENT).toBe(405);
    expect(payload.summary.ABSENT).toBe(1);
    expect(payload.recent).toHaveLength(30);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        enrollmentId: { in: ['enr-1'] },
        date: expect.objectContaining({ gte: expect.any(Date), lt: expect.any(Date) }),
      }),
      select: { status: true },
    }));
    expect(findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      take: 30,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }));
  });
});
