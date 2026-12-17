import { Injectable } from '@nestjs/common';
import {
  AcademicLevelType,
  AttendanceStatus,
  PaymentStatus,
  Role,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { mapWithConcurrency } from '../../common/map-with-concurrency';
import { AuthUser } from '../auth/jwt-auth.guard';
import { attendanceRatePct, resolveActiveYear } from './network.metrics';

/**
 * ROADMAP §5.5 — the SUPER_ADMIN cross-campus OPERATIONS overview.
 *
 * A sibling of GET /network/summary (the Grok H8 dashboard: seat fill /
 * collection rate / 30-day attendance / at-risk). This one answers the ops
 * question — people, this week's attendance, money still owed, money in this
 * month, and how much unread inbox each campus is carrying — in ONE response
 * the comparison table can render without the boss switching campus-by-campus.
 *
 * TENANCY — RLS IS NEVER BYPASSED (docs/04 §2):
 *   Campus, Student, User, AttendanceRecord, AssessmentItem, Payment and
 *   Notification are tenant tables. Every per-campus figure is computed inside
 *   withTenant(campusId, …) — a transaction that sets app.tenant_id so the
 *   PostgreSQL RLS policies scope each statement to that campus. There is
 *   deliberately NO tenant-less aggregate: the same queries run PER CAMPUS and
 *   merged in application code is the sanctioned network shape (the
 *   announcement fan-out and the digest both work exactly this way). The ONLY
 *   tenant-less read is the campus LIST itself — Campus is the tenant unit
 *   (no campusId of its own), the same read the network summary and the audit
 *   feed already make.
 *
 * BOUNDED PARALLELISM — the fan-out pool pattern (mapWithConcurrency, 4
 * lanes): each lane holds one pooled connection while its short transaction
 * runs; 4 concurrent short transactions stays inside Neon's pool. A campus
 * whose leg fails is REPORTED, not fatal: its row comes back with ok:false
 * and the error message, the totals simply exclude it, and the response still
 * returns 200 — one sick campus must not blind the whole network view.
 *
 * CACHE — in-memory 60s per serverless instance (the OTA manifest cache
 * pattern): the six metric families per campus cost a fixed handful of
 * grouped queries each, and a boss refreshing across several tabs should not
 * re-pay the full fan-out every time. The response carries an honest
 * cacheAgeSeconds so the UI can label exactly how stale the numbers are.
 * Keyed by organization scope so a multi-org deployment never shows one org's
 * campuses to another's super admin.
 *
 * PORT NOTE (SFC-CSR parity, item #9): legacy also filtered the campus list
 * with `status: { not: ARCHIVED }` — a CampusStatus column this repo's schema
 * does not have. Here every campus is in service by construction (the tenancy
 * module creates active campuses; there is no archived state to exclude), so
 * the filter and its import are dropped and the list is the plain
 * organization-scoped read.
 */

/** How long a response may be re-served from memory before recomputing. */
export const NETWORK_OVERVIEW_TTL_MS = 60_000;

/** Bounded lanes — same pool size as the announcement network fan-out. */
const LANES = 4;

/** How far back "this week's" attendance leg looks. */
const ATTENDANCE_WEEK_DAYS = 7;

export interface NetworkOverviewCampusRow {
  id: string;
  name: string;
  slug: string;
  levelTypes: AcademicLevelType[];
  /** false → this campus's leg failed; metrics below are meaningless. */
  ok: boolean;
  /** Present only when ok is false — the short reason the leg failed. */
  error?: string;
  activeStudents: number;
  facultyCount: number;
  /** present+late over the last 7 days, null when the campus recorded no marks. */
  attendanceWeekRatePct: number | null;
  /** Marks behind the rate — lets the totals row weigh honestly. */
  attendanceWeekMarks: number;
  /** Assessed (active AY) minus CONFIRMED collections (active AY), floored at 0. */
  outstandingFeesTotal: number;
  /** CONFIRMED payments with paidAt in the current calendar month. */
  collectedThisMonthTotal: number;
  unreadNotifications: number;
}

export interface NetworkOverviewTotals {
  activeStudents: number;
  facultyCount: number;
  attendanceWeekRatePct: number | null;
  outstandingFeesTotal: number;
  collectedThisMonthTotal: number;
  unreadNotifications: number;
}

export interface NetworkOverviewResponse {
  generatedAt: string;
  /** Seconds since the numbers were computed (0 on a fresh compute). */
  cacheAgeSeconds: number;
  /** True when served from the 60s in-memory cache. */
  cached: boolean;
  campuses: NetworkOverviewCampusRow[];
  /** Sums over the ok rows only — a failed campus is never silently zeroed in. */
  totals: NetworkOverviewTotals;
  campusesErrored: number;
}

interface CacheEntry {
  at: number;
  response: NetworkOverviewResponse;
}

/** Two-decimal money — Float sums pick up binary dust. */
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

@Injectable()
export class NetworkOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  /** Per-instance cache keyed by organization scope. */
  private cache = new Map<string, CacheEntry>();

  async overview(caller: AuthUser): Promise<NetworkOverviewResponse> {
    // Scope key: the caller's organization (SUPER_ADMIN is org-bound in the
    // seed, the same rule the network summary applies) or the whole table.
    const me = await this.prisma.user.findUnique({
      where: { id: caller.sub },
      select: { organizationId: true },
    });
    const scopeKey = me?.organizationId ?? '*';

    const hit = this.cache.get(scopeKey);
    if (hit && Date.now() - hit.at < NETWORK_OVERVIEW_TTL_MS) {
      return {
        ...hit.response,
        cacheAgeSeconds: Math.max(0, Math.round((Date.now() - hit.at) / 1000)),
        cached: true,
      };
    }

    // The campus list itself: Campus is the tenant unit — network-wide by
    // construction. (Legacy also excluded ARCHIVED campuses here; this repo's
    // Campus has no status column, so the organization scope is the whole
    // filter — see the port note above.)
    const campuses = await this.prisma.campus.findMany({
      where: me?.organizationId ? { organizationId: me.organizationId } : {},
      select: { id: true, name: true, slug: true, levelTypes: true },
      orderBy: { name: 'asc' },
    });

    const rows = await mapWithConcurrency(campuses, LANES, async (campus) => {
      try {
        return await this.campusMetrics(campus);
      } catch (error) {
        // Per-campus tolerance (the fan-out precedent): report, never throw —
        // one broken campus must not fail the whole overview.
        console.warn(`[network-overview] campus leg failed for ${campus.id}`, error);
        return {
          id: campus.id,
          name: campus.name,
          slug: campus.slug as string,
          levelTypes: campus.levelTypes,
          ok: false,
          error: error instanceof Error ? error.message : 'metrics unavailable',
          activeStudents: 0,
          facultyCount: 0,
          attendanceWeekRatePct: null,
          attendanceWeekMarks: 0,
          outstandingFeesTotal: 0,
          collectedThisMonthTotal: 0,
          unreadNotifications: 0,
        } satisfies NetworkOverviewCampusRow;
      }
    });

    const okRows = rows.filter((r) => r.ok);
    const markWeight = okRows.reduce((sum, r) => sum + r.attendanceWeekMarks, 0);
    const totals: NetworkOverviewTotals = {
      activeStudents: okRows.reduce((s, r) => s + r.activeStudents, 0),
      facultyCount: okRows.reduce((s, r) => s + r.facultyCount, 0),
      // Marks-weighted mean of the campuses that have marks — a campus with
      // one recorded mark does not drag the network figure like a plain mean
      // would, and a week with no marks anywhere stays honestly null.
      attendanceWeekRatePct:
        markWeight === 0
          ? null
          : Math.round(
              (okRows.reduce(
                (s, r) => s + (r.attendanceWeekRatePct ?? 0) * r.attendanceWeekMarks,
                0,
              ) /
                markWeight) *
                10,
            ) / 10,
      outstandingFeesTotal: round2(okRows.reduce((s, r) => s + r.outstandingFeesTotal, 0)),
      collectedThisMonthTotal: round2(
        okRows.reduce((s, r) => s + r.collectedThisMonthTotal, 0),
      ),
      unreadNotifications: okRows.reduce((s, r) => s + r.unreadNotifications, 0),
    };

    const response: NetworkOverviewResponse = {
      generatedAt: new Date().toISOString(),
      cacheAgeSeconds: 0,
      cached: false,
      campuses: rows,
      totals,
      campusesErrored: rows.length - okRows.length,
    };
    this.cache.set(scopeKey, { at: Date.now(), response });
    return response;
  }

  /**
   * One campus's row — computed entirely inside the campus's RLS tenant
   * session. A fixed set of grouped/aggregate queries, never a loop over
   * students: the same cost shape the network summary and digest pay.
   */
  private async campusMetrics(campus: {
    id: string;
    name: string;
    slug: string;
    levelTypes: AcademicLevelType[];
  }): Promise<NetworkOverviewCampusRow> {
    return withTenant(this.prisma, campus.id, async (tx) => {
      const now = new Date();
      const weekSince = new Date(now.getTime() - ATTENDANCE_WEEK_DAYS * 24 * 60 * 60 * 1000);
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

      // The active academic year drives the fees window (same rule as the
      // network summary — no AY means no honest fee figures, zeros it is).
      const years = await tx.academicYear.findMany({
        select: { id: true, code: true, startsAt: true, endsAt: true },
        orderBy: { startsAt: 'asc' },
      });
      const ay = resolveActiveYear(years, now);
      const ayEndExclusive = ay ? new Date(ay.endsAt.getTime() + 24 * 60 * 60 * 1000) : null;

      const [
        activeStudents,
        facultyCount,
        weekMarks,
        weekPresentish,
        assessedAgg,
        collectedAyAgg,
        collectedMonthAgg,
        unreadNotifications,
      ] = await Promise.all([
        tx.student.count({ where: { status: 'ACTIVE' } }),
        // Teaching staff actually on duty — the same 'active' flag the
        // account deactivation uses. RLS already confines User to this campus.
        tx.user.count({ where: { role: Role.FACULTY, active: true } }),
        tx.attendanceRecord.count({ where: { date: { gte: weekSince } } }),
        tx.attendanceRecord.count({
          where: {
            date: { gte: weekSince },
            status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
          },
        }),
        // Outstanding = assessed in the active AY minus CONFIRMED money in the
        // same window — the CONFIRMED-only rule every balance in the codebase
        // leans on (finance.rules.ts); REFUNDED/VOIDED never count as paid.
        ay
          ? tx.assessmentItem.aggregate({
              _sum: { amount: true },
              where: { assessment: { academicYearId: ay.id } },
            })
          : null,
        ay
          ? tx.payment.aggregate({
              _sum: { amount: true },
              where: {
                status: PaymentStatus.CONFIRMED,
                paidAt: { gte: ay.startsAt, lt: ayEndExclusive as Date },
              },
            })
          : null,
        tx.payment.aggregate({
          _sum: { amount: true },
          where: { status: PaymentStatus.CONFIRMED, paidAt: { gte: monthStart } },
        }),
        tx.notification.count({ where: { readAt: null } }),
      ]);

      const assessedTotal = assessedAgg?._sum.amount ?? 0;
      const collectedAy = collectedAyAgg?._sum.amount ?? 0;

      return {
        id: campus.id,
        name: campus.name,
        slug: campus.slug as string,
        levelTypes: campus.levelTypes,
        ok: true,
        activeStudents,
        facultyCount,
        attendanceWeekRatePct: attendanceRatePct(weekPresentish, weekMarks),
        attendanceWeekMarks: weekMarks,
        // Floor at 0: advance/credit money can tip the raw difference negative,
        // and a negative "outstanding" would read as a debt the school owes.
        outstandingFeesTotal: round2(Math.max(0, assessedTotal - collectedAy)),
        collectedThisMonthTotal: round2(collectedMonthAgg._sum.amount ?? 0),
        unreadNotifications,
      };
    });
  }
}
