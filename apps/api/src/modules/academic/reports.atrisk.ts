import { AttendanceStatus, EnrollmentStatus, GradeComponent, Prisma } from '@prisma/client';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { manilaMonthWindow, today } from './academic.util';

/**
 * Track C C-b — the registrar/principal at-risk watchlist (early warning),
 * item #13 of the SFC-CSR parity workplan. Ported legacy-verbatim from
 * apps/api/src/modules/academic/reports.atrisk.ts.
 *
 * One section, one term, two signals:
 *  - GRADES: a Grade FINAL row whose transmuted value sits below the DepEd
 *    passing mark (75) — the subject the learner is actually failing.
 *  - ATTENDANCE: the month-window rate below the 85% early-warning line, on
 *    the SAME percent scale this repo's portal ships (0–100, one decimal).
 *
 * The term basis is honest: the section's latest LOCKED term (any Grade row
 * with lockedAt) when one exists, else the latest term that has grades at
 * all, else the section's latest teaching term — and the report says which
 * kind of data it is judging. A query `termId` override is honored, but the
 * basis is still computed from the rows so an override can never upgrade
 * ungraded data to 'locked'.
 *
 * Everything runs inside withTenant() like every other academic read.
 */

/** DepEd passing mark — strictly below this fails. */
export const AT_RISK_GRADE_MARK = 75;

/**
 * Early-warning attendance line — strictly below this flags ATTENDANCE.
 *
 * SCALE: the rate lives on the portal's NATIVE percent scale (0–100, one
 * decimal — e.g. 66.7), so this threshold is 85 (not 0.85) and the card, the
 * CSV and the portal all read one scale with no conversion anywhere.
 */
export const AT_RISK_ATTENDANCE_THRESHOLD = 85;

/** One failed learning area, as the watchlist and CSV print it. */
export interface AtRiskGradeFlag {
  subjectCode: string;
  subjectName: string;
  final: number;
}

export interface AtRiskAttendance {
  /** The month-window rate on the percent scale (one decimal). Null when no attendance basis. */
  rate: number | null;
  /** ABSENT rows in that window; null when the learner has no attendance rows at all. */
  absences: number | null;
}

export type AtRiskReason = 'GRADES' | 'ATTENDANCE';

/** One learner row — the FROZEN Track C C-b wire shape. */
export interface AtRiskRow {
  studentId: string;
  name: string;
  lrn: string | null;
  gradeLevel: string;
  gradeFlags: AtRiskGradeFlag[];
  attendance: AtRiskAttendance | null;
  reasons: AtRiskReason[];
}

/** The FROZEN response shape of GET /v1/academic/at-risk. */
export interface AtRiskReport {
  sectionId: string;
  termId: string | null;
  basis: 'locked' | 'current';
  rows: AtRiskRow[];
}

/** The labels the CSV header needs beyond the JSON rows (one builder, two renderers). */
export interface AtRiskContext {
  report: AtRiskReport;
  sectionName: string;
  gradeLevel: string;
  termCode: string | null;
  basis: 'locked' | 'current';
  school: { name: string; code: string };
}

/**
 * Most-severe first: more failing subjects, then the lower attendance rate
 * (no attendance data sorts last — it is the weakest signal), then name for
 * a deterministic, testable order.
 */
export function compareAtRiskRows(a: AtRiskRow, b: AtRiskRow): number {
  if (b.gradeFlags.length !== a.gradeFlags.length) {
    return b.gradeFlags.length - a.gradeFlags.length;
  }
  const rateA = a.attendance?.rate ?? Number.POSITIVE_INFINITY;
  const rateB = b.attendance?.rate ?? Number.POSITIVE_INFINITY;
  if (rateA !== rateB) return rateA - rateB;
  return a.name.localeCompare(b.name);
}

/** The counts one learner's windowed attendance summarizes to, plus the rate. */
export interface AttendanceWindowCounts {
  PRESENT: number;
  LATE: number;
  ABSENT: number;
  EXCUSED: number;
  total: number;
  /** PRESENT over every non-EXCUSED row — null when nothing is countable. */
  ratio: number | null;
}

/**
 * THE one window-rate basis: count a learner's rows from monthStart on, then
 * rate = PRESENT / (total − EXCUSED). EXCUSED rows are excluded from the
 * denominator on purpose — an excused absence is not an absence for the
 * rate, and the 85% early-warning line judges this same ratio, so the
 * registrar card, the CSV and any portal payload that adopts this helper can
 * never disagree.
 *
 * NAMED FOLLOW-UP: portal-data.ts's buildAttendancePayload still computes
 * its rate as PRESENT / total (EXCUSED folded into the denominator) — a
 * divergence from legacy discovered during this port. Aligning it to THIS
 * summarizer is the follow-up so one formula serves both surfaces.
 */
export function summarizeAttendanceWindow(
  records: Array<{ status: AttendanceStatus; date: Date }>,
  monthStart: Date,
): AttendanceWindowCounts {
  const counts = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0 };
  for (const r of records) {
    if (r.date >= monthStart) {
      counts[r.status] += 1;
      counts.total += 1;
    }
  }
  const counted = counts.total - counts.EXCUSED;
  return { ...counts, ratio: counted > 0 ? counts.PRESENT / counted : null };
}

type Tx = Prisma.TransactionClient;

interface TermLite {
  id: string;
  code: string;
  startsAt: Date;
  endsAt: Date;
}

/** Latest term by start (then end) — the same recency rule pickActiveTerm encodes. */
function latestTerm(terms: TermLite[]): TermLite | null {
  return (
    [...terms].sort(
      (a, b) =>
        b.startsAt.getTime() - a.startsAt.getTime() || b.endsAt.getTime() - a.endsAt.getTime(),
    )[0] ?? null
  );
}

/**
 * 'LastName, FirstName MiddleName' — the roster form DepEd forms print.
 * Byte-identical to reports.service.ts's private rosterName: duplicated here
 * deliberately (that file is 1,200+ lines, and reproducing it to export one
 * word is not worth its re-review; consolidation is the named follow-up if a
 * third caller appears).
 */
function rosterName(person: {
  firstName: string;
  lastName: string;
  middleName: string | null;
}): string {
  return [person.lastName, person.firstName, person.middleName].filter(Boolean).join(', ');
}

@Injectable()
export class AtRiskService {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /v1/academic/at-risk — the frozen JSON shape. */
  report(campusId: string, sectionId: string, termId?: string): Promise<AtRiskReport> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const built = await this.build(tx, sectionId, termId);
      return built.report;
    });
  }

  /** GET /v1/academic/at-risk.csv — the same rows plus the labels the header prints. */
  csv(campusId: string, sectionId: string, termId?: string): Promise<AtRiskContext> {
    return withTenant(this.prisma, campusId, (tx) => this.build(tx, sectionId, termId));
  }

  /**
   * One read used by both renderers (the one-builder-per-report rule the SF
   * forms and the finance aging report follow). Call order inside the tx is
   * deterministic — section, enrollments, term basis, FINAL grades, month
   * attendance.
   */
  private async build(tx: Tx, sectionId: string, termIdOverride?: string): Promise<AtRiskContext> {
    const section = await tx.section.findUnique({
      where: { id: sectionId },
      select: {
        id: true,
        name: true,
        gradeLevel: true,
        campus: { select: { name: true, slug: true } },
      },
    });
    if (!section) throw new NotFoundException('Section not found');

    const enrollments = await tx.enrollment.findMany({
      where: { sectionId: section.id, status: EnrollmentStatus.ENROLLED },
      select: {
        id: true,
        student: {
          select: {
            id: true,
            lrn: true,
            person: { select: { firstName: true, lastName: true, middleName: true } },
          },
        },
      },
    });
    enrollments.sort((a, b) =>
      `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
        `${b.student.person.lastName} ${b.student.person.firstName}`,
      ),
    );
    const enrollmentIds = enrollments.map((enrollment) => enrollment.id);

    // ---- term basis -----------------------------------------------------
    let basis: 'locked' | 'current' = 'current';
    let term: TermLite | null = null;

    if (termIdOverride) {
      const overridden = await tx.term.findUnique({
        where: { id: termIdOverride },
        select: { id: true, code: true, startsAt: true, endsAt: true },
      });
      if (!overridden) throw new NotFoundException('Term not found');
      term = overridden;
      // The override picks the term, never the honesty flag: 'locked' only
      // when THIS section's grades in THAT term were actually locked.
      const lockedInTerm = enrollmentIds.length
        ? await tx.grade.findFirst({
            where: {
              enrollmentId: { in: enrollmentIds },
              termId: overridden.id,
              lockedAt: { not: null },
            },
            select: { id: true },
          })
        : null;
      basis = lockedInTerm ? 'locked' : 'current';
    } else if (enrollmentIds.length) {
      const lockedTerms = await tx.grade.findMany({
        where: { enrollmentId: { in: enrollmentIds }, lockedAt: { not: null } },
        select: { term: { select: { id: true, code: true, startsAt: true, endsAt: true } } },
        distinct: ['termId'],
      });
      const locked = latestTerm(lockedTerms.map((row) => row.term));
      if (locked) {
        term = locked;
        basis = 'locked';
      } else {
        const gradedTerms = await tx.grade.findMany({
          where: { enrollmentId: { in: enrollmentIds } },
          select: { term: { select: { id: true, code: true, startsAt: true, endsAt: true } } },
          distinct: ['termId'],
        });
        term =
          latestTerm(gradedTerms.map((row) => row.term)) ??
          // No grades at all: fall back to the section's latest published
          // teaching term so attendance-only sections still report (an empty
          // section with no loads reports termId null — honest, not invented).
          (
            await tx.sectionSubject.findFirst({
              where: { sectionId: section.id },
              orderBy: { term: { startsAt: 'desc' } },
              select: { term: { select: { id: true, code: true, startsAt: true, endsAt: true } } },
            })
          )?.term ??
          null;
      }
    }

    // ---- GRADES signal: FINAL transmuted below the passing mark ----------
    const flagsByEnrollment = new Map<string, AtRiskGradeFlag[]>();
    if (enrollmentIds.length && term) {
      const finals = await tx.grade.findMany({
        where: {
          enrollmentId: { in: enrollmentIds },
          termId: term.id,
          component: GradeComponent.FINAL,
        },
        select: {
          enrollmentId: true,
          transmuted: true,
          subject: { select: { code: true, name: true } },
        },
      });
      for (const grade of finals) {
        if (grade.transmuted === null || grade.transmuted >= AT_RISK_GRADE_MARK) continue;
        const flags = flagsByEnrollment.get(grade.enrollmentId) ?? [];
        flags.push({
          subjectCode: grade.subject.code,
          subjectName: grade.subject.name,
          final: grade.transmuted,
        });
        flagsByEnrollment.set(grade.enrollmentId, flags);
      }
    }

    // ---- ATTENDANCE signal: the month-window rate ------------------------
    const monthStart = manilaMonthWindow(today()).start;
    const attendanceByEnrollment = new Map<string, AtRiskAttendance>();
    if (enrollmentIds.length) {
      const records = await tx.attendanceRecord.findMany({
        where: { enrollmentId: { in: enrollmentIds }, date: { gte: monthStart } },
        select: { enrollmentId: true, status: true, date: true },
      });
      const byEnrollment = new Map<string, Array<{ status: AttendanceStatus; date: Date }>>();
      for (const record of records) {
        const rows = byEnrollment.get(record.enrollmentId) ?? [];
        rows.push({ status: record.status, date: record.date });
        byEnrollment.set(record.enrollmentId, rows);
      }
      for (const [enrollmentId, rows] of byEnrollment) {
        const windowed = summarizeAttendanceWindow(rows, monthStart);
        attendanceByEnrollment.set(enrollmentId, {
          // The shared percent figure: ratio with the portal's own
          // Math.round(ratio * 1000) / 10 rounding — no second scale, no
          // second rounding anywhere.
          rate: windowed.ratio === null ? null : Math.round(windowed.ratio * 1000) / 10,
          absences: windowed.ABSENT,
        });
      }
    }

    // ---- rows: flagged learners only, most-severe first ------------------
    const rows: AtRiskRow[] = [];
    for (const enrollment of enrollments) {
      const gradeFlags = (flagsByEnrollment.get(enrollment.id) ?? []).sort(
        (a, b) =>
          a.subjectCode.localeCompare(b.subjectCode) || a.subjectName.localeCompare(b.subjectName),
      );
      const attendance = attendanceByEnrollment.get(enrollment.id) ?? null;
      const reasons: AtRiskReason[] = [];
      if (gradeFlags.length > 0) reasons.push('GRADES');
      // rate is on the percent scale — compare against 85 directly.
      if (
        attendance?.rate !== null &&
        attendance?.rate !== undefined &&
        attendance.rate < AT_RISK_ATTENDANCE_THRESHOLD
      ) {
        reasons.push('ATTENDANCE');
      }
      if (reasons.length === 0) continue;
      rows.push({
        studentId: enrollment.student.id,
        name: rosterName(enrollment.student.person),
        lrn: enrollment.student.lrn,
        gradeLevel: section.gradeLevel,
        gradeFlags,
        attendance,
        reasons,
      });
    }
    rows.sort(compareAtRiskRows);

    return {
      report: { sectionId: section.id, termId: term?.id ?? null, basis, rows },
      sectionName: section.name,
      gradeLevel: section.gradeLevel,
      termCode: term?.code ?? null,
      basis,
      school: { name: section.campus.name, code: section.campus.slug },
    };
  }
}
