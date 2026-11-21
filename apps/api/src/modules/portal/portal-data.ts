import { AttendanceStatus, PaymentStatus, Prisma } from '@prisma/client';
import { manilaDayOf, manilaMonthWindow } from '../academic/academic.util';
import { applyLegacyPaymentsToStatementItems, ownedAllocationAmounts, remainingPaymentCredit } from '../finance/finance.allocations';

type Tx = Prisma.TransactionClient;

/**
 * Payload builders for the student/parent self-service portal. Every function
 * here expects to run inside a withTenant() transaction (RLS applies).
 */

export interface ResolvedStudent {
  id: string;
  lrn: string | null;
  campusId: string;
  person: { firstName: string; lastName: string };
}

/** Resolve the caller's Student record via Student.userId = JWT sub. */
export async function resolveStudent(tx: Tx, userId: string, campusId: string): Promise<ResolvedStudent | null> {
  return tx.student.findFirst({
    where: { userId, campusId },
    select: { id: true, lrn: true, campusId: true, person: { select: { firstName: true, lastName: true } } },
  });
}

export interface CurrentEnrollment {
  id: string;
  status: string;
  section: { id: string; name: string; gradeLevel: string; levelType: string; program: string | null };
  academicYear: { id: string; code: string; startsAt: Date; endsAt: Date };
}

/** Latest enrollment of a student (ordered by AY start), with section + AY. */
export async function currentEnrollment(tx: Tx, studentId: string, campusId: string): Promise<CurrentEnrollment | null> {
  const rows = await tx.enrollment.findMany({
    // Schedule/profile "current enrollment" must never select a withdrawn,
    // transferred, completed, or otherwise inactive historical row merely
    // because its academic year sorts newest.
    where: { studentId, campusId, status: 'ENROLLED', student: { campusId }, section: { campusId }, academicYear: { campusId } },
    select: {
      id: true,
      status: true,
      section: { select: { id: true, name: true, gradeLevel: true, levelType: true, program: true } },
      academicYear: { select: { id: true, code: true, startsAt: true, endsAt: true } },
    },
  });
  rows.sort((a, b) => b.academicYear.startsAt.getTime() - a.academicYear.startsAt.getTime());
  return rows[0] ?? null;
}

/* ------------------------------- /portal/me ------------------------------- */

export async function buildStudentProfile(tx: Tx, student: ResolvedStudent) {
  const [campus, enrollment] = await Promise.all([
    tx.campus.findUnique({ where: { id: student.campusId }, select: { id: true, name: true } }),
    currentEnrollment(tx, student.id, student.campusId),
  ]);
  return {
    student: {
      id: student.id,
      lrn: student.lrn,
      firstName: student.person.firstName,
      lastName: student.person.lastName,
      campus: campus ?? null,
      enrollment: enrollment
        ? {
            id: enrollment.id,
            status: enrollment.status,
            section: {
              name: enrollment.section.name,
              gradeLevel: enrollment.section.gradeLevel,
              levelType: enrollment.section.levelType,
              program: enrollment.section.program,
            },
            academicYear: { id: enrollment.academicYear.id, code: enrollment.academicYear.code },
          }
        : null,
    },
  };
}

/* ----------------------------- /me/schedule ------------------------------- */

export async function buildSchedulePayload(tx: Tx, student: ResolvedStudent) {
  const enrollment = await currentEnrollment(tx, student.id, student.campusId);
  if (!enrollment) return { term: null, section: null, rows: [] };

  const loads = await tx.sectionSubject.findMany({
    where: { campusId: student.campusId, sectionId: enrollment.section.id, term: { campusId: student.campusId, academicYearId: enrollment.academicYear.id } },
    include: {
      subject: { select: { code: true, name: true } },
      faculty: { select: { name: true } },
      term: { select: { id: true, code: true, type: true, startsAt: true, endsAt: true } },
    },
  });
  if (!loads.length) return { term: null, section: null, rows: [] };

  // Active term = the term containing today (among terms with loads), else the
  // latest such term — keeps Basic Ed on its quarter and College on its semester.
  const byId = new Map<string, (typeof loads)[number]['term']>();
  for (const l of loads) byId.set(l.term.id, l.term);
  const candidates = [...byId.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const now = new Date();
  const active =
    candidates.find((t) => now >= t.startsAt && now <= t.endsAt) ?? candidates[candidates.length - 1];

  const rows = loads
    .filter((l) => l.termId === active.id)
    .map((l) => ({
      id: l.id,
      code: l.subject.code,
      subject: l.subject.name,
      facultyName: l.faculty?.name ?? null,
      schedule: l.schedule,
    }));
  return {
    term: { id: active.id, code: active.code, type: active.type },
    section: { name: enrollment.section.name, gradeLevel: enrollment.section.gradeLevel },
    rows,
  };
}

/* ------------------------------- /me/grades -------------------------------- */

export interface GradesPayload {
  terms: Array<{
    id: string;
    code: string;
    type: string;
    academicYearCode: string;
    startsAt: string;
    endsAt: string;
    subjects: Array<{
      subjectId: string;
      code: string;
      name: string;
      units: number | null;
      levelType: string;
      components: Array<{ component: string; rawScore: number | null; baseScore: number | null; transmuted: number | null; remarks: string | null }>;
      final: number | null;
    }>;
    gwa: number | null;
  }>;
}

export async function buildGradesPayload(tx: Tx, studentId: string, campusId: string): Promise<GradesPayload> {
  const enrollments = await tx.enrollment.findMany({
    where: { studentId, campusId, student: { campusId }, section: { campusId } },
    select: { id: true },
  });
  const enrollmentIds = enrollments.map((e) => e.id);
  if (!enrollmentIds.length) return { terms: [] };

  const grades = await tx.grade.findMany({
    where: {
      campusId,
      enrollmentId: { in: enrollmentIds },
      enrollment: { campusId, studentId, student: { campusId }, section: { campusId } },
      subject: { campusId },
      term: { campusId },
    },
    include: {
      subject: {
        select: {
          id: true, code: true, name: true, units: true, parentSubjectId: true,
          components: { select: { id: true } },
          parentSubject: { select: { id: true, components: { select: { id: true } } } },
        },
      },
      term: { select: { id: true, code: true, type: true, startsAt: true, endsAt: true, academicYear: { select: { id: true, code: true } } } },
      enrollment: { select: { academicYearId: true, section: { select: { id: true, levelType: true, academicYearId: true } } } },
    },
  });

  // Student and parent portals are publication surfaces, not teacher workspaces.
  // A finalized-but-unreviewed record stays private until leadership signs it
  // off. Match SF9/SF10 exactly: REVIEWED is the publication authority; a
  // lock stamp alone must never bypass a missing or stale approval record.
  const loadIds = [...new Set(grades.map((grade) => grade.sectionSubjectId).filter((id): id is string => Boolean(id)))];
  const termIds = [...new Set(grades.map((grade) => grade.termId))];
  const reviews = loadIds.length && termIds.length
    ? await tx.classRecordReview.findMany({
        where: { campusId, sectionSubjectId: { in: loadIds }, termId: { in: termIds } },
        select: { sectionSubjectId: true, termId: true, status: true },
      })
    : [];
  const publishedReviews = new Set(
    reviews
      .filter((review) => review.status === 'REVIEWED')
      .map((review) => `${review.sectionSubjectId}:${review.termId}`),
  );
  const mapehApproval = new Map<string, boolean>();
  const mapehLoadBySubject = new Map<string, Map<string, string>>();
  const mapehFamilyRows = grades.filter(
    (grade) => grade.subject.components.length > 0 || Boolean(grade.subject.parentSubject?.components.length),
  );
  for (const grade of mapehFamilyRows) {
    const componentIds = (
      grade.subject.components.length > 0
        ? grade.subject.components
        : grade.subject.parentSubject?.components ?? []
    ).map((component) => component.id).sort();
    const key = `${grade.enrollment.section.id}:${grade.termId}:${componentIds.join(',')}`;
    if (mapehApproval.has(key)) continue;
    const componentLoads = await tx.sectionSubject.findMany({
      where: { campusId, sectionId: grade.enrollment.section.id, termId: grade.termId, subjectId: { in: componentIds } },
      select: { id: true, subjectId: true },
    });
    const componentLoadBySubject = new Map(componentLoads.map((load) => [load.subjectId, load.id]));
    mapehLoadBySubject.set(key, componentLoadBySubject);
    const allComponentsHaveLoads = componentIds.length > 0 && componentIds.every((id) => componentLoadBySubject.has(id));
    const componentLoadIds = componentLoads.map((load) => load.id);
    const componentReviews = componentLoadIds.length
      ? await tx.classRecordReview.findMany({
          where: { campusId, sectionSubjectId: { in: componentLoadIds }, termId: grade.termId, status: 'REVIEWED' },
          select: { sectionSubjectId: true },
        })
      : [];
    const reviewedLoadIds = new Set(componentReviews.map((review) => review.sectionSubjectId));
    mapehApproval.set(key, allComponentsHaveLoads && componentIds.every((subjectId) => {
      const loadId = componentLoadBySubject.get(subjectId);
      return Boolean(loadId && reviewedLoadIds.has(loadId));
    }));
  }
  // A review is meaningful only for the load that belongs to this
  // enrollment's section and the grade's term. Do not let a malformed or
  // legacy cross-section sectionSubjectId make another class's approval
  // publish this learner's grade.
  const ordinaryGradeScopes = new Map<string, { sectionId: string; termId: string }>();
  for (const grade of grades) {
    if (grade.subject.components.length > 0 || grade.subject.parentSubject?.components.length) continue;
    const sectionId = grade.enrollment.section.id;
    ordinaryGradeScopes.set(`${sectionId}:${grade.termId}`, { sectionId, termId: grade.termId });
  }
  const ordinaryLoads = ordinaryGradeScopes.size
    ? await tx.sectionSubject.findMany({
        where: {
          campusId,
          OR: [...ordinaryGradeScopes.values()].map(({ sectionId, termId }) => ({ sectionId, termId })),
        },
        select: { id: true, sectionId: true, termId: true },
      })
    : [];
  const validOrdinaryLoadKeys = new Set(ordinaryLoads.map((load) => `${load.sectionId}:${load.termId}:${load.id}`));

  const publishedGrades = grades.filter((grade) => {
    // A grade's term must belong to the same academic year as both its
    // enrollment and section. Legacy/malformed cross-year rows must not leak
    // into a student's official history, even when the load was reviewed.
    const enrollmentYearId = grade.enrollment.academicYearId;
    const sectionYearId = grade.enrollment.section.academicYearId;
    const termYearId = grade.term.academicYear?.id;
    if (
      (enrollmentYearId && termYearId && enrollmentYearId !== termYearId) ||
      (sectionYearId && termYearId && sectionYearId !== termYearId)
    ) return false;
    if (grade.subject.components.length > 0 || grade.subject.parentSubject?.components.length) {
      const componentIds = (
        grade.subject.components.length > 0
          ? grade.subject.components
          : grade.subject.parentSubject?.components ?? []
      ).map((component) => component.id).sort();
      const key = `${grade.enrollment.section.id}:${grade.termId}:${componentIds.join(',')}`;
      // Keep the MAPEH parent and all component subjects private as one
      // publication unit. Also verify the grade row points to a load in this
      // exact family: a reviewed family must not authorize a forged/legacy
      // grade row attached to an unrelated section load.
      const loadBySubject = mapehLoadBySubject.get(key);
      const expectedLoadId = loadBySubject?.get(grade.subjectId);
      const isParentAggregate = grade.subject.components.length > 0;
      const belongsToFamily = isParentAggregate
        ? Boolean(grade.sectionSubjectId && [...(loadBySubject?.values() ?? [])].includes(grade.sectionSubjectId))
        : Boolean(expectedLoadId && grade.sectionSubjectId === expectedLoadId);
      return mapehApproval.get(key) === true && belongsToFamily;
    }
    return Boolean(
      grade.sectionSubjectId &&
      validOrdinaryLoadKeys.has(`${grade.enrollment.section.id}:${grade.termId}:${grade.sectionSubjectId}`) &&
      publishedReviews.has(`${grade.sectionSubjectId}:${grade.termId}`),
    );
  });

  interface SubjectRow {
    subjectId: string;
    code: string;
    name: string;
    units: number | null;
    levelType: string;
    components: Array<{ component: string; rawScore: number | null; baseScore: number | null; transmuted: number | null; remarks: string | null }>;
    final: number | null;
  }
  interface TermRow {
    id: string;
    code: string;
    type: string;
    academicYearCode: string;
    startsAt: Date;
    endsAt: Date;
    subjects: Map<string, SubjectRow>;
  }

  const terms = new Map<string, TermRow>();
  for (const g of publishedGrades) {
    let term = terms.get(g.termId);
    if (!term) {
      term = {
        id: g.term.id,
        code: g.term.code,
        type: g.term.type,
        academicYearCode: g.term.academicYear.code,
        startsAt: g.term.startsAt,
        endsAt: g.term.endsAt,
        subjects: new Map(),
      };
      terms.set(g.termId, term);
    }
    let row = term.subjects.get(g.subjectId);
    if (!row) {
      row = {
        subjectId: g.subjectId,
        code: g.subject.code,
        name: g.subject.name,
        units: g.subject.units,
        levelType: g.enrollment.section.levelType,
        components: [],
        final: null,
      };
      term.subjects.set(g.subjectId, row);
    }
    row.components.push({
      component: g.component,
      rawScore: g.rawScore,
      baseScore: g.baseScore,
      transmuted: g.transmuted,
      remarks: g.remarks,
    });
    if (g.component === 'FINAL') {
      row.final = g.transmuted ?? (g.baseScore ? ((g.rawScore ?? 0) / g.baseScore) * 100 : null);
    }
  }

  const out = [...terms.values()]
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((term) => {
      const subjects = [...term.subjects.values()].sort((a, b) => a.code.localeCompare(b.code));
      const parentByComponent = new Map(
        publishedGrades
          .filter((grade) => grade.termId === term.id && grade.subject.parentSubjectId)
          .map((grade) => [grade.subjectId, grade.subject.parentSubjectId as string]),
      );
      // MAPEH is one learning area in the SF9 and portal GWA. Component
      // rows remain visible for detail, but must never become separate GWA
      // entries — even if a legacy/incomplete reviewed record lacks the parent
      // aggregate. In that case MAPEH contributes no GWA value, matching SF9.
      const finals = subjects.filter((subject) => {
        if (subject.final == null || parentByComponent.has(subject.subjectId)) return false;
        return true;
      });
      let gwa: number | null = null;
      if (finals.length) {
        const college = finals.every((s) => s.units != null && s.units > 0);
        if (college) {
          const unitSum = finals.reduce((sum, s) => sum + (s.units ?? 0), 0);
          gwa = finals.reduce((sum, s) => sum + (s.final ?? 0) * (s.units ?? 0), 0) / unitSum;
        } else {
          gwa = finals.reduce((sum, s) => sum + (s.final ?? 0), 0) / finals.length;
        }
        gwa = Math.round(gwa * 100) / 100;
      }
      return {
        id: term.id,
        code: term.code,
        type: term.type,
        academicYearCode: term.academicYearCode,
        startsAt: term.startsAt.toISOString(),
        endsAt: term.endsAt.toISOString(),
        subjects,
        gwa,
      };
    });
  return { terms: out };
}

/* ----------------------------- /me/attendance ------------------------------ */

export interface AttendancePayload {
  summary: {
    PRESENT: number;
    LATE: number;
    ABSENT: number;
    EXCUSED: number;
    total: number;
    rate: number | null;
    month: string;
  };
  recent: Array<{
    id: string;
    date: string;
    subjectCode: string | null;
    subjectName: string | null;
    status: AttendanceStatus;
    note: string | null;
  }>;
}

export async function buildAttendancePayload(tx: Tx, studentId: string, campusId: string): Promise<AttendancePayload> {
  const enrollments = await tx.enrollment.findMany({ where: { studentId, campusId, student: { campusId }, section: { campusId } }, select: { id: true } });
  if (!enrollments.length) {
    // Month label follows the Manila calendar, not the server clock.
    const today = manilaDayOf(new Date());
    return {
      summary: { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0, rate: null, month: `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}` },
      recent: [],
    };
  }
  // The attendance month is the Manila calendar month containing now — on a
  // UTC host a naive local month lags Manila by 8h until 08:00 (and at every
  // month boundary stamps the wrong month for the 00:00–08:00 window).
  const today = manilaDayOf(new Date());
  const { start: monthStart, end: monthEnd } = manilaMonthWindow(today);
  // Keep the monthly aggregate independent from the bounded recent-activity
  // list. A busy learner can have more than 400 records in one month; deriving
  // the summary from a capped history silently undercounts attendance.
  const [monthRecords, records] = await Promise.all([
    tx.attendanceRecord.findMany({
      where: {
        campusId,
        enrollmentId: { in: enrollments.map((e) => e.id) },
        enrollment: { campusId, studentId, student: { campusId }, section: { campusId } },
        loadId: null, // Daily attendance summary is homeroom-only; subject marks remain in recent activity.
        date: { gte: monthStart, lt: monthEnd },
      },
      select: { status: true },
    }),
    tx.attendanceRecord.findMany({
      where: {
        campusId,
        enrollmentId: { in: enrollments.map((e) => e.id) },
        enrollment: { campusId, studentId, student: { campusId }, section: { campusId } },
      },
      include: { subject: { select: { code: true, name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 30,
    }),
  ]);
  const summary = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0, rate: null as number | null, month: `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}` };
  for (const record of monthRecords) {
    summary[record.status] += 1;
    summary.total += 1;
  }
  if (summary.total > 0) {
    summary.rate = Math.round(((summary.PRESENT + summary.LATE) / summary.total) * 1000) / 10;
  }

  return {
    summary,
    recent: records.map((r) => ({
      id: r.id,
      date: r.date.toISOString(),
      subjectCode: r.subject?.code ?? null,
      subjectName: r.subject?.name ?? null,
      status: r.status,
      note: r.note,
    })),
  };
}

/* ------------------------------ /me/finance -------------------------------- */

export interface FinancePayload {
  assessmentTotal: number;
  paid: number;
  balance: number;
  assessments: Array<{
    id: string;
    academicYear: { id: string; code: string };
    total: number;
    paid: number;
    balance: number;
    items: Array<{ id: string; name: string; amount: number }>;
  }>;
  payments: Array<{
    id: string;
    orNumber: string;
    amount: number;
    method: string;
    status: PaymentStatus;
    reference: string | null;
    note: string | null;
    paidAt: string;
  }>;
}

export async function buildFinancePayload(tx: Tx, studentId: string, campusId: string): Promise<FinancePayload> {
  const [assessments, payments] = await Promise.all([
    tx.assessment.findMany({
      where: { studentId, campusId, student: { campusId } },
      include: { items: { orderBy: { name: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    }),
    tx.payment.findMany({
      where: { studentId, campusId, student: { campusId } },
      include: {
        allocations: {
          where: { campusId, assessmentItem: { assessment: { campusId, studentId } } },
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
      orderBy: { paidAt: 'desc' },
    }),
  ]);
  // Assessment carries only academicYearId (no relation in the schema) — join AYs in code.
  const ayIds = [...new Set(assessments.map((a) => a.academicYearId))];
  const ayById = new Map(
    ayIds.length
      ? (
          await tx.academicYear.findMany({
            where: { id: { in: ayIds }, campusId },
            select: { id: true, code: true },
          })
        ).map((y) => [y.id, y])
      : [],
  );

  // Match the canonical finance statement: reserve persisted allocation
  // coverage first, then reconstruct legacy confirmed receipt credit that has
  // no allocation rows. Otherwise the family portal can show a larger balance
  // than the finance desk for the exact same student ledger.
  const statementItems = [...assessments]
    .sort((a, b) =>
      new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime() ||
      a.id.localeCompare(b.id),
    )
    .flatMap((assessment) =>
      [...assessment.items]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((item) => ({
          id: item.id,
          assessmentId: assessment.id,
          name: item.name,
          amount: item.amount,
        })),
    );
  const studentAssessmentIds = new Set(assessments.map((assessment) => assessment.id));
  const confirmedCoverage = new Map<string, number>();
  for (const payment of payments) {
    if (payment.status !== 'CONFIRMED') continue;
    for (const allocation of payment.allocations) {
      const assessmentId = allocation.assessmentItem.assessmentId;
      if (!studentAssessmentIds.has(assessmentId)) continue;
      confirmedCoverage.set(
        allocation.assessmentItemId,
        Math.round(((confirmedCoverage.get(allocation.assessmentItemId) ?? 0) + allocation.amount) * 100) / 100,
      );
    }
  }
  const legacyAttribution = applyLegacyPaymentsToStatementItems(
    statementItems,
    confirmedCoverage,
    payments
      .filter((payment) => payment.status === 'CONFIRMED')
      .map((payment) => ({
        id: payment.id,
        assessmentId: payment.assessmentId,
        amount: remainingPaymentCredit(
          payment.amount,
          ownedAllocationAmounts(payment.allocations, studentId),
        ),
        paidAt: payment.paidAt,
      }))
      .filter((payment) => payment.amount > 0.000001),
  );
  const paidByAssessment = new Map<string, number>();
  for (const item of statementItems) {
    paidByAssessment.set(
      item.assessmentId,
      Math.round(((paidByAssessment.get(item.assessmentId) ?? 0) + (legacyAttribution.coverage.get(item.id) ?? 0)) * 100) / 100,
    );
  }

  const confirmedTotal = payments
    .filter((p) => p.status === 'CONFIRMED')
    .reduce((sum, p) => sum + p.amount, 0);
  const assessmentTotal = assessments.reduce((sum, a) => sum + a.total, 0);
  const assessmentRows = assessments.map((a) => {
    const paid = Math.round((paidByAssessment.get(a.id) ?? 0) * 100) / 100;
    const ay = ayById.get(a.academicYearId) ?? { id: a.academicYearId, code: '—' };
    return {
      id: a.id,
      academicYear: ay,
      total: a.total,
      paid,
      balance: Math.max(0, Math.round((a.total - paid) * 100) / 100),
      items: a.items.map((i) => ({ id: i.id, name: i.name, amount: i.amount })),
    };
  });

  return {
    assessmentTotal,
    paid: confirmedTotal,
    // Unallocated overpayments remain account credit; they must not create a
    // negative amount due.
    balance: Math.round(assessmentRows.reduce((sum, a) => sum + a.balance, 0) * 100) / 100,
    assessments: assessmentRows,
    payments: payments.map((p) => ({
      id: p.id,
      orNumber: p.orNumber,
      amount: p.amount,
      method: p.method,
      status: p.status,
      reference: p.reference,
      note: p.note,
      paidAt: p.paidAt.toISOString(),
    })),
  };
}

/* ------------------------------- /me/faith --------------------------------- */

export async function buildFaithPayload(tx: Tx, studentId: string, campusId: string) {
  const [logs, sacraments] = await Promise.all([
    tx.serviceHourLog.findMany({
      where: { studentId, campusId },
      include: { reviewedBy: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }),
    tx.sacramentRecord.findMany({ where: { studentId, campusId }, orderBy: { createdAt: 'desc' } }),
  ]);

  const now = new Date();
  const eventsRaw = await Promise.all([
    tx.formationEvent.findMany({ where: { campusId, startsAt: { gte: now } }, orderBy: { startsAt: 'asc' }, take: 10 }),
    tx.formationEvent.findMany({ where: { campusId, startsAt: { lt: now } }, orderBy: { startsAt: 'desc' }, take: 5 }),
  ]);
  const events = [
    ...eventsRaw[0].map((e) => ({ ...e, upcoming: true })),
    ...eventsRaw[1].map((e) => ({ ...e, upcoming: false })),
  ];
  const myAttendance = await tx.retreatAttendance.findMany({
    where: { studentId, campusId, eventId: { in: events.map((e) => e.id) } },
    select: { eventId: true, attended: true },
  });
  const attendedByEvent = new Map(myAttendance.map((a) => [a.eventId, a.attended]));

  return {
    serviceHours: {
      approved: logs.filter((l) => l.status === 'APPROVED').reduce((sum, l) => sum + l.hours, 0),
      pending: logs.filter((l) => l.status === 'PENDING').reduce((sum, l) => sum + l.hours, 0),
    },
    logs: logs.map((l) => ({
      id: l.id,
      date: l.date.toISOString(),
      hours: l.hours,
      description: l.description,
      status: l.status,
      reviewNote: l.reviewNote,
      reviewedByName: l.reviewedBy?.name ?? null,
    })),
    sacraments: sacraments.map((s) => ({
      id: s.id,
      type: s.type,
      churchName: s.churchName,
      date: s.date?.toISOString() ?? null,
      officiant: s.officiant,
      notes: s.notes,
    })),
    events: events.map((e) => ({
      id: e.id,
      title: e.title,
      kind: e.kind,
      startsAt: e.startsAt.toISOString(),
      endsAt: e.endsAt?.toISOString() ?? null,
      location: e.location,
      description: e.description,
      upcoming: e.upcoming,
      attended: attendedByEvent.get(e.id) ?? null,
    })),
  };
}

/* ----------------------------- /portal/children ---------------------------- */

export async function buildChildrenPayload(tx: Tx, guardianId: string, campusId: string) {
  const links = await tx.guardianStudent.findMany({
    where: { guardianId, student: { campusId } },
    include: { student: { select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } } } },
  });

  const children = [];
  for (const link of links) {
    const s = link.student;
    const [enrollment, finance, attendance, grades] = await Promise.all([
      currentEnrollment(tx, s.id, campusId),
      buildFinancePayload(tx, s.id, campusId),
      buildAttendancePayload(tx, s.id, campusId),
      buildGradesPayload(tx, s.id, campusId),
    ]);
    const latestTerm = grades.terms[grades.terms.length - 1] ?? null;
    children.push({
      id: s.id,
      firstName: s.person.firstName,
      lastName: s.person.lastName,
      lrn: s.lrn,
      relationship: link.relationship,
      section: enrollment?.section.name ?? null,
      gradeLevel: enrollment?.section.gradeLevel ?? null,
      levelType: enrollment?.section.levelType ?? null,
      program: enrollment?.section.program ?? null,
      academicYearCode: enrollment?.academicYear.code ?? null,
      assessmentTotal: finance.assessmentTotal,
      paid: finance.paid,
      balance: finance.balance,
      attendanceRate: attendance.summary.total > 0 ? attendance.summary.rate : null,
      gwa: latestTerm?.gwa ?? null,
    });
  }
  return { children };
}

/** Child detail = profile + grades + attendance + finance (same shapes as /me). */
export async function buildChildDetail(tx: Tx, studentId: string, campusId: string) {
  const student = await tx.student.findFirst({
    where: { id: studentId, campusId },
    select: { id: true, lrn: true, campusId: true, person: { select: { firstName: true, lastName: true } } },
  });
  if (!student) return null;
  const [profile, grades, attendance, finance] = await Promise.all([
    buildStudentProfile(tx, student),
    buildGradesPayload(tx, studentId, campusId),
    buildAttendancePayload(tx, studentId, campusId),
    buildFinancePayload(tx, studentId, campusId),
  ]);
  return { ...profile, grades, attendance, finance };
}
