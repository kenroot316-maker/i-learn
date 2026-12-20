import { Injectable, NotFoundException } from '@nestjs/common';
import { AdmissionWindowStatus, EnrollmentPeriodStatus, MediaKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { MEDIA_TOKEN_TTL_SECONDS, signMediaToken } from '../media/media-signing';

type Tx = Prisma.TransactionClient;

/**
 * The public (no-account) enrollment surface: what the /enroll network landing
 * and the per-campus enroll page read. Ported from the legacy Wave 6 domain
 * (work plan #4), adapted to i-learn:
 *
 * HOW TENANCY WORKS HERE — Campus carries no RLS (the same property that lets
 * an anonymous family resolve an admission code), so the slug list resolves
 * outside any tenant; every campus-scoped read (periods, windows, requirements,
 * fees, enrollment counts) then runs inside withTenant for the resolved campus.
 * A client-supplied campusId is never accepted — slug in, campus resolved
 * server-side.
 *
 * NO ORACLE — an unknown slug raises the SAME 404 body as the admissions
 * public surface (`Not found`), so the endpoint cannot be used to enumerate
 * slugs: a miss looks identical to a campus that has not published a page.
 *
 * NO APPLICANT PII — only campus marketing facts, open-season state,
 * requirement LABELS, fee amounts, and enrollment headcounts. Never names,
 * application codes, or contact data of families.
 *
 * ADAPTATIONS vs the legacy build (deliberate, recorded):
 *   - No Campus.status filter: i-learn has no campus lifecycle, so every
 *     campus in the org is published — "not enrolling right now" is honest
 *     card copy, not a 404.
 *   - The active academic year follows i-learn's convention (the year whose
 *     [startsAt, endsAt] window contains `now`, else the latest by startsAt)
 *     — i-learn's AcademicYear has no isActive column.
 */
@Injectable()
export class EnrollmentPublicService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every campus with its open-season state — the /enroll landing's card grid.
   * Campuses with no open period still appear: "not enrolling right now" is
   * honest card copy, not a 404.
   */
  async campuses() {
    const campuses = await this.prisma.campus.findMany({
      select: {
        id: true,
        slug: true,
        name: true,
        address: true,
        city: true,
        phone: true,
        email: true,
        levelTypes: true,
        admissionCode: true,
      },
      orderBy: { name: 'asc' },
    });

    const cards = await Promise.all(
      campuses.map(async (campus) => {
        // One tenant tx per campus: the open state AND the hero asset lookup
        // (MediaAsset is RLS-scoped, so the read must happen inside).
        const { openPeriod, openWindows, heroUrl } = await withTenant(this.prisma, campus.id, async (tx) => ({
          ...(await this.openState(tx, campus.id)),
          heroUrl: await this.heroUrl(tx, campus.id),
        }));
        return {
          slug: campus.slug,
          name: campus.name,
          address: campus.address,
          city: campus.city,
          phone: campus.phone,
          email: campus.email,
          levelTypes: campus.levelTypes,
          openPeriod: openPeriod
            ? {
                name: openPeriod.name,
                closesAt: openPeriod.closesAt,
                acceptingNew: openPeriod.acceptingNew,
                acceptingReturning: openPeriod.acceptingReturning,
              }
            : null,
          openWindows: openWindows.map((window) => ({
            name: window.name,
            closesAt: window.closesAt,
            levelTypes: window.levelTypes,
          })),
          heroUrl,
        };
      }),
    );
    return cards;
  }

  /**
   * One campus's full public enroll payload: marketing facts + hero art, the
   * OPEN season (server-evaluated dates), currently-open admission windows,
   * a deduped requirements checklist preview, the fee summary, and seat stats
   * for the campus's current academic year.
   */
  async campusBySlug(slug: string) {
    const campus = await this.prisma.campus.findFirst({
      where: { slug },
      select: {
        id: true,
        slug: true,
        name: true,
        address: true,
        city: true,
        phone: true,
        email: true,
        levelTypes: true,
        admissionCode: true,
      },
    });
    if (!campus) this.notFound();

    return withTenant(this.prisma, campus.id, async (tx) => {
      const { openPeriod, openWindows, windowBlurb } = await this.openState(tx, campus.id, true);

      // Requirements preview: every checklist line of any OPEN admission
      // window, deduped by stable code — labels and modes only.
      const openWindowIds = (
        await tx.admissionWindow.findMany({
          where: { campusId: campus.id, status: AdmissionWindowStatus.OPEN },
          select: { id: true },
          orderBy: { opensAt: 'desc' },
        })
      ).map((row) => row.id);
      const requirementRows = openWindowIds.length
        ? await tx.admissionRequirement.findMany({
            where: { campusId: campus.id, windowId: { in: openWindowIds } },
            orderBy: [{ order: 'asc' }, { code: 'asc' }],
          })
        : [];
      const seenCodes = new Set<string>();
      const requirements = requirementRows
        .filter((row) => {
          if (seenCodes.has(row.code)) return false;
          seenCodes.add(row.code);
          return true;
        })
        .map((row) => ({
          code: row.code,
          label: row.label,
          mode: row.mode,
          applicantTypes: row.applicantTypes,
        }));

      const fees = await tx.feeItem.findMany({
        where: { campusId: campus.id, active: true },
        select: { name: true, amount: true, category: true, gradeLevel: true },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      });

      // i-learn's active-year convention: the year containing `now`, else the
      // latest by start — the same fallback academic.service uses.
      const now = new Date();
      const years = await tx.academicYear.findMany({
        where: { campusId: campus.id },
        select: { id: true, code: true, startsAt: true, endsAt: true },
        orderBy: { startsAt: 'desc' },
      });
      const academicYear =
        years.find((year) => now >= year.startsAt && now <= year.endsAt) ?? years[0] ?? null;

      const [sectionCount, seatSum, filled] = await Promise.all([
        academicYear
          ? tx.section.count({ where: { campusId: campus.id, academicYearId: academicYear.id } })
          : Promise.resolve(0),
        academicYear
          ? tx.section.aggregate({
              where: { campusId: campus.id, academicYearId: academicYear.id },
              _sum: { capacity: true },
            })
          : Promise.resolve({ _sum: { capacity: null } }),
        academicYear
          ? tx.enrollment.count({
              where: {
                campusId: campus.id,
                academicYearId: academicYear.id,
                status: 'ENROLLED',
              },
            })
          : Promise.resolve(0),
      ]);

      return {
        slug: campus.slug,
        name: campus.name,
        address: campus.address,
        city: campus.city,
        phone: campus.phone,
        email: campus.email,
        levelTypes: campus.levelTypes,
        admissionCode: campus.admissionCode,
        openPeriod: openPeriod
          ? {
              name: openPeriod.name,
              opensAt: openPeriod.opensAt,
              closesAt: openPeriod.closesAt,
              acceptingNew: openPeriod.acceptingNew,
              acceptingReturning: openPeriod.acceptingReturning,
              levelTypes: openPeriod.levelTypes,
              gradeLevels: openPeriod.gradeLevels,
            }
          : null,
        openWindows: openWindows.map((window) => ({
          name: window.name,
          opensAt: window.opensAt,
          closesAt: window.closesAt,
          levelTypes: window.levelTypes,
        })),
        // The OPEN windows' blurb, when one carries it — rendered as text by
        // the campus page, never as HTML (same rule the apply landing runs).
        windowBlurb,
        requirements,
        fees,
        stats: {
          sections: academicYear ? sectionCount : null,
          seats: academicYear ? (seatSum._sum.capacity ?? 0) : null,
          filled: academicYear ? filled : null,
          academicYear: academicYear ? academicYear.code : null,
        },
        heroUrl: await this.heroUrl(tx, campus.id),
      };
    });
  }

  /* -------------------------------- helpers -------------------------------- */

  /**
   * The open-state pair, dates evaluated SERVER-SIDE (a phone with a wrong
   * clock must not see an open season the server will refuse): openPeriod is
   * the status-OPEN season whose window covers `now` (soonest to close wins),
   * openWindows the admission windows likewise.
   */
  private async openState(
    tx: Tx,
    campusId: string,
    withBlurb = false,
  ) {
    const now = new Date();
    const periods = await tx.enrollmentPeriod.findMany({
      where: { campusId, status: EnrollmentPeriodStatus.OPEN },
      orderBy: { closesAt: 'asc' },
    });
    const openPeriod = periods.find(
      (period) => period.opensAt <= now && period.closesAt >= now,
    );

    const windows = await tx.admissionWindow.findMany({
      where: { campusId, status: AdmissionWindowStatus.OPEN },
      orderBy: { closesAt: 'asc' },
    });
    const openWindows = windows.filter(
      (window) => window.opensAt <= now && window.closesAt >= now,
    );

    const windowBlurb = withBlurb
      ? (openWindows.find((window) => window.blurb)?.blurb ?? null)
      : undefined;

    return { openPeriod: openPeriod ?? null, openWindows, windowBlurb };
  }

  /**
   * The campus hero art, if a CAMPUS_HERO MediaAsset exists. Runs INSIDE the
   * tenant transaction (MediaAsset is RLS-scoped). The URL is signed and
   * short-TTL and rides the admissions public documents route — the same
   * serving path a window banner uses, so the /enroll page's <img> can load it
   * directly without minting anything.
   */
  private async heroUrl(tx: Tx, campusId: string): Promise<string | null> {
    const asset = await tx.mediaAsset.findFirst({
      where: { campusId, kind: MediaKind.CAMPUS_HERO },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });
    if (!asset) return null;
    const token = signMediaToken({ assetId: asset.id, campusId }, MEDIA_TOKEN_TTL_SECONDS);
    return `/v1/admissions/public/documents/${asset.id}?token=${encodeURIComponent(token)}`;
  }

  /** ONE message for every miss — identical body to the admissions 404. */
  private notFound(): never {
    throw new NotFoundException('Not found');
  }
}
