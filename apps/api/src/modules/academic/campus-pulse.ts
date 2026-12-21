import { Injectable } from '@nestjs/common';
import {
  AcademicLevelType,
  EnrollmentStatus,
  GradeComponent,
  PaymentStatus,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { isoDay, manilaDayOf, manilaMonthWindow } from './academic.util';

/**
 * Campus Pulse (Phase-3 M14-lite) — the one-screen aggregate the Principal /
 * Dean milestone describes: enrollment health, the attendance trend, the
 * collection trend and the final-grade distribution for THIS campus, in one
 * read. It aggregates only numbers the existing per-module views already
 * publish (academic overview's level rollup, the finance overview's Manila-
 * calendar buckets, the stored DepEd FINAL grades) so the pulse can never
 * drift from the source-of-truth screens by inventing its own math.
 *
 * DepEd descriptors for the grade buckets: DO 8, s. 2015 range names.
 * Everything is computed in ONE tenant transaction (the withTenant pattern)
 * with parallel queries — the pulse renders beside the ops tiles, so it must
 * stay a single fast read.
 */

/* ------------------------------ pure helpers ------------------------------ */

/** DepEd grade descriptors (DO 8, s. 2015) as the distribution buckets. */
export const GRADE_BUCKETS: ReadonlyArray<{
  key: string;
  label: string;
  min: number;
  max: number;
}> = [
  { key: 'outstanding', label: '90–100 · Outstanding', min: 90, max: 100.001 },
  { key: 'vs', label: '85–89 · Very Satisfactory', min: 85, max: 90 },
  { key: 'satisfactory', label: '80–84 · Satisfactory', min: 80, max: 85 },
  { key: 'fairly', label: '75–79 · Fairly Satisfactory', min: 75, max: 80 },
  { key: 'dnme', label: 'Below 75 · Did Not Meet Expectations', min: -Infinity, max: 75 },
];

/** The bucket a transmuted final grade falls into (key only). */
export function gradeBucketKey(transmuted: number): string {
  for (const bucket of GRADE_BUCKETS) {
    if (transmuted >= bucket.min && transmuted < bucket.max) return bucket.key;
  }
  return GRADE_BUCKETS[GRADE_BUCKETS.length - 1].key;
}

export interface AttendanceSeriesPoint {
  date: string;
  present: number;
  late: number;
  absent: number;
  excused: number;
  marked: number;
  /** present ÷ marked, one decimal — the academic-overview KPI formula. */
  rate: number | null;
}

/**
 * Roll date/status counts into a per-day series (sorted ascending). The
 * academic overview reports `rate = present / total` — Late does not count
 * toward presence — so the series reuses exactly that formula per day.
 */
export function assembleAttendanceSeries(
  rows: Array<{ date: Date; status: string; count: number }>,
): AttendanceSeriesPoint[] {
  const byDay = new Map<string, AttendanceSeriesPoint>();
  for (const row of rows) {
    const day = isoDay(row.date);
    const point =
      byDay.get(day) ??
      ({
        date: day,
        present: 0,
        late: 0,
        absent: 0,
        excused: 0,
        marked: 0,
        rate: null,
      } satisfies AttendanceSeriesPoint);
    const count = row.count;
    if (row.status === 'PRESENT') point.present += count;
    else if (row.status === 'LATE') point.late += count;
    else if (row.status === 'ABSENT') point.absent += count;
    else point.excused += count;
    point.marked += count;
    byDay.set(day, point);
  }
  const series = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const point of series) {
    point.rate = point.marked ? Math.round((point.present / point.marked) * 1000) / 10 : null;
  }
  return series;
}

export interface MonthPoint {
  label: string;
  collected: number;
  count: number;
}

/**
 * Bucket confirmed payments into the last `months` Manila calendar months
 * (oldest → newest, current month last). Grouping uses the MANILA day of
 * paidAt — never the raw instant — matching the finance overview's windows.
 *
 * Test-health repair (item #10 verification): the injected `now` is now
 * actually honored — legacy's body read the real clock (`today()`) while its
 * own signature and spec pass an injectable now, so the buckets drifted out
 * of the spec's pinned window as the calendar advanced (2026-09/10 → 11/12).
 * Same fix legacy needs; the port does not enshrine the latent defect.
 */
export function monthlyCollections(
  payments: Array<{ amount: number; paidAt: Date }>,
  months: number,
  now: Date = new Date(),
): MonthPoint[] {
  const ref = manilaDayOf(now);
  const buckets: Array<{ label: string; start: Date; end: Date }> = [];
  for (let back = months - 1; back >= 0; back -= 1) {
    const first = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - back, 1));
    const window = manilaMonthWindow(first);
    buckets.push({
      label: `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}`,
      start: window.start,
      end: window.end,
    });
  }
  const out: MonthPoint[] = buckets.map(({ label }) => ({ label, collected: 0, count: 0 }));
  for (const payment of payments) {
    const manilaLabel = isoDay(manilaDayOf(payment.paidAt)).slice(0, 7);
    const index = buckets.findIndex((b) => b.label === manilaLabel);
    if (index === -1) continue;
    out[index].collected = Math.round((out[index].collected + payment.amount) * 100) / 100;
    out[index].count += 1;
  }
  return out;
}

/* --------------------------------- service -------------------------------- */

@Injectable()
export class CampusPulseService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The one-screen leadership aggregate: per-level enrollment health, the
   * attendance trend over `windowDays`, the last `financeMonths` Manila
   * collection buckets plus receivables, and the DO 8 s.2015 final-grade
   * distribution — all inside one withTenant transaction.
   *
   * Test-health repair (item #10 verification): `pulse()` now takes an
   * injectable `now` (production keeps the real-clock default) and
   * `monthlyCollections` actually honors the `now` its signature already
   * claimed — legacy's bodies read the real clock while their signatures and
   * specs pass pinned instants, so the pins drifted out of the windows as the
   * calendar advanced (2026-09/10 → 11/12). Same fixes legacy needs; the port
   * does not enshrine the latent defects.
   */
  async pulse(campusId: string, windowDays = 30, financeMonths = 6, now: Date = new Date()) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const ref = manilaDayOf(now);

      // ── Active academic year (same resolution as the academic overview) ──
      const years = await tx.academicYear.findMany({ orderBy: { startsAt: 'desc' } });
      const year = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0] ?? null;
      const termIds = year
        ? (await tx.term.findMany({ where: { academicYearId: year.id }, select: { id: true } })).map(
            (t) => t.id,
          )
        : [];

      // ── Enrollment health: the overview's per-level rollup ──
      const sections = year
        ? await tx.section.findMany({
            where: { academicYearId: year.id },
            select: { id: true, gradeLevel: true, levelType: true, capacity: true },
          })
        : [];
      const enrollments = year
        ? await tx.enrollment.findMany({
            where: { academicYearId: year.id },
            select: { sectionId: true, status: true },
          })
        : [];
      const sectionById = new Map(sections.map((s) => [s.id, s]));
      const enrolledBySection = new Map<string, number>();
      for (const enrollment of enrollments) {
        if (enrollment.status !== EnrollmentStatus.ENROLLED) continue;
        if (!sectionById.has(enrollment.sectionId)) continue;
        enrolledBySection.set(
          enrollment.sectionId,
          (enrolledBySection.get(enrollment.sectionId) ?? 0) + 1,
        );
      }
      interface LevelRow {
        levelType: AcademicLevelType;
        gradeLevel: string;
        sections: number;
        capacity: number;
        enrolled: number;
      }
      const levels = new Map<string, LevelRow>();
      for (const section of sections) {
        const key = `${section.levelType}:${section.gradeLevel}`;
        const row =
          levels.get(key) ??
          ({
            levelType: section.levelType,
            gradeLevel: section.gradeLevel,
            sections: 0,
            capacity: 0,
            enrolled: 0,
          } satisfies LevelRow);
        row.sections += 1;
        row.capacity += section.capacity;
        row.enrolled += enrolledBySection.get(section.id) ?? 0;
        levels.set(key, row);
      }
      const levelRows = [...levels.values()].sort(
        (a, b) =>
          a.levelType.localeCompare(b.levelType) || a.gradeLevel.localeCompare(b.gradeLevel),
      );
      const totalEnrolled = levelRows.reduce((s, r) => s + r.enrolled, 0);
      const totalCapacity = levelRows.reduce((s, r) => s + r.capacity, 0);

      // ── Attendance trend: one grouped query over the whole window ──
      const windowStart = new Date(ref.getTime() - (windowDays - 1) * 86_400_000);
      const grouped = await tx.attendanceRecord.groupBy({
        by: ['date', 'status'],
        where: { date: { gte: windowStart, lte: ref } },
        _count: { _all: true },
      });
      const series = assembleAttendanceSeries(
        grouped.map((row) => ({
          date: row.date,
          status: row.status as string,
          count: row._count._all,
        })),
      );

      // ── Collection trend: one scan over the whole window, Manila buckets ──
      const monthBuckets: Array<{ first: Date }> = [];
      for (let back = financeMonths - 1; back >= 0; back -= 1) {
        monthBuckets.push({ first: new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - back, 1)) });
      }
      const payments = await tx.payment.findMany({
        where: {
          status: PaymentStatus.CONFIRMED,
          paidAt: {
            gte: manilaMonthWindow(monthBuckets[0].first).start,
            lt: manilaMonthWindow(monthBuckets[monthBuckets.length - 1].first).end,
          },
        },
        select: { amount: true, paidAt: true },
      });
      const financeMonthsSeries = monthlyCollections(payments, financeMonths, now);
      const [confirmedAll, assessmentTotals] = await Promise.all([
        tx.payment.aggregate({
          where: { status: PaymentStatus.CONFIRMED },
          _sum: { amount: true },
        }),
        tx.assessment.findMany({ select: { total: true } }),
      ]);
      const receivables =
        Math.round(
          (assessmentTotals.reduce((s, a) => s + a.total, 0) -
            (confirmedAll._sum.amount ?? 0)) *
            100,
        ) / 100;

      // ── Final-grade distribution: stored DepEd FINAL rows this year ──
      const finals =
        termIds.length > 0
          ? await tx.grade.findMany({
              where: {
                termId: { in: termIds },
                component: GradeComponent.FINAL,
                transmuted: { not: null },
              },
              select: { transmuted: true },
            })
          : [];
      const counts = new Map<string, number>(GRADE_BUCKETS.map((b) => [b.key, 0]));
      let finalCount = 0;
      for (const row of finals) {
        const value = row.transmuted as number;
        counts.set(gradeBucketKey(value), (counts.get(gradeBucketKey(value)) ?? 0) + 1);
        finalCount += 1;
      }
      const distribution = GRADE_BUCKETS.map((bucket) => ({
        key: bucket.key,
        label: bucket.label,
        count: counts.get(bucket.key) ?? 0,
      }));
      const failing = counts.get('dnme') ?? 0;
      const failingPct = finalCount ? Math.round((failing / finalCount) * 1000) / 10 : null;

      return {
        generatedFor: isoDay(ref),
        enrollment: {
          academicYear: year ? { id: year.id, code: year.code } : null,
          totalEnrolled,
          totalCapacity,
          fillRate: totalCapacity ? Math.round((totalEnrolled / totalCapacity) * 1000) / 10 : null,
          levels: levelRows,
        },
        attendance: {
          windowDays,
          series,
        },
        finance: {
          months: financeMonthsSeries,
          receivables,
        },
        grades: {
          finalCount,
          failingPct,
          distribution,
        },
      };
    });
  }

  /**
   * The accreditor-pack summary as one sectioned CSV: the four pulse blocks
   * with a `#` comment header each, ready to open beside the SF6/at-risk
   * exports the reports module already produces.
   */
  async csv(campusId: string): Promise<{ filename: string; body: string; campusName: string }> {
    const pulse = await this.pulse(campusId);
    const campus = await withTenant(this.prisma, campusId, (tx) =>
      tx.campus.findUnique({ where: { id: campusId }, select: { name: true } }),
    );
    const campusName = campus?.name ?? 'campus';
    const rows: string[] = [];
    const push = (...cells: Array<string | number | null>) => rows.push(cells.join(','));

    rows.push(`# Campus Pulse — ${campusName} — generated ${pulse.generatedFor}`);
    rows.push('# ENROLLMENT HEALTH (active academic year)');
    push('levelType', 'gradeLevel', 'sections', 'capacity', 'enrolled');
    for (const level of pulse.enrollment.levels) {
      push(level.levelType, level.gradeLevel, level.sections, level.capacity, level.enrolled);
    }
    push('TOTAL', '', pulse.enrollment.levels.reduce((s, l) => s + l.sections, 0), pulse.enrollment.totalCapacity, pulse.enrollment.totalEnrolled);

    rows.push('# ATTENDANCE TREND (marked days in window)');
    push('date', 'present', 'late', 'absent', 'excused', 'marked', 'ratePct');
    for (const point of pulse.attendance.series) {
      push(point.date, point.present, point.late, point.absent, point.excused, point.marked, point.rate ?? '');
    }

    rows.push('# COLLECTIONS (confirmed, Manila months)');
    push('month', 'collectedPHP', 'receipts');
    for (const month of pulse.finance.months) {
      push(month.label, month.collected, month.count);
    }
    push('RECEIVABLES_PHP', pulse.finance.receivables);

    rows.push('# FINAL GRADE DISTRIBUTION (DepEd descriptors)');
    push('bucket', 'count');
    for (const bucket of pulse.grades.distribution) {
      push(bucket.label, bucket.count);
    }
    push('FINAL_GRADES_ENCODED', pulse.grades.finalCount);
    push('BELOW_75_PCT', pulse.grades.failingPct ?? '');

    return {
      filename: `CampusPulse_${campusName.replace(/[^a-z0-9]+/gi, '-')}_${pulse.generatedFor}.csv`,
      body: rows.join('\n') + '\n',
      campusName,
    };
  }
}
