import { AttendanceStatus, PaymentStatus, Prisma } from '@prisma/client';
import { manilaDayOf, manilaMonthWindow } from '../academic/academic.util';
import { gradeLoadKey, publishedGradeLoadKeys } from './grade-visibility';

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
export async function resolveStudent(tx: Tx, userId: string): Promise<ResolvedStudent | null> {
  return tx.student.findFirst({
    where: { userId },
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
export async function currentEnrollment(tx: Tx, studentId: string): Promise<CurrentEnrollment | null> {
  const rows = await tx.enrollment.findMany({
    where: { studentId },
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
    currentEnrollment(tx, student.id),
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
  const enrollment = await currentEnrollment(tx, student.id);
  if (!enrollment) return { term: null, section: null, rows: [] };

  const loads = await tx.sectionSubject.findMany({
    where: { sectionId: enrollment.section.id, term: { academicYearId: enrollment.academicYear.id } },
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

export async function buildGradesPayload(tx: Tx, studentId: string): Promise<GradesPayload> {
  const enrollments = await tx.enrollment.findMany({
    where: { studentId },
    select: { id: true },
  });
  const enrollmentIds = enrollments.map((e) => e.id);
  if (!enrollmentIds.length) return { terms: [] };

  const grades = await tx.grade.findMany({
    where: { enrollmentId: { in: enrollmentIds } },
    include: {
      subject: { select: { id: true, code: true, name: true, units: true } },
      term: { select: { id: true, code: true, type: true, startsAt: true, endsAt: true, academicYear: { select: { code: true } } } },
      enrollment: { select: { section: { select: { levelType: true } } } },
    },
  });

  // The student and parent portals share this builder, so enforce release
  // here rather than relying on client-side hiding. REVIEWED alone is not
  // publication: every component must also carry the final lock stamp.
  const loadPairByKey = new Map<string, { sectionSubjectId: string; termId: string }>();
  for (const grade of grades) {
    if (!grade.sectionSubjectId) continue;
    const key = gradeLoadKey(grade.sectionSubjectId, grade.termId);
    loadPairByKey.set(key, { sectionSubjectId: grade.sectionSubjectId, termId: grade.termId });
  }
  const loadPairs = [...loadPairByKey.values()];
  const reviews = loadPairs.length
    ? await tx.classRecordReview.findMany({
        where: {
          status: 'REVIEWED',
          reviewedAt: { not: null },
          OR: loadPairs,
        },
        select: { sectionSubjectId: true, termId: true, status: true, reviewedAt: true },
      })
    : [];
  // Evaluate the lock state against every persisted grade row in each
  // class load, not only the requesting student's enrollment. The grading
  // lock endpoint freezes the whole section/load; a student must not see
  // results merely because their own rows were locked while a classmate's
  // rows are still open.
  const publicationRows = loadPairs.length
    ? await tx.grade.findMany({
        where: { OR: loadPairs },
        select: { sectionSubjectId: true, termId: true, lockedAt: true },
      })
    : [];
  const publishedLoadKeys = publishedGradeLoadKeys(publicationRows, reviews);
  const publishedGrades = grades.filter(
    (grade) =>
      grade.sectionSubjectId &&
      publishedLoadKeys.has(gradeLoadKey(grade.sectionSubjectId, grade.termId)),
  );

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
      const finals = subjects.filter((s) => s.final != null);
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

export async function buildAttendancePayload(tx: Tx, studentId: string): Promise<AttendancePayload> {
  const enrollments = await tx.enrollment.findMany({ where: { studentId }, select: { id: true } });
  if (!enrollments.length) {
    // Month label follows the Manila calendar, not the server clock.
    const today = manilaDayOf(new Date());
    return {
      summary: { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0, rate: null, month: `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}` },
      recent: [],
    };
  }
  const records = await tx.attendanceRecord.findMany({
    where: { enrollmentId: { in: enrollments.map((e) => e.id) } },
    include: { subject: { select: { code: true, name: true } } },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: 400,
  });

  // The attendance month is the Manila calendar month containing now — on a
  // UTC host a naive local month lags Manila by 8h until 08:00 (and at every
  // month boundary stamps the wrong month for the 00:00–08:00 window).
  const today = manilaDayOf(new Date());
  const { start: monthStart } = manilaMonthWindow(today);
  const summary = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0, rate: null as number | null, month: `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}` };
  for (const r of records) {
    if (r.date >= monthStart) {
      summary[r.status] += 1;
      summary.total += 1;
    }
  }
  if (summary.total > 0) {
    summary.rate = Math.round((summary.PRESENT / summary.total) * 1000) / 10;
  }

  return {
    summary,
    recent: records.slice(0, 30).map((r) => ({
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

export async function buildFinancePayload(tx: Tx, studentId: string): Promise<FinancePayload> {
  const [assessments, payments] = await Promise.all([
    tx.assessment.findMany({
      where: { studentId },
      include: { items: { orderBy: { name: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    }),
    tx.payment.findMany({ where: { studentId }, orderBy: { paidAt: 'desc' } }),
  ]);
  // Assessment carries only academicYearId (no relation in the schema) — join AYs in code.
  const ayIds = [...new Set(assessments.map((a) => a.academicYearId))];
  const ayById = new Map(
    ayIds.length
      ? (
          await tx.academicYear.findMany({
            where: { id: { in: ayIds } },
            select: { id: true, code: true },
          })
        ).map((y) => [y.id, y])
      : [],
  );

  const confirmedTotal = payments
    .filter((p) => p.status === 'CONFIRMED')
    .reduce((sum, p) => sum + p.amount, 0);
  const assessmentTotal = assessments.reduce((sum, a) => sum + a.total, 0);

  return {
    assessmentTotal,
    paid: confirmedTotal,
    balance: Math.round((assessmentTotal - confirmedTotal) * 100) / 100,
    assessments: assessments.map((a) => {
      const paid = payments
        .filter((p) => p.assessmentId === a.id && p.status === 'CONFIRMED')
        .reduce((sum, p) => sum + p.amount, 0);
      const ay = ayById.get(a.academicYearId) ?? { id: a.academicYearId, code: '—' };
      return {
        id: a.id,
        academicYear: ay,
        total: a.total,
        paid,
        balance: Math.round((a.total - paid) * 100) / 100,
        items: a.items.map((i) => ({ id: i.id, name: i.name, amount: i.amount })),
      };
    }),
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

export async function buildFaithPayload(tx: Tx, studentId: string) {
  const [logs, sacraments] = await Promise.all([
    tx.serviceHourLog.findMany({
      where: { studentId },
      include: { reviewedBy: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }),
    tx.sacramentRecord.findMany({ where: { studentId }, orderBy: { createdAt: 'desc' } }),
  ]);

  const now = new Date();
  const eventsRaw = await Promise.all([
    tx.formationEvent.findMany({ where: { startsAt: { gte: now } }, orderBy: { startsAt: 'asc' }, take: 10 }),
    tx.formationEvent.findMany({ where: { startsAt: { lt: now } }, orderBy: { startsAt: 'desc' }, take: 5 }),
  ]);
  const events = [
    ...eventsRaw[0].map((e) => ({ ...e, upcoming: true })),
    ...eventsRaw[1].map((e) => ({ ...e, upcoming: false })),
  ];
  const myAttendance = await tx.retreatAttendance.findMany({
    where: { studentId, eventId: { in: events.map((e) => e.id) } },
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

export async function buildChildrenPayload(tx: Tx, guardianId: string) {
  const links = await tx.guardianStudent.findMany({
    where: { guardianId },
    include: { student: { select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } } } },
  });

  const children = [];
  for (const link of links) {
    const s = link.student;
    const [enrollment, finance, attendance, grades] = await Promise.all([
      currentEnrollment(tx, s.id),
      buildFinancePayload(tx, s.id),
      buildAttendancePayload(tx, s.id),
      buildGradesPayload(tx, s.id),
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
export async function buildChildDetail(tx: Tx, studentId: string) {
  const student = await tx.student.findUnique({
    where: { id: studentId },
    select: { id: true, lrn: true, campusId: true, person: { select: { firstName: true, lastName: true } } },
  });
  if (!student) return null;
  const [profile, grades, attendance, finance] = await Promise.all([
    buildStudentProfile(tx, student),
    buildGradesPayload(tx, studentId),
    buildAttendancePayload(tx, studentId),
    buildFinancePayload(tx, studentId),
  ]);
  return { ...profile, grades, attendance, finance };
}
