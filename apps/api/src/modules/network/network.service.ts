import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  AcademicLevelType,
  AttendanceStatus,
  EnrollmentStatus,
  GradeComponent,
  PaymentStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser } from '../auth/jwt-auth.guard';
import {
  attendanceAtRisk,
  atRiskStudentIds,
  attendanceRatePct,
  CampusMetrics,
  pct,
  resolveActiveYear,
  networkTotals,
} from './network.metrics';

/**
 * The network dashboard (Grok H8): the per-campus numbers a super admin reads
 * side by side — seat fill, collection rate, attendance rate, at-risk learners
 * — plus one org-level totals row.
 *
 * TENANCY
 * Every campus's figures are computed after setting app.tenant_id to that
 * campus on the same transaction that locks and validates the network caller.
 * This keeps the caller's organization authorization stable for the entire
 * report and preserves RLS isolation. Campus reads are sequential because
 * tenant GUC changes share one transaction connection; each campus still uses
 * a fixed handful of grouped queries, never one query per student or section.
 *
 * WHICH CAMPUSES
 * The caller's own organization's campuses when the account carries one
 * (SUPER_ADMIN is org-bound in the seed), otherwise every campus — matching
 * how the audit feed resolves network scope.
 *
 * AT-RISK FORMULA — see network.metrics.ts (the module header documents it):
 * ≥1 FINAL grade with transmuted < 75 in the active year, OR a last-30-day
 * attendance rate below 75% over at least 3 marks. The union is deduplicated
 * per student.
 */
@Injectable()
export class NetworkService {
  constructor(private readonly prisma: PrismaService) {}

  /** How far back the attendance leg looks. */
  private static readonly ATTENDANCE_WINDOW_DAYS = 30;

  async summary(caller: AuthUser): Promise<{
    generatedAt: string;
    campuses: CampusMetrics[];
    totals: CampusMetrics;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const actors = await tx.$queryRaw<Array<{
        role: string; campusId: string | null; organizationId: string | null;
        active: boolean; sessionGeneration: number;
      }>>`
        SELECT "role", "campusId", "organizationId", "active", "sessionGeneration"
          FROM "User" WHERE "id" = ${caller.sub} FOR SHARE
      `;
      const actor = actors[0];
      if (!actor || !actor.active || actor.role !== caller.role || actor.campusId !== null ||
          (caller.sessionGeneration !== undefined && actor.sessionGeneration !== caller.sessionGeneration)) {
        throw new ForbiddenException('Your account permissions changed. Refresh and try again.');
      }
      if (actor.role !== Role.SUPER_ADMIN && actor.role !== Role.HR_OFFICER) {
        throw new ForbiddenException('Network dashboard access is no longer available to this account.');
      }
      if (!actor.organizationId) {
        throw new ForbiddenException('Your network account is not assigned to an organization.');
      }
      const campuses = await tx.campus.findMany({
        where: { organizationId: actor.organizationId },
        select: { id: true, name: true, slug: true, levelTypes: true },
        orderBy: { name: 'asc' },
      });
      const rows: CampusMetrics[] = [];
      for (const campus of campuses) rows.push(await this.campusMetrics(tx, campus));
      return { generatedAt: new Date().toISOString(), campuses: rows, totals: networkTotals(rows) };
    });
  }

  /** One campus's dashboard row — a fixed set of grouped queries, no loops. */
  private async campusMetrics(
    tx: Prisma.TransactionClient,
    campus: { id: string; name: string; slug: string; levelTypes: AcademicLevelType[] },
  ): Promise<CampusMetrics> {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${campus.id}, true)`;
      const now = new Date();
      const years = await tx.academicYear.findMany({
        select: { id: true, code: true, startsAt: true, endsAt: true },
        orderBy: { startsAt: 'asc' },
      });
      const ay = resolveActiveYear(years, now);
      if (!ay) {
        // A campus without an academic year has no enrollment/finance window to
        // measure — honest zeros rather than all-time figures under a "current" label.
        return {
          id: campus.id,
          name: campus.name,
          slug: campus.slug as string,
          levelTypes: campus.levelTypes,
          academicYear: null,
          enrolled: 0,
          capacity: 0,
          fillPct: 0,
          assessedTotal: 0,
          collectedTotal: 0,
          collectionRatePct: 0,
          attendanceMarks: 0,
          attendanceRatePct: null,
          atRiskCount: 0,
        };
      }

      const since = new Date(now.getTime() - NetworkService.ATTENDANCE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      // @db.Date columns round-trip as UTC midnight; `lte ay.endsAt` would drop a
      // same-day timestamp, so the upper bound is midnight AFTER the last day.
      const ayEndExclusive = new Date(ay.endsAt.getTime() + 24 * 60 * 60 * 1000);

      const [
        capacityAgg,
        enrolled,
        assessedAgg,
        collectedAgg,
        attendanceMarks,
        attendancePresentish,
        failingFinals,
        marksPerEnrollment,
        presentishPerEnrollment,
        enrollments,
      ] = await Promise.all([
        tx.section.aggregate({
          _sum: { capacity: true },
          where: { academicYearId: ay.id },
        }),
        tx.enrollment.count({
          where: { academicYearId: ay.id, status: EnrollmentStatus.ENROLLED },
        }),
        tx.assessmentItem.aggregate({
          _sum: { amount: true },
          where: { assessment: { academicYearId: ay.id } },
        }),
        // CONFIRMED only: REFUNDED and VOIDED are excluded by construction —
        // a refund that still counted as collected would double the money.
        tx.payment.aggregate({
          _sum: { amount: true },
          where: {
            status: PaymentStatus.CONFIRMED,
            paidAt: { gte: ay.startsAt, lt: ayEndExclusive },
          },
        }),
        tx.attendanceRecord.count({ where: { date: { gte: since } } }),
        tx.attendanceRecord.count({
          where: { date: { gte: since }, status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] } },
        }),
        // Grade leg: FINAL rows below the 75 passing mark. College rows carry
        // the 1.00–5.00 scale in rawScore and no transmuted percentage, so
        // they never match — see the formula note in network.metrics.ts.
        tx.grade.findMany({
          where: {
            component: GradeComponent.FINAL,
            term: { academicYearId: ay.id },
            transmuted: { lt: 75 },
          },
          select: { enrollmentId: true },
        }),
        tx.attendanceRecord.groupBy({
          by: ['enrollmentId'],
          where: { date: { gte: since } },
          _count: { _all: true },
        }),
        tx.attendanceRecord.groupBy({
          by: ['enrollmentId'],
          where: { date: { gte: since }, status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] } },
          _count: { _all: true },
        }),
        tx.enrollment.findMany({
          where: { academicYearId: ay.id },
          select: { id: true, studentId: true },
        }),
      ]);

      const enrollmentStudent = new Map(enrollments.map((e) => [e.id, e.studentId]));
      const marksMap = new Map(marksPerEnrollment.map((r) => [r.enrollmentId, r._count._all]));
      const presentishMap = new Map(presentishPerEnrollment.map((r) => [r.enrollmentId, r._count._all]));

      const gradeFlagged = failingFinals
        .map((row) => enrollmentStudent.get(row.enrollmentId))
        .filter((id): id is string => Boolean(id));
      const attendanceFlagged = attendanceAtRisk(marksMap, presentishMap, enrollmentStudent);

      const assessedTotal = assessedAgg._sum.amount ?? 0;
      const collectedTotal = collectedAgg._sum.amount ?? 0;

      return {
        id: campus.id,
        name: campus.name,
        slug: campus.slug as string,
        levelTypes: campus.levelTypes,
        academicYear: { id: ay.id, code: ay.code },
        enrolled,
        capacity: capacityAgg._sum.capacity ?? 0,
        fillPct: pct(enrolled, capacityAgg._sum.capacity ?? 0),
        assessedTotal,
        collectedTotal,
        collectionRatePct: pct(collectedTotal, assessedTotal),
        attendanceMarks: attendanceMarks,
        attendanceRatePct: attendanceRatePct(attendancePresentish, attendanceMarks),
        atRiskCount: atRiskStudentIds(gradeFlagged, attendanceFlagged).size,
      };
  }
}
