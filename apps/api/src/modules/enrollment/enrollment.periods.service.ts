import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdmissionStatus, EnrollmentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { isoDay } from '../academic/academic.util';
import {
  CreateEnrollmentPeriodDto,
  MasterlistQueryDto,
  PromoteDto,
  UpdateEnrollmentPeriodDto,
} from './enrollment.dto';
import {
  gradeOrder,
  isNextGradeError,
  nextGradeLevel,
  PromoteSection,
  pickBalancedSection,
  withPlannedPicks,
} from './enrollment.promote';

type Tx = Prisma.TransactionClient;

/** Hard cap for the masterlist CSV export — a spreadsheet, not a dump. */
const MASTERLIST_EXPORT_LIMIT = 5000;

/** Every application status the intake funnel counts, in pipeline order. */
const FUNNEL_STATUSES: AdmissionStatus[] = [
  AdmissionStatus.DRAFT,
  AdmissionStatus.SUBMITTED,
  AdmissionStatus.UNDER_REVIEW,
  AdmissionStatus.NEEDS_DOCUMENTS,
  AdmissionStatus.EXAM_SCHEDULED,
  AdmissionStatus.WAITLISTED,
  AdmissionStatus.APPROVED,
  AdmissionStatus.REJECTED,
  AdmissionStatus.ENROLLED,
  AdmissionStatus.WITHDRAWN,
  AdmissionStatus.EXPIRED,
];

const SEX_MALE = /^M/i;
const SEX_FEMALE = /^F/i;

interface SectionAggregate {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  capacity: number;
  enrolled: number;
  male: number;
  female: number;
}

/**
 * Wave 6 enrollment seasons (parity): the period CRUD the console's seasons
 * panel reads, the per-period and campus-wide statistics, the school-wide
 * SF1-style masterlist, and the promote flow that carries returning learners
 * into the next school year with a walkable enrollment chain.
 *
 * Tenant scoping: every statement runs inside withTenant() so RLS applies —
 * same as the rest of the module.
 */
@Injectable()
export class EnrollmentPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* -------------------------------- periods -------------------------------- */

  /** All seasons of the campus, newest season first, AY code folded in. */
  async listPeriods(campusId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const rows = await tx.enrollmentPeriod.findMany({
        where: { campusId },
        include: {
          academicYear: { select: { id: true, code: true, startsAt: true, endsAt: true } },
        },
        orderBy: { opensAt: 'desc' },
      });
      return rows.map((row) => this.toPeriodDto(row));
    });
  }

  async createPeriod(campusId: string, dto: CreateEnrollmentPeriodDto, caller: AuthUser) {
    if (new Date(dto.opensAt) >= new Date(dto.closesAt)) {
      throw new BadRequestException('opensAt must be before closesAt.');
    }
    const created = await withTenant(this.prisma, campusId, async (tx) => {
      const academicYear = await tx.academicYear.findFirst({
        where: { id: dto.academicYearId, campusId },
        select: { id: true, code: true },
      });
      if (!academicYear) throw new NotFoundException('Academic year not found on this campus.');

      // One season per campus per school year — the second POST for the same
      // AY is a duplicate, not a second window onto the same year.
      const duplicate = await tx.enrollmentPeriod.findFirst({
        where: { campusId, academicYearId: dto.academicYearId },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException(
          `An enrollment period already exists for SY ${academicYear.code}. Edit it instead.`,
        );
      }

      const row = await tx.enrollmentPeriod.create({
        data: {
          campusId,
          academicYearId: dto.academicYearId,
          name: dto.name,
          opensAt: new Date(dto.opensAt),
          closesAt: new Date(dto.closesAt),
          levelTypes: dto.levelTypes ?? [],
          gradeLevels: dto.gradeLevels ?? [],
          acceptingNew: dto.acceptingNew ?? true,
          acceptingReturning: dto.acceptingReturning ?? true,
          gradeCaps: (dto.gradeCaps ?? undefined) as Prisma.InputJsonValue | undefined,
          createdById: caller.sub,
        },
        include: {
          academicYear: { select: { id: true, code: true, startsAt: true, endsAt: true } },
        },
      });
      return row;
    });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'enrollment.period_created',
      entity: 'EnrollmentPeriod',
      entityId: created.id,
      meta: { name: created.name, academicYearId: dto.academicYearId },
    });
    return this.toPeriodDto(created);
  }

  async updatePeriod(
    campusId: string,
    id: string,
    dto: UpdateEnrollmentPeriodDto,
    caller: AuthUser,
  ) {
    const updated = await withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.enrollmentPeriod.findFirst({
        where: { id, campusId },
        include: {
          academicYear: { select: { id: true, code: true, startsAt: true, endsAt: true } },
        },
      });
      if (!existing) throw new NotFoundException('Enrollment period not found');

      // Transitions are deliberately free (DRAFT↔OPEN↔CLOSED): the console is
      // the gate, and a season may legitimately reopen for a late transferee.
      const opensAt = dto.opensAt ? new Date(dto.opensAt) : existing.opensAt;
      const closesAt = dto.closesAt ? new Date(dto.closesAt) : existing.closesAt;
      if (opensAt >= closesAt) {
        throw new BadRequestException('opensAt must be before closesAt.');
      }

      const row = await tx.enrollmentPeriod.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          opensAt,
          closesAt,
          ...(dto.levelTypes !== undefined ? { levelTypes: dto.levelTypes } : {}),
          ...(dto.gradeLevels !== undefined ? { gradeLevels: dto.gradeLevels } : {}),
          ...(dto.acceptingNew !== undefined ? { acceptingNew: dto.acceptingNew } : {}),
          ...(dto.acceptingReturning !== undefined
            ? { acceptingReturning: dto.acceptingReturning }
            : {}),
          ...(dto.gradeCaps !== undefined
            ? { gradeCaps: dto.gradeCaps as Prisma.InputJsonValue }
            : {}),
        },
        include: {
          academicYear: { select: { id: true, code: true, startsAt: true, endsAt: true } },
        },
      });
      return row;
    });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'enrollment.period_updated',
      entity: 'EnrollmentPeriod',
      entityId: id,
      meta: {
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
      },
    });
    return this.toPeriodDto(updated);
  }

  /* ------------------------------ period stats ----------------------------- */

  /**
   * The Stats view for one season: per-grade headcount vs capacity with the
   * section fill underneath, new vs returning (source), and the intake funnel
   * (Application statuses for the campus). Capacity counts ENROLLED only.
   */
  async periodStats(campusId: string, id: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const period = await tx.enrollmentPeriod.findFirst({
        where: { id, campusId },
        include: {
          academicYear: { select: { id: true, code: true, startsAt: true, endsAt: true } },
        },
      });
      if (!period) throw new NotFoundException('Enrollment period not found');

      const [enrollments, funnel, returningCount] = await Promise.all([
        tx.enrollment.findMany({
          where: { campusId, academicYearId: period.academicYearId, status: EnrollmentStatus.ENROLLED },
          select: {
            source: true,
            section: { select: { id: true, name: true, gradeLevel: true, levelType: true, capacity: true } },
            student: { select: { person: { select: { sex: true } } } },
          },
        }),
        tx.application.groupBy({
          by: ['status'],
          where: { campusId },
          _count: { _all: true },
        }),
        tx.enrollment.count({
          where: {
            campusId,
            academicYearId: period.academicYearId,
            status: EnrollmentStatus.ENROLLED,
            source: 'PROMOTION',
          },
        }),
      ]);

      // Aggregate in memory: the whole per-grade table is a few dozen rows.
      const byGrade = new Map<string, SectionAggregate & { sections: Map<string, { id: string; name: string; fill: number; capacity: number }> }>();
      let male = 0;
      let female = 0;
      for (const enrollment of enrollments) {
        const sex = enrollment.student.person.sex ?? '';
        if (SEX_MALE.test(sex)) male += 1;
        else if (SEX_FEMALE.test(sex)) female += 1;

        const section = enrollment.section;
        let grade = byGrade.get(section.gradeLevel);
        if (!grade) {
          grade = {
            id: section.gradeLevel,
            name: section.gradeLevel,
            gradeLevel: section.gradeLevel,
            levelType: section.levelType,
            capacity: 0,
            enrolled: 0,
            male: 0,
            female: 0,
            sections: new Map(),
          };
          byGrade.set(section.gradeLevel, grade);
        }
        grade.enrolled += 1;
        grade.capacity += section.capacity;
        if (SEX_MALE.test(sex)) grade.male += 1;
        else if (SEX_FEMALE.test(sex)) grade.female += 1;

        const existing = grade.sections.get(section.id);
        if (existing) existing.fill += 1;
        else grade.sections.set(section.id, { id: section.id, name: section.name, fill: 1, capacity: section.capacity });
      }

      const perGrade = [...byGrade.values()]
        .sort((a, b) => gradeOrder(a.gradeLevel) - gradeOrder(b.gradeLevel) || a.gradeLevel.localeCompare(b.gradeLevel))
        .map((grade) => ({
          gradeLevel: grade.gradeLevel,
          headcount: grade.enrolled,
          capacity: grade.capacity,
          male: grade.male,
          female: grade.female,
          sections: [...grade.sections.values()].sort((a, b) => a.name.localeCompare(b.name)),
        }));

      const totalCapacity = perGrade.reduce((sum, grade) => sum + grade.capacity, 0);
      const enrolled = enrollments.length;

      return {
        period: {
          id: period.id,
          name: period.name,
          status: period.status,
          opensAt: period.opensAt,
          closesAt: period.closesAt,
          academicYear: {
            id: period.academicYear.id,
            code: period.academicYear.code,
            startsAt: period.academicYear.startsAt,
            endsAt: period.academicYear.endsAt,
          },
        },
        perGrade,
        newVsReturning: { new: Math.max(0, enrolled - returningCount), returning: returningCount },
        funnel: this.funnelRows(funnel),
        totals: {
          enrolled,
          male,
          female,
          capacity: totalCapacity,
          utilization: totalCapacity > 0 ? enrolled / totalCapacity : 0,
        },
      };
    });
  }

  /* ------------------------------ campus stats ----------------------------- */

  /**
   * Campus-wide enrollment statistics for the console cards — defaults to the
   * campus's active year (or its latest) when no academicYearId is given.
   */
  async campusStats(campusId: string, academicYearId?: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const academicYear = academicYearId
        ? await tx.academicYear.findFirst({
            where: { id: academicYearId, campusId },
            select: { id: true, code: true },
          })
        : await this.defaultYear(tx);
      if (!academicYear) {
        throw new NotFoundException('No academic year found on this campus.');
      }

      const enrollments = await tx.enrollment.findMany({
        where: { campusId, academicYearId: academicYear.id, status: EnrollmentStatus.ENROLLED },
        select: {
          source: true,
          section: { select: { levelType: true, capacity: true } },
          student: { select: { person: { select: { sex: true } } } },
        },
      });

      const totals = { enrolled: 0, male: 0, female: 0, capacity: 0, returning: 0 };
      const perLevelType = new Map<string, { levelType: string; enrolled: number; male: number; female: number; capacity: number }>();
      for (const enrollment of enrollments) {
        const sex = enrollment.student.person.sex ?? '';
        const isMale = SEX_MALE.test(sex);
        const isFemale = SEX_FEMALE.test(sex);
        totals.enrolled += 1;
        if (isMale) totals.male += 1;
        else if (isFemale) totals.female += 1;
        totals.capacity += enrollment.section.capacity;
        if (enrollment.source === 'PROMOTION') totals.returning += 1;

        let level = perLevelType.get(enrollment.section.levelType);
        if (!level) {
          level = { levelType: enrollment.section.levelType, enrolled: 0, male: 0, female: 0, capacity: 0 };
          perLevelType.set(enrollment.section.levelType, level);
        }
        level.enrolled += 1;
        level.capacity += enrollment.section.capacity;
        if (isMale) level.male += 1;
        else if (isFemale) level.female += 1;
      }

      const utilization = (enrolled: number, capacity: number) =>
        capacity > 0 ? enrolled / capacity : 0;

      return {
        academicYear,
        totals: {
          enrolled: totals.enrolled,
          male: totals.male,
          female: totals.female,
          capacity: totals.capacity,
          utilization: utilization(totals.enrolled, totals.capacity),
          new: Math.max(0, totals.enrolled - totals.returning),
          returning: totals.returning,
        },
        perLevelType: [...perLevelType.values()]
          .sort((a, b) => a.levelType.localeCompare(b.levelType))
          .map((level) => ({
            ...level,
            utilization: utilization(level.enrolled, level.capacity),
          })),
      };
    });
  }

  /* ------------------------------- masterlist ------------------------------ */

  /**
   * The school-wide SF1-style roster: every ENROLLED learner of the year (all
   * sections of a grade, not one section like sf1()), with the guardian block
   * resolved through GuardianStudent → Guardian → Person the way the form's
   * parent columns want.
   */
  async masterlist(campusId: string, query: MasterlistQueryDto) {
    return this.masterlistRows(campusId, query);
  }

  /** The masterlist as a CSV download — same feed, audited, capped at 5000. */
  async masterlistExport(campusId: string, query: MasterlistQueryDto, caller: AuthUser) {
    const report = await this.masterlistRows(campusId, {
      ...query,
      academicYearId: query.academicYearId,
    });
    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'enrollment.masterlist_exported',
      entity: 'Enrollment',
      entityId: null,
      meta: {
        rows: report.rows.length,
        academicYearId: report.academicYear.id,
        gradeLevel: query.gradeLevel ?? null,
        levelType: query.levelType ?? null,
      },
    });
    return report;
  }

  private async masterlistRows(campusId: string, query: MasterlistQueryDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const academicYear = query.academicYearId
        ? await tx.academicYear.findFirst({
            where: { id: query.academicYearId, campusId },
            select: { id: true, code: true },
          })
        : await this.defaultYear(tx);
      if (!academicYear) {
        throw new NotFoundException('No academic year found on this campus.');
      }

      const enrollments = await tx.enrollment.findMany({
        where: {
          campusId,
          academicYearId: academicYear.id,
          status: EnrollmentStatus.ENROLLED,
          section: {
            ...(query.levelType ? { levelType: query.levelType } : {}),
            ...(query.gradeLevel ? { gradeLevel: query.gradeLevel } : {}),
          },
        },
        include: {
          student: {
            include: {
              person: true,
              guardians: { include: { guardian: { include: { person: true } } } },
            },
          },
          section: { select: { id: true, name: true, gradeLevel: true } },
        },
        take: MASTERLIST_EXPORT_LIMIT + 1,
      });

      // Sorted like the printed form: grade order, then family name.
      const rows = enrollments
        .sort(
          (a, b) =>
            gradeOrder(a.section.gradeLevel) - gradeOrder(b.section.gradeLevel) ||
            `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
              `${b.student.person.lastName} ${b.student.person.firstName}`,
            ),
        )
        .slice(0, MASTERLIST_EXPORT_LIMIT)
        .map((enrollment) => {
          const person = enrollment.student.person;
          // The primary guardian: a named non-parent first, else mother, else
          // father, else the first linked adult — the same fallback SF1 uses.
          const links = enrollment.student.guardians;
          const mother = links.find((link) => /^mother$/i.test(link.relationship)) ?? null;
          const father = links.find((link) => /^father$/i.test(link.relationship)) ?? null;
          const other = links.find((link) => link !== mother && link !== father) ?? null;
          const primary = other ?? mother ?? father ?? links[0] ?? null;
          return {
            lrn: enrollment.student.lrn,
            name: [person.lastName, person.firstName, person.middleName].filter(Boolean).join(', '),
            sex: person.sex,
            birthDate: person.birthDate ? isoDay(person.birthDate) : null,
            age: ageOf(person.birthDate),
            gradeLevel: enrollment.section.gradeLevel,
            sectionName: enrollment.section.name,
            guardianName: primary
              ? [primary.guardian.person.firstName, primary.guardian.person.lastName]
                  .filter(Boolean)
                  .join(' ')
              : null,
            guardianPhone: primary?.guardian.person.phone ?? null,
            status: enrollment.status,
          };
        });

      return {
        academicYear,
        rows,
        summary: {
          male: rows.filter((row) => SEX_MALE.test(row.sex ?? '')).length,
          female: rows.filter((row) => SEX_FEMALE.test(row.sex ?? '')).length,
          total: rows.length,
        },
      };
    });
  }

  /* --------------------------------- promote -------------------------------- */

  /**
   * Carry returning learners into the next school year. Dry-run first: the
   * wizard shows wouldPromote/skipped, then commits — Enrollment rows with
   * source PROMOTION + previousEnrollmentId, a PROMOTED event per learner.
   *
   * Sectioning: a sectionIds rule pins a cohort, else the balanced picker
   * seats the learner into the target-grade section with the fewest ENROLLED
   * learners (ties by name, so a dry run and its commit agree).
   */
  async promote(campusId: string, dto: PromoteDto, caller: AuthUser) {
    if (dto.fromAcademicYearId === dto.toAcademicYearId) {
      throw new BadRequestException('fromAcademicYearId and toAcademicYearId must differ.');
    }
    const gradeMap = dto.rules?.gradeMap ?? {};
    const sectionIds = dto.rules?.sectionIds ?? {};

    const plan = await withTenant(this.prisma, campusId, async (tx) => {
      const [fromYear, toYear] = await Promise.all([
        tx.academicYear.findFirst({
          where: { id: dto.fromAcademicYearId, campusId },
          select: { id: true, code: true },
        }),
        tx.academicYear.findFirst({
          where: { id: dto.toAcademicYearId, campusId },
          select: { id: true, code: true },
        }),
      ]);
      if (!fromYear) throw new NotFoundException('From academic year not found on this campus.');
      if (!toYear) throw new NotFoundException('To academic year not found on this campus.');

      const enrollments = await tx.enrollment.findMany({
        where: { campusId, academicYearId: fromYear.id },
        include: {
          student: { include: { person: { select: { firstName: true, lastName: true } } } },
          section: { select: { id: true, name: true, gradeLevel: true } },
        },
        orderBy: [{ student: { person: { lastName: 'asc' } } }, { student: { person: { firstName: 'asc' } } }],
      });

      // The target year's sections + current fills (the pool the picker and
      // the capacity checks work against).
      const sections = await tx.section.findMany({
        where: { campusId, academicYearId: toYear.id },
        select: { id: true, name: true, gradeLevel: true, capacity: true },
      });
      const grouped = await tx.enrollment.groupBy({
        by: ['sectionId'],
        where: { campusId, academicYearId: toYear.id, status: EnrollmentStatus.ENROLLED },
        _count: { _all: true },
      });
      const fills = new Map<string, number>(
        grouped.map((row) => [row.sectionId, row._count._all]),
      );
      // Rule-pinned sections add their planned headcount as we go.
      const alreadyPlanned = new Map<string, number>();

      const sectionsByGrade = new Map<string, PromoteSection[]>();
      for (const section of sections) {
        const list = sectionsByGrade.get(section.gradeLevel) ?? [];
        list.push(section);
        sectionsByGrade.set(section.gradeLevel, list);
      }

      const wouldPromote: Array<{
        studentId: string;
        name: string;
        fromGrade: string;
        toGrade: string;
        sectionId: string | null;
        fromEnrollmentId: string;
      }> = [];
      const skipped: Array<{ studentId: string; name: string; reason: string }> = [];

      for (const enrollment of enrollments) {
        const studentId = enrollment.studentId;
        const name = [enrollment.student.person.lastName, enrollment.student.person.firstName]
          .filter(Boolean)
          .join(', ');

        if (enrollment.status === EnrollmentStatus.GRADUATED) {
          skipped.push({ studentId, name, reason: 'GRADUATED' });
          continue;
        }
        if (enrollment.status === EnrollmentStatus.TRANSFERRED_OUT) {
          skipped.push({ studentId, name, reason: 'TRANSFERRED_OUT' });
          continue;
        }
        if (enrollment.status === EnrollmentStatus.DROPPED) {
          skipped.push({ studentId, name, reason: 'DROPPED' });
          continue;
        }

        const next = nextGradeLevel(enrollment.section.gradeLevel, gradeMap);
        if (isNextGradeError(next)) {
          skipped.push({ studentId, name, reason: next.reason });
          continue;
        }
        const toGrade = next.toGrade;

        // Already enrolled in the target year? The unique would reject the
        // row — skip honestly instead of failing the run.
        const duplicate = await tx.enrollment.findFirst({
          where: { studentId, academicYearId: toYear.id },
          select: { id: true },
        });
        if (duplicate) {
          skipped.push({ studentId, name, reason: 'ALREADY_ENROLLED' });
          continue;
        }

        // Seat: a pinned rule first, else the balanced picker.
        let section: PromoteSection | null = null;
        let mismatch = false;
        const pinnedId = sectionIds[enrollment.section.id];
        if (pinnedId) {
          const pinned = sections.find((s) => s.id === pinnedId);
          if (pinned) {
            if (pinned.gradeLevel !== toGrade) mismatch = true;
            else section = pinned;
          }
        }
        if (!section && !mismatch) {
          const pool = sectionsByGrade.get(toGrade) ?? [];
          // Picks made earlier in THIS run count toward fill — without them
          // the picker would send every learner to the alphabetically-first
          // section until it is full (the legacy behavior this port fixes).
          section = pickBalancedSection(pool, withPlannedPicks(fills, alreadyPlanned));
        }

        if (mismatch) {
          skipped.push({ studentId, name, reason: 'SECTION_GRADE_MISMATCH' });
          continue;
        }
        if (!section) {
          skipped.push({ studentId, name, reason: 'NO_SECTION' });
          continue;
        }
        const fill = (fills.get(section.id) ?? 0) + (alreadyPlanned.get(section.id) ?? 0);
        if (fill >= section.capacity) {
          skipped.push({ studentId, name, reason: 'SECTION_FULL' });
          continue;
        }

        alreadyPlanned.set(section.id, (alreadyPlanned.get(section.id) ?? 0) + 1);
        wouldPromote.push({
          studentId,
          name,
          fromGrade: enrollment.section.gradeLevel,
          toGrade,
          sectionId: section.id,
          fromEnrollmentId: enrollment.id,
        });
      }

      return { fromYear, toYear, wouldPromote, skipped };
    });

    if (dto.dryRun) {
      return {
        dryRun: true,
        fromAcademicYear: { id: plan.fromYear.id, code: plan.fromYear.code },
        toAcademicYear: { id: plan.toYear.id, code: plan.toYear.code },
        wouldPromote: plan.wouldPromote.map(({ fromEnrollmentId: _internal, ...row }) => row),
        skipped: plan.skipped,
      };
    }

    // Commit — one tenant transaction; any DB-level failure rolls the whole
    // promotion back so the year is never half-moved.
    const promoted = await withTenant(this.prisma, campusId, async (tx) => {
      const rows: Array<{
        studentId: string;
        name: string;
        fromGrade: string;
        toGrade: string;
        sectionId: string;
        enrollmentId: string;
      }> = [];
      for (const row of plan.wouldPromote) {
        const created = await tx.enrollment.create({
          data: {
            campusId,
            studentId: row.studentId,
            sectionId: row.sectionId as string,
            academicYearId: plan.toYear.id,
            status: EnrollmentStatus.ENROLLED,
            source: 'PROMOTION',
            previousEnrollmentId: row.fromEnrollmentId,
          },
          select: { id: true },
        });
        await tx.enrollmentEvent.create({
          data: {
            campusId,
            enrollmentId: created.id,
            studentId: row.studentId,
            kind: 'PROMOTED',
            actorId: caller.sub,
            actorName: caller.name ?? caller.email,
            meta: {
              fromAcademicYearId: plan.fromYear.id,
              toAcademicYearId: plan.toYear.id,
              fromGrade: row.fromGrade,
              toGrade: row.toGrade,
              sectionId: row.sectionId,
            },
          },
        });
        rows.push({
          studentId: row.studentId,
          name: row.name,
          fromGrade: row.fromGrade,
          toGrade: row.toGrade,
          sectionId: row.sectionId as string,
          enrollmentId: created.id,
        });
      }
      return rows;
    });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'enrollment.promoted',
      entity: 'Enrollment',
      entityId: null,
      meta: {
        fromAcademicYearId: plan.fromYear.id,
        toAcademicYearId: plan.toYear.id,
        promoted: promoted.length,
        skipped: plan.skipped.length,
        dryRun: false,
      },
    });

    return {
      dryRun: false,
      fromAcademicYear: { id: plan.fromYear.id, code: plan.fromYear.code },
      toAcademicYear: { id: plan.toYear.id, code: plan.toYear.code },
      promoted,
      skipped: plan.skipped,
    };
  }

  /* -------------------------------- helpers --------------------------------- */

  private async defaultYear(tx: Tx) {
    const now = new Date();
    const years = await tx.academicYear.findMany({ orderBy: { startsAt: 'desc' } });
    const year = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0];
    return year ? { id: year.id, code: year.code } : null;
  }

  /** The funnel, in pipeline order, zero-count statuses included. */
  private funnelRows(grouped: Array<{ status: AdmissionStatus; _count: { _all: number } }>) {
    const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
    return FUNNEL_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 }));
  }

  private toPeriodDto(row: {
    id: string;
    campusId: string;
    academicYearId: string;
    name: string;
    status: string;
    opensAt: Date;
    closesAt: Date;
    levelTypes: string[];
    gradeLevels: string[];
    acceptingNew: boolean;
    acceptingReturning: boolean;
    gradeCaps: Prisma.JsonValue | null;
    createdAt: Date;
    updatedAt: Date;
    academicYear: { id: string; code: string; startsAt: Date; endsAt: Date };
  }) {
    return {
      id: row.id,
      campusId: row.campusId,
      name: row.name,
      status: row.status,
      opensAt: row.opensAt,
      closesAt: row.closesAt,
      levelTypes: row.levelTypes,
      gradeLevels: row.gradeLevels,
      acceptingNew: row.acceptingNew,
      acceptingReturning: row.acceptingReturning,
      gradeCaps: row.gradeCaps ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      academicYear: {
        id: row.academicYear.id,
        code: row.academicYear.code,
        startsAt: row.academicYear.startsAt,
        endsAt: row.academicYear.endsAt,
      },
    };
  }
}

function ageOf(birthDate: Date | null): number | null {
  if (!birthDate) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - birthDate.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < birthDate.getUTCDate())) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}
