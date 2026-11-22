import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AcademicLevelType,
  ClassRecordReviewStatus,
  EnrollmentStatus,
  GradeComponent,
  GradeUnlockStatus,
  Prisma,
  Role,
  SubjectWeightGroup,
  TermType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScheduleEntry, scheduleEntries } from '../academic/academic.util';
import {
  CreateUnlockRequestDto,
  DecideUnlockRequestDto,
  ListReviewsQueryDto,
  ListUnlockRequestsQueryDto,
  MarkReviewedDto,
  SaveScoresDto,
  ScoreEntryDto,
} from './grading.dto';
import {
  describeReviewState,
  lockBlocker,
  reviewBlocker,
  statusAfterFinalize,
} from './grading-review';
import {
  BasicEdComponent,
  PASSING_MARK,
  WEIGHT_GROUPS,
  collegeEquivalent,
  mapehAverage,
  percentOf,
  resolveWeightGroup,
  roundTo,
  transmute,
  usesTransmutation,
  weightedInitialGrouped,
} from './grading.transmutation';

type Tx = Prisma.TransactionClient;

/**
 * One learner's aggregate for one component, as computed by
 * `tasks.grade.ts` and handed to `pushComponentAggregate()`. Rounded to two
 * decimals by the caller, which is the precision the gradebook stores.
 */
export interface ComponentAggregateEntry {
  enrollmentId: string;
  rawScore: number;
  baseScore: number;
}

export interface PushComponentAggregateInput {
  loadId: string;
  component: GradeComponent;
  entries: ComponentAggregateEntry[];
  /** The task this aggregate came from, recorded on the audit row. */
  sourceTaskId?: string | null;
}

export interface PushComponentAggregateResult {
  loadId: string;
  subjectCode: string;
  sectionName: string;
  termCode: string;
  termId: string;
  component: GradeComponent;
  pushed: Array<{ enrollmentId: string; rawScore: number; baseScore: number; percent: number }>;
  updated: number;
  created: number;
}

/**
 * The MAPEH family a load belongs to (DO 8 s. 2015): MAPEH is ONE learning
 * area on the report card but is taught and graded as Music/Arts/PE/Health
 * loads. A component load points at its parent MAPEH subject (and its sibling
 * components); a load on the parent subject itself carries its own components.
 * The parent's quarterly grade is the plain average of the components'
 * transmuted FINALs — computed at finalize and never typed by hand.
 */
interface MapehFamily {
  parentSubjectId: string;
  parentCode: string;
  parentName: string;
  components: Array<{ subjectId: string; code: string; name: string }>;
}

/** The grading period of a load: one subject, one section, one term. */
interface GradeScope {
  loadId: string;
  campusId: string;
  sectionId: string;
  sectionName: string;
  gradeLevel: string;
  levelType: AcademicLevelType;
  program: string | null;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  termId: string;
  termCode: string;
  termType: TermType;
  termStartsAt: Date;
  termEndsAt: Date;
  isBasicEd: boolean;
  /** DO 8 s. 2015 §6 weight family of the subject (null → legacy rows, resolved as LANG_AP_ESP). */
  weightGroup: SubjectWeightGroup | null;
  /** Set when the subject belongs to a MAPEH parent/component family. */
  mapehFamily: MapehFamily | null;
  schedule: ScheduleEntry[];
  facultyName: string | null;
  adviserName: string | null;
}

/**
 * M6/M7 grading: the faculty gradebook sheet (WW/PT/QA → DepEd transmutation
 * for Basic Ed, FINAL + 1.00–5.00 equivalent for College), batch score saving,
 * per-term finalization and the term grade lock.
 *
 * The lock is a property of the *term* for a load: once locked, /scores and
 * /finalize refuse until the registrar/faculty unlocks it again.
 */
@Injectable()
export class GradingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /* --------------------------------- sheet --------------------------------- */

  async sheet(campusId: string, loadId: string, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, loadId);
      await this.lockGradebookScope(tx, scope);
      const enrollments = await tx.enrollment.findMany({
        where: { campusId, sectionId: scope.sectionId, status: EnrollmentStatus.ENROLLED, student: { campusId }, section: { campusId } },
        include: { student: { include: { person: true } } },
      });
      const ids = enrollments.map((row) => row.id);
      const grades = ids.length
        ? await tx.grade.findMany({
            where: {
              campusId,
              subjectId: scope.subjectId,
              termId: scope.termId,
              enrollmentId: { in: ids },
              enrollment: { campusId, student: { campusId }, section: { campusId } },
              subject: { campusId },
              term: { campusId },
            },
            include: { lockedBy: { select: { name: true } } },
          })
        : [];
      type GradeRow = (typeof grades)[number];

      const byEnrollment = new Map<string, Map<GradeComponent, GradeRow>>();
      for (const grade of grades) {
        const bucket = byEnrollment.get(grade.enrollmentId) ?? new Map<GradeComponent, GradeRow>();
        bucket.set(grade.component, grade);
        byEnrollment.set(grade.enrollmentId, bucket);
      }

      const lockStamps = grades.filter((grade) => grade.lockedAt);
      const lockedAt = lockStamps.length
        ? lockStamps
            .map((grade) => grade.lockedAt!)
            .sort((a, b) => b.getTime() - a.getTime())[0]
        : null;
      const lockedByName =
        lockStamps.map((grade) => grade.lockedBy?.name).find((name) => Boolean(name)) ?? null;

      const rows = enrollments
        .slice()
        .sort((a, b) =>
          `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
            `${b.student.person.lastName} ${b.student.person.firstName}`,
          ),
        )
        .map((enrollment, index) => {
          const bucket = byEnrollment.get(enrollment.id);
          const pick = (component: GradeComponent) => {
            const row = bucket?.get(component);
            if (!row) return null;
            return {
              id: row.id,
              raw: row.rawScore,
              base: row.baseScore,
              percent: percentOf(row.rawScore, row.baseScore),
              updatedAt: row.updatedAt,
            };
          };
          const components = { WW: pick('WW'), PT: pick('PT'), QA: pick('QA') };
          const finalGrade = bucket?.get(GradeComponent.FINAL) ?? null;
          const parts = {
            WW: components.WW?.percent ?? null,
            PT: components.PT?.percent ?? null,
            QA: components.QA?.percent ?? null,
          };

          let initial: number | null = null;
          let transmuted: number | null = null;
          let remarks: string | null = null;
          let descriptor: string | null = null;
          let passed: boolean | null = null;
          let incomplete: BasicEdComponent[] = [];
          let equivalent: { code: string; label: string; remark: string } | null = null;

          if (scope.isBasicEd) {
            const weighted = weightedInitialGrouped(parts, scope.weightGroup);
            incomplete = weighted.missing;
            initial = weighted.initial;
            if (initial !== null) {
              const result = transmute(initial);
              transmuted = result.transmuted;
              remarks = result.remark;
              descriptor = result.descriptor;
              passed = result.passed;
            }
          } else {
            const percent = percentOf(finalGrade?.rawScore, finalGrade?.baseScore);
            initial = percent;
            if (percent !== null) {
              const result = collegeEquivalent(percent);
              transmuted = percent;
              remarks = result.remark;
              descriptor = result.label;
              passed = result.passed;
              equivalent = { code: result.code, label: result.label, remark: result.remark };
            }
          }

          return {
            no: index + 1,
            enrollmentId: enrollment.id,
            studentId: enrollment.studentId,
            lrn: enrollment.student.lrn,
            firstName: enrollment.student.person.firstName,
            lastName: enrollment.student.person.lastName,
            middleName: enrollment.student.person.middleName,
            name: `${enrollment.student.person.lastName}, ${enrollment.student.person.firstName}`,
            sex: enrollment.student.person.sex,
            components,
            final: finalGrade
              ? {
                  id: finalGrade.id,
                  raw: finalGrade.rawScore,
                  base: finalGrade.baseScore,
                  percent: percentOf(finalGrade.rawScore, finalGrade.baseScore),
                  transmuted: finalGrade.transmuted,
                  remarks: finalGrade.remarks,
                  updatedAt: finalGrade.updatedAt,
                }
              : null,
            parts,
            initial,
            transmuted,
            remarks,
            descriptor,
            passed,
            equivalent,
            incomplete,
          };
        });

      const graded = rows.filter((row) => row.transmuted !== null);
      const values = graded.map((row) => row.transmuted!) as number[];

      // The approval state (C3) rides along with the sheet so the gradebook
      // can badge DRAFT/FINALIZED/REVIEWED/LOCKED from one read.
      const review = await tx.classRecordReview.findFirst({
        where: {
          campusId: scope.campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
        },
      });
      const isLocked = lockStamps.length > 0;

      // MAPEH strip — the computed parent grade per learner, read-only. Only
      // loads that belong to a MAPEH family carry it; the gradebook renders it
      // as a small summary under the sheet.
      const mapeh = scope.mapehFamily ? await this.mapehStrip(tx, scope, ids) : null;

      return {
        scope,
        locked: isLocked,
        lockedAt,
        lockedByName,
        review: review
          ? {
              status: review.status,
              finalizedByName: review.finalizedByName,
              finalizedAt: review.finalizedAt,
              reviewedByName: review.reviewedByName,
              reviewedAt: review.reviewedAt,
            }
          : null,
        reviewState: describeReviewState(isLocked, review?.status ?? null),
        weights: scope.isBasicEd
          ? (() => {
              // DO 8 s. 2015 §6 — the mix follows the subject's weight family,
              // not one global constant (Languages 30/50/20, Sci&Math 40/40/20,
              // MAPEH/EPP/TLE 20/60/20).
              const mix = WEIGHT_GROUPS[resolveWeightGroup(scope.weightGroup)];
              return {
                WW: Math.round(mix.WW * 100),
                PT: Math.round(mix.PT * 100),
                QA: Math.round(mix.QA * 100),
              };
            })()
          : null,
        rows,
        mapeh,
        summary: {
          total: rows.length,
          complete: rows.filter((row) => row.initial !== null).length,
          incomplete: rows.filter((row) => row.initial === null).length,
          passing: graded.filter((row) => row.passed).length,
          failing: graded.filter((row) => row.passed === false).length,
          average: values.length ? roundTo(values.reduce((sum, v) => sum + v, 0) / values.length, 2) : null,
          highest: values.length ? Math.max(...values) : null,
          lowest: values.length ? Math.min(...values) : null,
        },
      };
    });
  }

  /**
   * The read-only MAPEH summary for the gradebook strip: the parent grade per
   * learner is the plain average of the family components' TRANSMUTED FINALs
   * (strictly stored values — the same inputs `finalize()` rolls up, so the
   * strip can never disagree with what was written). Until every component has
   * a FINAL for the term, the learner shows the missing components instead.
   */
  private async mapehStrip(tx: Tx, scope: GradeScope, enrollmentIds: string[]) {
    const family = scope.mapehFamily!;
    const componentIds = family.components.map((component) => component.subjectId);
    const finals = await tx.grade.findMany({
      where: {
        campusId: scope.campusId,
        enrollment: { campusId: scope.campusId, student: { campusId: scope.campusId }, section: { campusId: scope.campusId } },
        subject: { campusId: scope.campusId },
        term: { campusId: scope.campusId },
        subjectId: { in: componentIds },
        termId: scope.termId,
        enrollmentId: { in: enrollmentIds },
        component: GradeComponent.FINAL,
      },
      select: { enrollmentId: true, subjectId: true, transmuted: true },
    });
    const byKey = new Map(finals.map((grade) => [`${grade.enrollmentId}:${grade.subjectId}`, grade.transmuted]));

    return {
      parentSubjectId: family.parentSubjectId,
      parentCode: family.parentCode,
      parentName: family.parentName,
      components: family.components.map((component) => ({
        subjectId: component.subjectId,
        code: component.code,
        name: component.name,
      })),
      rows: enrollmentIds.map((enrollmentId) => {
        const outcome = mapehAverage(
          family.components.map((component) => byKey.get(`${enrollmentId}:${component.subjectId}`) ?? null),
        );
        return {
          enrollmentId,
          average: outcome.average,
          // Zero-based positions zipped back to component names for display.
          missing: outcome.missing.map((index) => family.components[Number(index)]?.name ?? `component ${index}`),
          remarks:
            outcome.average === null ? null : outcome.average >= PASSING_MARK ? 'Passed' : 'Failed',
        };
      }),
    };
  }

  /* ---------------------------- subject groups ------------------------------ */

  /**
   * The campus subject map for the DO 8 weight families and the MAPEH
   * grouping — metadata only (codes, names, weight groups, parent/component
   * links), never grades. The learner/parent grade views and the SF9/SF10
   * print builders call it so MAPEH can collapse into one line whose grade is
   * the parent FINAL. Readable by STUDENT/PARENT on purpose: it carries the
   * same subject catalog their schedules already show.
   */
  async subjectGroups(campusId: string, subjectIds?: string[]) {
    return withTenant(this.prisma, campusId, async (tx) => {
      // Optional filter — the campus catalog is small, so callers usually omit
      // it and get every subject in one read (bounded at 200 ids when used).
      const wanted = (subjectIds ?? [])
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 200);
      const subjects = await tx.subject.findMany({
        where: { campusId, ...(wanted.length ? { id: { in: wanted } } : {}) },
        select: {
          id: true,
          code: true,
          name: true,
          weightGroup: true,
          parentSubjectId: true,
          components: {
            select: { id: true, code: true, name: true },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { code: 'asc' },
      });
      return {
        groups: subjects.map((subject) => ({
          subjectId: subject.id,
          code: subject.code,
          name: subject.name,
          weightGroup: subject.weightGroup,
          parentSubjectId: subject.parentSubjectId,
          components: subject.components.map((component) => ({
            subjectId: component.id,
            code: component.code,
            name: component.name,
          })),
        })),
      };
    });
  }

  /* ------------------------------ save scores ------------------------------ */

  async saveScores(campusId: string, dto: SaveScoresDto, caller: AuthUser) {
    const wanted = new Map<string, ScoreEntryDto>();
    for (const entry of dto.entries) wanted.set(`${entry.enrollmentId}:${entry.component}`, entry);

    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, dto.loadId);
      await this.lockGradebookScope(tx, scope);
      const enrollments = await tx.enrollment.findMany({
        where: { campusId, sectionId: scope.sectionId, status: EnrollmentStatus.ENROLLED, student: { campusId }, section: { campusId } },
        select: { id: true, studentId: true },
      });
      if (!enrollments.length) {
        throw new BadRequestException(`No learners are enrolled in ${scope.sectionName}.`);
      }
      const studentByEnrollment = new Map(enrollments.map((row) => [row.id, row.studentId]));
      const ids = enrollments.map((row) => row.id);
      await this.assertUnlocked(tx, scope, ids);

      const existing = await tx.grade.findMany({
        where: { campusId: scope.campusId, subjectId: scope.subjectId, termId: scope.termId, enrollmentId: { in: ids } },
      });
      const byKey = new Map(
        existing.map((row) => [`${row.enrollmentId}:${row.component}`, row]),
      );
      /** How many of the submitted cells already held a score before this save. */
      const filledBefore = [...wanted.values()].filter((entry) => {
        const row = byKey.get(`${entry.enrollmentId}:${entry.component}`);
        return (row?.rawScore ?? null) !== null;
      }).length;

      let saved = 0;
      let cleared = 0;
      const changes: Array<Record<string, unknown>> = [];
      for (const [key, entry] of wanted) {
        if (!studentByEnrollment.has(entry.enrollmentId)) {
          throw new BadRequestException(
            'Some learners in this submission are not enrolled in the section.',
          );
        }
        if (scope.isBasicEd && entry.component === GradeComponent.FINAL) {
          throw new BadRequestException(
            'The Basic Ed final grade is computed from WW/PT/QA — run Finalize instead of typing it.',
          );
        }
        if (!scope.isBasicEd && entry.component !== GradeComponent.FINAL) {
          throw new BadRequestException(
            'College subjects are graded on the FINAL component only.',
          );
        }

        const current = byKey.get(key);
        const baseScore = entry.baseScore ?? current?.baseScore ?? 100;
        const rawScore = entry.rawScore === undefined ? (current?.rawScore ?? null) : entry.rawScore;
        if (rawScore !== null && rawScore > baseScore) {
          throw new BadRequestException(
            `A raw score of ${rawScore} cannot exceed the ${baseScore}-point total.`,
          );
        }
        if (current && rawScore === current.rawScore && baseScore === current.baseScore) continue;

        const written = await tx.grade.upsert({
          where: {
            enrollmentId_subjectId_termId_component: {
              enrollmentId: entry.enrollmentId,
              subjectId: scope.subjectId,
              termId: scope.termId,
              component: entry.component,
            },
          },
          update: { rawScore, baseScore },
          create: {
            campusId,
            enrollmentId: entry.enrollmentId,
            studentId: studentByEnrollment.get(entry.enrollmentId) ?? null,
            subjectId: scope.subjectId,
            sectionSubjectId: scope.loadId,
            termId: scope.termId,
            component: entry.component,
            rawScore,
            baseScore,
          },
          select: { id: true },
        });
        changes.push({
          gradeId: written.id,
          enrollmentId: entry.enrollmentId,
          component: entry.component,
          before: current ? { rawScore: current.rawScore, baseScore: current.baseScore } : null,
          after: { rawScore, baseScore },
        });
        if (rawScore === null) cleared += 1;
        else saved += 1;
      }
      if (changes.length) {
        // Any score mutation makes the prior approval stale. Keep the gradebook
        // in DRAFT until the teacher finalizes the revised values and leadership
        // reviews them again; audit events retain the earlier approval history.
        await this.invalidateReviewFamily(tx, scope);
      }
      await this.recordInTransaction(tx, campusId, caller, 'grade.scores_saved', 'Grade', scope.loadId, {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        before: {
          cells: wanted.size,
          filled: filledBefore,
          empty: wanted.size - filledBefore,
        },
        after: {
          saved,
          cleared,
          untouched: wanted.size - saved - cleared,
        },
        changes,
      });
      return { scope, saved, cleared, submitted: wanted.size, filledBefore, changes };
    });
    return result;
  }

  /* -------------------------------- finalize ------------------------------- */

  /**
   * Basic Ed: weighted WW/PT/QA → transmuted FINAL (DO 8 s. 2015).
   * College: recompute the 1.00–5.00 equivalent/remark of each entered FINAL.
   */
  async finalize(campusId: string, loadId: string, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, loadId);
      await this.lockGradebookScope(tx, scope);
      const enrollments = await tx.enrollment.findMany({
        where: { campusId, sectionId: scope.sectionId, status: EnrollmentStatus.ENROLLED, student: { campusId }, section: { campusId } },
        include: { student: { include: { person: true } } },
      });
      if (!enrollments.length) {
        throw new BadRequestException(`No learners are enrolled in ${scope.sectionName}.`);
      }
      const ids = enrollments.map((row) => row.id);
      await this.assertUnlocked(tx, scope, ids);

      const grades = await tx.grade.findMany({
        where: { campusId: scope.campusId, subjectId: scope.subjectId, termId: scope.termId, enrollmentId: { in: ids } },
      });

      // C3 audit context — what the record looked like before the transmute.
      const reviewBefore = await tx.classRecordReview.findFirst({
        where: {
          campusId: scope.campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
        },
        select: { status: true },
      });
      const finalGradesBefore = await tx.grade.count({
        where: { ...this.gradeWhere(scope, ids), component: GradeComponent.FINAL },
      });
      const byEnrollment = new Map<string, Map<GradeComponent, (typeof grades)[number]>>();
      for (const grade of grades) {
        const bucket =
          byEnrollment.get(grade.enrollmentId) ??
          new Map<GradeComponent, (typeof grades)[number]>();
        bucket.set(grade.component, grade);
        byEnrollment.set(grade.enrollmentId, bucket);
      }

      const finalized: Array<{
        enrollmentId: string;
        name: string;
        initial: number;
        transmuted: number;
        remarks: string;
      }> = [];
      const skipped: Array<{ enrollmentId: string; name: string; reason: string }> = [];

      for (const enrollment of enrollments) {
        const name = `${enrollment.student.person.lastName}, ${enrollment.student.person.firstName}`;
        const bucket = byEnrollment.get(enrollment.id);

        if (!scope.isBasicEd) {
          const finalRow = bucket?.get(GradeComponent.FINAL);
          const percent = percentOf(finalRow?.rawScore, finalRow?.baseScore);
          if (percent === null) {
            skipped.push({
              enrollmentId: enrollment.id,
              name,
              reason: 'No final grade entered yet',
            });
            continue;
          }
          const equivalent = collegeEquivalent(percent);
          if (finalRow) {
            await tx.grade.update({
              where: { id: finalRow.id },
              data: { transmuted: percent, remarks: equivalent.remark },
            });
          }
          finalized.push({
            enrollmentId: enrollment.id,
            name,
            initial: percent,
            transmuted: percent,
            remarks: equivalent.remark,
          });
          continue;
        }

        const parts = {
          WW: percentOf(bucket?.get(GradeComponent.WW)?.rawScore, bucket?.get(GradeComponent.WW)?.baseScore),
          PT: percentOf(bucket?.get(GradeComponent.PT)?.rawScore, bucket?.get(GradeComponent.PT)?.baseScore),
          QA: percentOf(bucket?.get(GradeComponent.QA)?.rawScore, bucket?.get(GradeComponent.QA)?.baseScore),
        };
        // DO 8 s. 2015 §6 — the mix follows the subject's weight family
        // (Languages 30/50/20, Sci&Math 40/40/20, MAPEH/EPP/TLE 20/60/20).
        const weighted = weightedInitialGrouped(parts, scope.weightGroup);
        if (weighted.initial === null) {
          skipped.push({
            enrollmentId: enrollment.id,
            name,
            reason: `Missing ${weighted.missing.join(', ')} score${weighted.missing.length > 1 ? 's' : ''}`,
          });
          continue;
        }
        const outcome = transmute(weighted.initial);
        await tx.grade.upsert({
          where: {
            enrollmentId_subjectId_termId_component: {
              enrollmentId: enrollment.id,
              subjectId: scope.subjectId,
              termId: scope.termId,
              component: GradeComponent.FINAL,
            },
          },
          update: {
            rawScore: outcome.initial,
            baseScore: 100,
            transmuted: outcome.transmuted,
            remarks: outcome.remark,
          },
          create: {
            campusId,
            enrollmentId: enrollment.id,
            studentId: enrollment.studentId,
            subjectId: scope.subjectId,
            sectionSubjectId: scope.loadId,
            termId: scope.termId,
            component: GradeComponent.FINAL,
            rawScore: outcome.initial,
            baseScore: 100,
            transmuted: outcome.transmuted,
            remarks: outcome.remark,
          },
        });
        finalized.push({
          enrollmentId: enrollment.id,
          name,
          initial: outcome.initial,
          transmuted: outcome.transmuted,
          remarks: `${outcome.remark} — ${outcome.descriptor}`,
        });
      }

      // DO 8 s. 2015 MAPEH rollup — MAPEH is one learning area on the report
      // card but is taught/graded as Music/Arts/PE/Health loads, so whenever a
      // family load finalizes, the parent MAPEH FINAL is (re)written as the
      // plain average of the components' TRANSMUTED FINALs. Averaged on the
      // report-card scale, never re-transmuted (transmuting an average of
      // transmuted values would distort the DepEd grade). Until EVERY
      // component has a FINAL for the term the parent stays untouched —
      // mapehAverage() is null on a partial family, exactly like a subject
      // without all three WW/PT/QA components has no initial grade.
      let mapehRollup: {
        parentSubjectId: string;
        parentCode: string;
        parentName: string;
        rolledUp: number;
        skipped: Array<{ enrollmentId: string; name: string; missing: string[] }>;
      } | null = null;
      if (scope.mapehFamily) {
        const family = scope.mapehFamily;
        const componentIds = family.components.map((component) => component.subjectId);
        const componentFinals = await tx.grade.findMany({
          where: {
            campusId: scope.campusId,
            enrollment: { campusId: scope.campusId, student: { campusId: scope.campusId }, section: { campusId: scope.campusId } },
            subject: { campusId: scope.campusId },
            term: { campusId: scope.campusId },
            subjectId: { in: componentIds },
            termId: scope.termId,
            enrollmentId: { in: ids },
            component: GradeComponent.FINAL,
          },
          select: { enrollmentId: true, subjectId: true, transmuted: true },
        });
        const transmutedByKey = new Map(
          componentFinals.map((grade) => [`${grade.enrollmentId}:${grade.subjectId}`, grade.transmuted]),
        );

        mapehRollup = {
          parentSubjectId: family.parentSubjectId,
          parentCode: family.parentCode,
          parentName: family.parentName,
          rolledUp: 0,
          skipped: [],
        };
        for (const enrollment of enrollments) {
          const name = `${enrollment.student.person.lastName}, ${enrollment.student.person.firstName}`;
          const outcome = mapehAverage(
            family.components.map(
              (component) => transmutedByKey.get(`${enrollment.id}:${component.subjectId}`) ?? null,
            ),
          );
          if (outcome.average === null) {
            mapehRollup.skipped.push({
              enrollmentId: enrollment.id,
              name,
              missing: outcome.missing.map(
                (index) => family.components[Number(index)]?.name ?? `component ${index}`,
              ),
            });
            continue;
          }
          const remark = outcome.average >= PASSING_MARK ? 'Passed' : 'Failed';
          // sectionSubjectId points at the load whose finalize computed the
          // rollup (provenance only — the parent subject has no load of its
          // own, and every read matches grades by subject + term, never by
          // load). Re-running finalize is idempotent: the same component
          // FINALs always produce the same parent row.
          await tx.grade.upsert({
            where: {
              enrollmentId_subjectId_termId_component: {
                enrollmentId: enrollment.id,
                subjectId: family.parentSubjectId,
                termId: scope.termId,
                component: GradeComponent.FINAL,
              },
            },
            update: {
              rawScore: outcome.average,
              baseScore: 100,
              transmuted: outcome.average,
              remarks: remark,
            },
            create: {
              campusId,
              enrollmentId: enrollment.id,
              studentId: enrollment.studentId,
              subjectId: family.parentSubjectId,
              sectionSubjectId: scope.loadId,
              termId: scope.termId,
              component: GradeComponent.FINAL,
              rawScore: outcome.average,
              baseScore: 100,
              transmuted: outcome.average,
              remarks: remark,
            },
          });
          mapehRollup.rolledUp += 1;
        }
      }

      // C3 state machine: finalize always lands on FINALIZED — including a
      // re-finalize after an approved unlock, which submits the record for a
      // fresh review (the earlier REVIEWED decision no longer describes this
      // data, so its stamps are cleared; the audit log keeps the history).
      const finalizedAt = new Date();
      await tx.classRecordReview.upsert({
        where: {
          sectionSubjectId_termId: { sectionSubjectId: scope.loadId, termId: scope.termId },
        },
        update: {
          status: statusAfterFinalize(),
          finalizedById: caller.sub,
          finalizedAt,
          finalizedByName: caller.name ?? caller.email,
          reviewedById: null,
          reviewedAt: null,
          reviewedByName: null,
        },
        create: {
          campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
          status: statusAfterFinalize(),
          finalizedById: caller.sub,
          finalizedAt,
          finalizedByName: caller.name ?? caller.email,
        },
      });

      await this.recordInTransaction(tx, campusId, caller, 'grade.finalized', 'Grade', scope.loadId, {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        before: { reviewStatus: reviewBefore?.status ?? ClassRecordReviewStatus.DRAFT, finalGrades: finalGradesBefore },
        after: {
          reviewStatus: ClassRecordReviewStatus.FINALIZED,
          finalGrades: finalized.length,
          skipped: skipped.length,
          ...(mapehRollup
            ? { mapehRolledUp: mapehRollup.rolledUp, mapehSkipped: mapehRollup.skipped.length }
            : {}),
        },
      });
      return {
        scope,
        finalized,
        skipped,
        mapeh: mapehRollup,
        reviewBefore: reviewBefore?.status ?? ClassRecordReviewStatus.DRAFT,
        finalGradesBefore,
      };
    });

    // In-app notification (PO wave 2.1): leadership sees the submission in
    // their approvals queue without polling. Best-effort — never fails the
    // finalize that already committed.
    try {
      const leadership = await this.leadershipUserIds(campusId);
      await this.notifications.emit(campusId, leadership, {
        type: 'GRADE_FINALIZED',
        title: `Class record submitted — ${result.scope.subjectCode} · ${result.scope.sectionName}`,
        body: `${result.finalized.length} learner(s) finalized for ${result.scope.termCode}. Review it in Approvals.`,
        link: '/registrar/approvals',
      });
    } catch {
      // Notifications are best-effort.
    }
    return {
      scope: result.scope,
      finalized: result.finalized,
      skipped: result.skipped,
      mapeh: result.mapeh,
      summary: {
        finalized: result.finalized.length,
        skipped: result.skipped.length,
        reviewStatus: ClassRecordReviewStatus.FINALIZED,
      },
    };
  }

  /* ---------------------------------- lock --------------------------------- */

  /** Freeze the term's grades for this load — no further score edits. */
  async lock(campusId: string, loadId: string, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, loadId);
      await this.lockGradebookScope(tx, scope);
      // MAPEH is one learning area: do not freeze a component while a sibling
      // class record remains unreviewed.
      await this.assertMapehFamilyReviewed(tx, scope);
      // C3: the freeze is authorized by a REVIEWED record — finalize alone only
      // submits the record for the principal/registrar review.
      const review = await tx.classRecordReview.findFirst({
        where: {
          campusId: scope.campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
        },
        select: { status: true, reviewedByName: true },
      });
      const blocked = lockBlocker(review?.status ?? null);
      if (blocked) throw new ConflictException(blocked);

      const ids = await this.enrollmentIds(tx, campusId, scope.sectionId);
      const where = this.gradeFamilyWhere(scope, ids);
      const total = await tx.grade.count({ where });
      if (!total) {
        throw new BadRequestException('There are no grades to lock for this term yet.');
      }
      const lockedBefore = await tx.grade.count({ where: { ...where, lockedAt: { not: null } } });
      const updated = await tx.grade.updateMany({
        where: { ...where, lockedAt: null },
        data: { lockedAt: new Date(), lockedById: caller.sub },
      });
      await this.recordInTransaction(tx, campusId, caller, 'grade.locked', 'Grade', scope.loadId, {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        before: { reviewStatus: review?.status ?? ClassRecordReviewStatus.DRAFT, lockedRows: lockedBefore },
        after: { status: 'LOCKED', lockedRows: total },
        reviewedBy: review?.reviewedByName ?? null,
      });
      return {
        scope,
        locked: updated.count,
        total,
        lockedBefore,
        reviewStatus: review?.status ?? ClassRecordReviewStatus.DRAFT,
        reviewedByName: review?.reviewedByName ?? null,
      };
    });

    return {
      loadId: result.scope.loadId,
      locked: result.locked,
      total: result.total,
      alreadyLocked: result.locked === 0,
    };
  }

  /**
   * Break-glass unlock — SUPER_ADMIN / CAMPUS_ADMIN only (C4). The ordinary
   * route back into a locked record is an APPROVED unlock request; this
   * endpoint exists for the rare case where even the request queue is wrong
   * (e.g. a data migration), and every use lands in the audit log flagged as
   * break-glass.
   */
  async unlock(campusId: string, loadId: string, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, loadId);
      await this.lockGradebookScope(tx, scope);
      const ids = await this.enrollmentIds(tx, campusId, scope.sectionId);
      const where = this.gradeFamilyWhere(scope, ids);
      const total = await tx.grade.count({ where });
      if (!total) {
        throw new BadRequestException('There are no grades recorded for this term yet.');
      }
      const updated = await tx.grade.updateMany({
        where: { ...where, lockedAt: { not: null } },
        data: { lockedAt: null, lockedById: null },
      });
      await this.recordInTransaction(tx, campusId, caller, 'grade.unlocked', 'Grade', scope.loadId, {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        breakGlass: true,
        before: { lockedRows: updated.count },
        after: { lockedRows: 0 },
      });
      return { scope, unlocked: updated.count, total };
    });

    return {
      loadId: result.scope.loadId,
      unlocked: result.unlocked,
      total: result.total,
      wasUnlocked: result.unlocked === 0,
    };
  }

  /* ------------------- class record review (C3 / C4) ---------------------- */

  /**
   * Principal/Registrar signs off on a finalized class record. The record must
   * be FINALIZED (or already REVIEWED — a re-review refreshes the stamps);
   * DRAFT or a missing row means the teacher has not run finalize yet.
   */
  async markReviewed(campusId: string, dto: MarkReviewedDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, dto.sectionSubjectId);
      await this.lockGradebookScope(tx, scope);
      if (dto.termId !== scope.termId) {
        throw new BadRequestException('That teaching load does not belong to this term.');
      }
      const existing = await tx.classRecordReview.findFirst({
        where: {
          campusId: scope.campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
        },
        select: { status: true },
      });
      const blocked = reviewBlocker(existing?.status ?? null);
      if (blocked) throw new ConflictException(blocked);

      const reviewedAt = new Date();
      const review = await tx.classRecordReview.upsert({
        where: {
          sectionSubjectId_termId: { sectionSubjectId: scope.loadId, termId: scope.termId },
        },
        update: {
          status: ClassRecordReviewStatus.REVIEWED,
          reviewedById: caller.sub,
          reviewedAt,
          reviewedByName: caller.name ?? caller.email,
        },
        // Unreachable in practice (reviewBlocker throws on a missing row) but
        // kept complete so a race with a concurrent finalize still lands sane.
        create: {
          campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
          status: ClassRecordReviewStatus.REVIEWED,
          reviewedById: caller.sub,
          reviewedAt,
          reviewedByName: caller.name ?? caller.email,
        },
      });
      const previous = existing?.status ?? ClassRecordReviewStatus.DRAFT;
      await this.recordInTransaction(tx, campusId, caller, 'grade.review_reviewed', 'ClassRecordReview', scope.loadId, {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        before: { status: previous },
        after: { status: ClassRecordReviewStatus.REVIEWED },
        ...(dto.note ? { note: dto.note.slice(0, 240) } : {}),
      });
      return { review, scope, previous };
    });

    return {
      sectionSubjectId: result.scope.loadId,
      termId: result.scope.termId,
      status: result.review.status,
      reviewedByName: result.review.reviewedByName,
      reviewedAt: result.review.reviewedAt,
    };
  }

  /** Campus-wide review queue — the approvals page (paginated, ≤50/page). */
  async listReviews(campusId: string, query: ListReviewsQueryDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const pageSize = Math.min(query.pageSize ?? 50, 50);
      const page = Math.max(query.page ?? 1, 1);
      const where: Prisma.ClassRecordReviewWhereInput = query.status
        ? { campusId, status: query.status }
        : { campusId };
      const [rows, total] = await Promise.all([
        tx.classRecordReview.findMany({
          where,
          orderBy: { updatedAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.classRecordReview.count({ where }),
      ]);

      const loadIds = [...new Set(rows.map((row) => row.sectionSubjectId))];
      const loads = loadIds.length
        ? await tx.sectionSubject.findMany({
            where: { campusId, id: { in: loadIds } },
            include: {
              subject: { select: { code: true, name: true } },
              section: { select: { name: true } },
              term: { select: { code: true } },
            },
          })
        : [];
      const byId = new Map(loads.map((load) => [load.id, load]));

      return {
        items: rows.map((row) => {
          const load = byId.get(row.sectionSubjectId);
          return {
            id: row.id,
            sectionSubjectId: row.sectionSubjectId,
            termId: row.termId,
            status: row.status,
            subjectCode: load?.subject.code ?? '—',
            subjectName: load?.subject.name ?? 'Unknown subject',
            sectionName: load?.section.name ?? 'Unknown section',
            termCode: load?.term.code ?? '—',
            finalizedByName: row.finalizedByName,
            finalizedAt: row.finalizedAt,
            reviewedByName: row.reviewedByName,
            reviewedAt: row.reviewedAt,
            updatedAt: row.updatedAt,
          };
        }),
        total,
        page,
        pageSize,
      };
    });
  }

  /* --------------------- unlock requests (C3 / C4) ------------------------ */

  /**
   * A teacher asks for their locked record to be reopened. The reason is
   * mandatory and lands in front of the principal/registrar on the approvals
   * page; one PENDING request per load+term at a time.
   */
  async createUnlockRequest(campusId: string, dto: CreateUnlockRequestDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, dto.sectionSubjectId);
      await this.lockGradebookScope(tx, scope);
      if (dto.termId !== scope.termId) {
        throw new BadRequestException('That teaching load does not belong to this term.');
      }
      const duplicate = await tx.gradeUnlockRequest.findFirst({
        where: {
          campusId: scope.campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
          status: GradeUnlockStatus.PENDING,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException(
          'An unlock request for this class record is already pending approval.',
        );
      }

      const ids = await this.enrollmentIds(tx, campusId, scope.sectionId);
      const lockedRows = await tx.grade.count({
        where: { campusId: scope.campusId, ...this.gradeFamilyWhere(scope, ids), lockedAt: { not: null } },
      });
      if (!lockedRows) {
        throw new BadRequestException(
          'The grades for this term are not locked — there is nothing to unlock.',
        );
      }

      const request = await tx.gradeUnlockRequest.create({
        data: {
          campusId,
          sectionSubjectId: scope.loadId,
          termId: scope.termId,
          requestedById: caller.sub,
          requestedByName: caller.name ?? caller.email,
          reason: dto.reason.trim(),
        },
      });
      await this.recordInTransaction(tx, campusId, caller, 'grade.unlock_requested', 'GradeUnlockRequest', request.id, {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        reason: request.reason.slice(0, 160),
      });
      return { request, scope };
    });

    // In-app notification (PO wave 2.1): the approvals desk learns there is a
    // new unlock request the moment a teacher files it. Best-effort.
    try {
      const leadership = await this.leadershipUserIds(campusId);
      await this.notifications.emit(campusId, leadership, {
        type: 'UNLOCK_REQUEST',
        title: `Unlock request — ${result.scope.subjectCode} · ${result.scope.sectionName}`,
        body: `${result.request.requestedByName}: “${result.request.reason.slice(0, 120)}”`,
        link: '/registrar/approvals',
      });
    } catch {
      // Notifications are best-effort.
    }
    return {
      id: result.request.id,
      sectionSubjectId: result.request.sectionSubjectId,
      termId: result.request.termId,
      status: result.request.status,
      requestedAt: result.request.createdAt,
      subjectCode: result.scope.subjectCode,
      sectionName: result.scope.sectionName,
      termCode: result.scope.termCode,
    };
  }

  /**
   * The unlock-request queue. A FACULTY caller sees only their own requests
   * (the gradebook polls it for the pending badge); leadership sees the
   * campus-wide queue.
   */
  async listUnlockRequests(campusId: string, query: ListUnlockRequestsQueryDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const pageSize = Math.min(query.pageSize ?? 50, 50);
      const page = Math.max(query.page ?? 1, 1);
      const where: Prisma.GradeUnlockRequestWhereInput = { campusId };
      if (query.status) where.status = query.status;
      if (query.sectionSubjectId) where.sectionSubjectId = query.sectionSubjectId;
      if (query.termId) where.termId = query.termId;
      if (caller.role === Role.FACULTY) where.requestedById = caller.sub;

      const [rows, total] = await Promise.all([
        tx.gradeUnlockRequest.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.gradeUnlockRequest.count({ where }),
      ]);

      const loadIds = [...new Set(rows.map((row) => row.sectionSubjectId))];
      const loads = loadIds.length
        ? await tx.sectionSubject.findMany({
            where: { campusId, id: { in: loadIds } },
            include: {
              subject: { select: { code: true, name: true } },
              section: { select: { name: true } },
              term: { select: { code: true } },
            },
          })
        : [];
      const byId = new Map(loads.map((load) => [load.id, load]));

      return {
        items: rows.map((row) => {
          const load = byId.get(row.sectionSubjectId);
          return {
            id: row.id,
            sectionSubjectId: row.sectionSubjectId,
            termId: row.termId,
            subjectCode: load?.subject.code ?? '—',
            subjectName: load?.subject.name ?? 'Unknown subject',
            sectionName: load?.section.name ?? 'Unknown section',
            termCode: load?.term.code ?? '—',
            requestedByName: row.requestedByName,
            reason: row.reason,
            status: row.status,
            requestedAt: row.createdAt,
            decidedByName: row.decidedByName,
            decidedAt: row.decidedAt,
            decisionNote: row.decisionNote,
          };
        }),
        total,
        page,
        pageSize,
      };
    });
  }

  /**
   * Decide a PENDING unlock request. APPROVED clears the Grade.lockedAt stamps
   * for the load's term (the record becomes editable again — the teacher is
   * expected to re-finalize and resubmit for review); DISMISSED only records
   * the decision and keeps the lock exactly as it was.
   */
  async decideUnlockRequest(
    campusId: string,
    requestId: string,
    dto: DecideUnlockRequestDto,
    caller: AuthUser,
  ) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const requestRows = await tx.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "GradeUnlockRequest" WHERE "id" = $1 AND "campusId" = $2 FOR UPDATE', requestId, campusId);
      if (!requestRows.length) throw new NotFoundException('Unlock request not found');
      const request = await tx.gradeUnlockRequest.findUnique({ where: { id: requestId } });
      if (!request) throw new NotFoundException('Unlock request not found');
      if (request.status !== GradeUnlockStatus.PENDING) {
        throw new ConflictException('This unlock request has already been decided.');
      }

      const scope = await this.resolveScope(tx, campusId, caller, request.sectionSubjectId);
      await this.lockGradebookScope(tx, scope);
      const ids = await this.enrollmentIds(tx, campusId, scope.sectionId);

      let unlocked = 0;
      if (dto.decision === 'APPROVED') {
        const updated = await tx.grade.updateMany({
          where: { campusId: scope.campusId, ...this.gradeFamilyWhere(scope, ids), lockedAt: { not: null } },
          data: { lockedAt: null, lockedById: null },
        });
        unlocked = updated.count;
      }

      const decided = await tx.gradeUnlockRequest.update({
        where: { id: requestId },
        data: {
          status: dto.decision,
          decidedById: caller.sub,
          decidedByName: caller.name ?? caller.email,
          decidedAt: new Date(),
          ...(dto.decisionNote ? { decisionNote: dto.decisionNote } : {}),
        },
      });
      const auditNames = {
        subjectCode: scope.subjectCode,
        sectionName: scope.sectionName,
        termCode: scope.termCode,
        requester: decided.requestedByName,
      };
      if (dto.decision === 'APPROVED') {
        await this.recordInTransaction(tx, campusId, caller, 'grade.unlocked_via_request', 'GradeUnlockRequest', requestId, {
          ...auditNames,
          unlocked,
          before: { status: GradeUnlockStatus.PENDING, locked: true },
          after: { status: GradeUnlockStatus.APPROVED, locked: false },
        });
      } else {
        await this.recordInTransaction(tx, campusId, caller, 'grade.unlock_request_decided', 'GradeUnlockRequest', requestId, {
          ...auditNames,
          decision: GradeUnlockStatus.DISMISSED,
          before: { status: GradeUnlockStatus.PENDING, locked: true },
          after: { status: GradeUnlockStatus.DISMISSED, locked: true },
        });
      }
      return { request: decided, scope, unlocked };
    });

    const names = {
      subjectCode: result.scope.subjectCode,
      sectionName: result.scope.sectionName,
      termCode: result.scope.termCode,
      requester: result.request.requestedByName,
    };
    // In-app notification (PO wave 2.1): the requesting teacher learns the
    // verdict without refreshing the gradebook. Best-effort.
    try {
      await this.notifications.emit(campusId, [result.request.requestedById], {
        type: 'UNLOCK_DECISION',
        title: `Unlock request ${dto.decision.toLowerCase()} — ${names.subjectCode} · ${names.sectionName}`,
        body:
          dto.decision === 'APPROVED'
            ? `Your class record is unlocked (${result.unlocked} grade row(s)). Re-finalize after editing.`
            : `Your class record stays locked.${dto.decisionNote ? ` Note: ${dto.decisionNote}` : ''}`,
        link: '/faculty/gradebook',
      });
    } catch {
      // Notifications are best-effort.
    }
    return {
      id: requestId,
      status: result.request.status,
      decidedAt: result.request.decidedAt,
      unlocked: result.unlocked,
      subjectCode: result.scope.subjectCode,
      sectionName: result.scope.sectionName,
      termCode: result.scope.termCode,
    };
  }

  /* ------------------- task → gradebook bridge (M17) ---------------------- */

  /**
   * Write one component's aggregate onto the **existing** `Grade` rows of a load.
   *
   * This is the only door between tasks and the gradebook, and it exists because
   * of one constraint: `Grade` is `@@unique([enrollmentId, subjectId, termId,
   * component])` — one row per learner per subject per term per component. A task
   * can therefore never be its own grade row, and a per-task `Grade` row would
   * break SF9 and the DO 8 s. 2015 weighting that are already live and tested.
   * So tasks hold the granular per-task scores, and exactly one row per component
   * receives their aggregate — here.
   *
   * It reuses `resolveScope()` for ownership (a FACULTY caller may only push to
   * its own loads) and `assertUnlocked()` for the term lock, so the task path is
   * governed by the same two rules as the sheet, the batch save, and finalize. A
   * second implementation of either check is how the two would drift apart.
   *
   * The caller (`TasksService`) computes the aggregate with the pure helpers in
   * `tasks.grade.ts` and passes the result in, so the arithmetic is unit-tested
   * without a database and this method stays a write with a lock on it.
   *
   * Deliberately writes only `rawScore`/`baseScore`, exactly like `saveScores`:
   * `transmuted` belongs to `finalize()` for Basic Ed (it is computed from all
   * three components at once) and is derived on read for College.
   */
  async pushComponentAggregate(campusId: string, input: PushComponentAggregateInput, caller: AuthUser): Promise<PushComponentAggregateResult> {
    const result = await withTenant(this.prisma, campusId, (tx) => this.pushComponentAggregateInTransaction(tx, campusId, input, caller));
    await this.recordComponentAggregatePush(campusId, caller, input, result.audit);
    return result.value;
  }

  /** Acquire the complete gradebook/MAPEH load lock set before task locks. */
  async lockComponentAggregateScope(tx: Tx, campusId: string, loadId: string, caller: AuthUser): Promise<void> {
    const scope = await this.resolveScope(tx, campusId, caller, loadId);
    await this.lockGradebookScope(tx, scope);
  }

  /** Execute the gradebook write inside a caller-owned tenant transaction. */
  async pushComponentAggregateInTransaction(tx: Tx, campusId: string, input: PushComponentAggregateInput, caller: AuthUser): Promise<{
    value: PushComponentAggregateResult;
    audit: { loadId: string; subjectCode: string; sectionName: string; termCode: string; updated: number; created: number; changes: Array<Record<string, unknown>> };
  }> {
    const result = await (async () => {
      const scope = await this.resolveScope(tx, campusId, caller, input.loadId);
      await this.lockGradebookScope(tx, scope);
      this.assertComponentAllowed(scope, input.component);

      const enrollments = await tx.enrollment.findMany({
        where: { campusId, sectionId: scope.sectionId, status: EnrollmentStatus.ENROLLED, student: { campusId }, section: { campusId } },
        select: { id: true, studentId: true },
      });
      if (!enrollments.length) {
        throw new BadRequestException(`No learners are enrolled in ${scope.sectionName}.`);
      }
      const studentByEnrollment = new Map(enrollments.map((row) => [row.id, row.studentId]));

      for (const entry of input.entries) {
        if (!studentByEnrollment.has(entry.enrollmentId)) {
          throw new BadRequestException(
            'Some learners in this push are not enrolled in the section.',
          );
        }
        if (entry.baseScore <= 0) {
          throw new BadRequestException(
            'A component with no points to its name cannot be pushed — grade at least one task first.',
          );
        }
        if (entry.rawScore < 0 || entry.rawScore > entry.baseScore) {
          throw new BadRequestException(
            `A score of ${entry.rawScore} does not fit a ${entry.baseScore}-point component.`,
          );
        }
      }

      const ids = enrollments.map((row) => row.id);
      // 409 when the term is locked. Nothing is written after this line unless
      // the term is open, which is what makes "the gradebook is untouched"
      // true rather than merely intended.
      await this.assertUnlocked(tx, scope, ids);

      const existing = await tx.grade.findMany({
        where: this.gradeWhere(scope, ids),
        select: { id: true, enrollmentId: true, component: true, rawScore: true, baseScore: true },
      });
      const byKey = new Map(existing.map((row) => [`${row.enrollmentId}:${row.component}`, row]));

      let updated = 0;
      let created = 0;
      const pushed: Array<{ enrollmentId: string; rawScore: number; baseScore: number; percent: number }> = [];
      const changes: Array<Record<string, unknown>> = [];

      for (const entry of input.entries) {
        const key = `${entry.enrollmentId}:${input.component}`;
        const previous = byKey.get(key);
        // `upsert` is safe here and only here: this unique key is entirely
        // non-nullable, so it constrains exactly as written. The nullable-key
        // rule that governs the rest of this codebase does not bite.
        const written = await tx.grade.upsert({
          where: {
            enrollmentId_subjectId_termId_component: {
              enrollmentId: entry.enrollmentId,
              subjectId: scope.subjectId,
              termId: scope.termId,
              component: input.component,
            },
          },
          update: { rawScore: entry.rawScore, baseScore: entry.baseScore },
          create: {
            campusId,
            enrollmentId: entry.enrollmentId,
            studentId: studentByEnrollment.get(entry.enrollmentId) ?? null,
            subjectId: scope.subjectId,
            sectionSubjectId: scope.loadId,
            termId: scope.termId,
            component: input.component,
            rawScore: entry.rawScore,
            baseScore: entry.baseScore,
          },
          select: { id: true },
        });
        if (previous) updated += 1;
        else created += 1;
        changes.push({
          gradeId: written.id,
          enrollmentId: entry.enrollmentId,
          component: input.component,
          before: previous ? { rawScore: previous.rawScore, baseScore: previous.baseScore } : null,
          after: { rawScore: entry.rawScore, baseScore: entry.baseScore },
        });
        pushed.push({
          enrollmentId: entry.enrollmentId,
          rawScore: entry.rawScore,
          baseScore: entry.baseScore,
          percent: percentOf(entry.rawScore, entry.baseScore) ?? 0,
        });
      }

      if (changes.length) {
        // Any score mutation makes the prior approval stale. Keep the gradebook
        // in DRAFT until the teacher finalizes the revised values and leadership
        // reviews them again; audit events retain the earlier approval history.
        await this.invalidateReviewFamily(tx, scope);
      }
      return { scope, updated, created, pushed, changes };
    })();
    const value: PushComponentAggregateResult = {
      loadId: result.scope.loadId, subjectCode: result.scope.subjectCode, sectionName: result.scope.sectionName,
      termCode: result.scope.termCode, termId: result.scope.termId, component: input.component,
      pushed: result.pushed, updated: result.updated, created: result.created,
    };
    return { value, audit: { loadId: result.scope.loadId, subjectCode: result.scope.subjectCode, sectionName: result.scope.sectionName, termCode: result.scope.termCode, updated: result.updated, created: result.created, changes: result.changes } };
  }

  async recordComponentAggregatePush(campusId: string, caller: AuthUser, input: PushComponentAggregateInput, audit: {
    loadId: string; subjectCode: string; sectionName: string; termCode: string; updated: number; created: number; changes: Array<Record<string, unknown>>;
  }): Promise<void> {
    await this.record(campusId, caller, 'grade.component_pushed', 'Grade', audit.loadId, {
      subjectCode: audit.subjectCode, sectionName: audit.sectionName, termCode: audit.termCode, component: input.component,
      sourceTaskId: input.sourceTaskId ?? null, updated: audit.updated, created: audit.created, changes: audit.changes,
    });
  }

  /**
   * The component rules a task push must obey — the same ones `saveScores`
   * enforces, read from the same place so they cannot diverge.
   *
   * Basic Ed grades WW/PT/QA and *computes* FINAL; College grades FINAL only.
   * A task whose scores target FINAL on a Basic Ed load would be a second,
   * unweighted route to the final grade, so it is refused here as well as at
   * task creation.
   */
  private assertComponentAllowed(scope: GradeScope, component: GradeComponent): void {
    if (scope.isBasicEd && component === GradeComponent.FINAL) {
      throw new BadRequestException(
        'The Basic Ed final grade is computed from WW/PT/QA — push to a component instead.',
      );
    }
    if (!scope.isBasicEd && component !== GradeComponent.FINAL) {
      throw new BadRequestException(
        'College subjects are graded on the FINAL component only.',
      );
    }
  }

  /* -------------------------------- helpers -------------------------------- */

  /**
   * A MAPEH parent grade is derived from every component FINAL. Any change to
   * one component therefore invalidates the approval of the whole family for
   * that section and term; otherwise a previously reviewed sibling load could
   * accidentally authorize a stale parent average in reports and portals.
   */
  private async invalidateReviewFamily(tx: Tx, scope: GradeScope): Promise<void> {
    const loadIds = scope.mapehFamily
      ? (
          await tx.sectionSubject.findMany({
            where: {
              campusId: scope.campusId,
              sectionId: scope.sectionId,
              termId: scope.termId,
              subjectId: { in: scope.mapehFamily.components.map((component) => component.subjectId) },
            },
            select: { id: true },
          })
        ).map((load) => load.id)
      : [scope.loadId];

    await tx.classRecordReview.updateMany({
      where: { campusId: scope.campusId, sectionSubjectId: { in: loadIds }, termId: scope.termId },
      data: {
        status: ClassRecordReviewStatus.DRAFT,
        finalizedById: null,
        finalizedAt: null,
        finalizedByName: null,
        reviewedById: null,
        reviewedAt: null,
        reviewedByName: null,
      },
    });
  }

  private async resolveScope(tx: Tx, campusId: string, caller: AuthUser, loadId: string): Promise<GradeScope> {
    const load = await tx.sectionSubject.findFirst({
      where: { id: loadId, campusId, section: { campusId }, subject: { campusId }, term: { campusId } },
      include: {
        subject: {
          include: {
            // MAPEH family: a component load points at its parent (and needs
            // the parent's full component list); a load on the parent itself
            // carries the components directly.
            parentSubject: {
              select: {
                id: true,
                code: true,
                name: true,
                components: {
                  select: { id: true, code: true, name: true },
                  orderBy: { name: 'asc' },
                },
              },
            },
            components: {
              select: { id: true, code: true, name: true },
              orderBy: { name: 'asc' },
            },
          },
        },
        term: true,
        faculty: { select: { id: true, name: true } },
        section: { include: { adviser: { select: { id: true, name: true } } } },
      },
    });
    if (!load) throw new NotFoundException('Teaching load not found');
    if (caller.role === Role.FACULTY && load.facultyId !== caller.sub) {
      throw new ForbiddenException('You can only grade your own classes.');
    }
    // DO 8 s. 2015 — MAPEH aggregates Music/Arts/PE/Health into one learning
    // area. The family links this load to the parent + sibling components so
    // finalize() can roll the components up and the sheet can show the parent
    // grade per learner. Any other subject has no family.
    const mapehParent = load.subject.parentSubject ?? (load.subject.components.length ? load.subject : null);
    const mapehFamily: MapehFamily | null = mapehParent
      ? {
          parentSubjectId: mapehParent.id,
          parentCode: mapehParent.code,
          parentName: mapehParent.name,
          components: mapehParent.components.map((component) => ({
            subjectId: component.id,
            code: component.code,
            name: component.name,
          })),
        }
      : null;
    return {
      loadId: load.id,
      campusId: load.campusId,
      sectionId: load.sectionId,
      sectionName: load.section.name,
      gradeLevel: load.section.gradeLevel,
      levelType: load.section.levelType,
      program: load.section.program,
      subjectId: load.subjectId,
      subjectCode: load.subject.code,
      subjectName: load.subject.name,
      termId: load.termId,
      termCode: load.term.code,
      termType: load.term.type,
      termStartsAt: load.term.startsAt,
      termEndsAt: load.term.endsAt,
      isBasicEd: usesTransmutation(load.section.levelType),
      weightGroup: load.subject.weightGroup,
      mapehFamily,
      schedule: scheduleEntries(load.schedule),
      facultyName: load.faculty?.name ?? null,
      adviserName: load.section.adviser?.name ?? null,
    };
  }

  private async enrollmentIds(tx: Tx, campusId: string, sectionId: string): Promise<string[]> {
    const rows = await tx.enrollment.findMany({
      where: { campusId, sectionId, status: EnrollmentStatus.ENROLLED, student: { campusId }, section: { campusId } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /** Grades of one load in one term — matched by subject + term + enrollment. */
  /** Serialize grade writes and governance transitions for one load. */
  private async lockGradebookLoad(tx: Tx, campusId: string, loadId: string): Promise<void> {
    const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "SectionSubject" WHERE "id" = $1 AND "campusId" = $2 FOR UPDATE', loadId, campusId);
    if (!rows.length) throw new NotFoundException('Teaching load not found');
  }

  /**
   * MAPEH's parent FINAL and family-wide review state span four component
   * loads. Lock every component load in stable ID order so edits, finalization,
   * review, and unlock transitions cannot interleave across siblings.
   */
  private async lockGradebookScope(tx: Tx, scope: GradeScope): Promise<void> {
    if (!scope.mapehFamily) {
      await this.lockGradebookLoad(tx, scope.campusId, scope.loadId);
      return;
    }
    const familyLoads = await tx.sectionSubject.findMany({
      where: {
        campusId: scope.campusId,
        sectionId: scope.sectionId,
        termId: scope.termId,
        subjectId: { in: scope.mapehFamily.components.map((component) => component.subjectId) },
      },
      select: { id: true },
    });
    const loadIds = [...new Set([scope.loadId, ...familyLoads.map((load) => load.id)])].sort();
    for (const loadId of loadIds) await this.lockGradebookLoad(tx, scope.campusId, loadId);
  }

  private async assertMapehFamilyReviewed(tx: Tx, scope: GradeScope): Promise<void> {
    if (!scope.mapehFamily) return;
    const familyLoads = await tx.sectionSubject.findMany({
      where: {
        campusId: scope.campusId,
        sectionId: scope.sectionId,
        termId: scope.termId,
        subjectId: { in: scope.mapehFamily.components.map((component) => component.subjectId) },
      },
      select: { id: true, subjectId: true },
    });
    const loadBySubject = new Map(familyLoads.map((load) => [load.subjectId, load.id]));
    const requiredLoadIds = scope.mapehFamily.components.map((component) => loadBySubject.get(component.subjectId));
    if (requiredLoadIds.some((id) => !id)) {
      throw new ConflictException('The MAPEH record cannot be locked until every component has a teaching load.');
    }
    const reviews = await tx.classRecordReview.findMany({
      where: { campusId: scope.campusId, sectionSubjectId: { in: requiredLoadIds as string[] }, termId: scope.termId },
      select: { sectionSubjectId: true, status: true },
    });
    const reviewedIds = new Set(
      reviews.filter((review) => review.status === ClassRecordReviewStatus.REVIEWED)
        .map((review) => review.sectionSubjectId),
    );
    if (requiredLoadIds.some((id) => !id || !reviewedIds.has(id))) {
      throw new ConflictException('All MAPEH component class records must be reviewed before the learning area can be locked.');
    }
  }

  private gradeWhere(scope: GradeScope, enrollmentIds: string[]): Prisma.GradeWhereInput {
    return {
      campusId: scope.campusId,
      subjectId: scope.subjectId,
      termId: scope.termId,
      enrollmentId: { in: enrollmentIds },
      enrollment: { campusId: scope.campusId, student: { campusId: scope.campusId }, section: { campusId: scope.campusId } },
      subject: { campusId: scope.campusId },
      term: { campusId: scope.campusId },
    };
  }

  private gradeFamilyWhere(scope: GradeScope, enrollmentIds: string[]): Prisma.GradeWhereInput {
    if (!scope.mapehFamily) return this.gradeWhere(scope, enrollmentIds);
    return {
      campusId: scope.campusId,
      subjectId: { in: [...scope.mapehFamily.components.map((component) => component.subjectId), scope.mapehFamily.parentSubjectId] },
      termId: scope.termId,
      enrollmentId: { in: enrollmentIds },
      enrollment: { campusId: scope.campusId, student: { campusId: scope.campusId }, section: { campusId: scope.campusId } },
      subject: { campusId: scope.campusId },
      term: { campusId: scope.campusId },
    };
  }

  private async assertUnlocked(tx: Tx, scope: GradeScope, enrollmentIds: string[]): Promise<void> {
    if (!enrollmentIds.length) return;
    const locked = await tx.grade.findFirst({
      where: { campusId: scope.campusId, ...this.gradeFamilyWhere(scope, enrollmentIds), lockedAt: { not: null } },
      select: { id: true },
    });
    if (locked) {
      throw new ConflictException(
        `${scope.subjectCode} · ${scope.termCode} is locked. Unlock the term before changing grades.`,
      );
    }
  }

  /**
   * The user ids that should see grade-governance events on a campus —
   * active REGISTRAR and CAMPUS_ADMIN logins (the approvals desk). PRINCIPAL
   * reviews too, so it is included when the role exists on this install.
   */
  private async leadershipUserIds(campusId: string): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        campusId,
        active: true,
        role: { in: [Role.REGISTRAR, Role.CAMPUS_ADMIN, Role.PRINCIPAL] },
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  private async recordInTransaction(
    tx: Tx,
    campusId: string,
    caller: AuthUser,
    action: string,
    entity: string,
    entityId: string | null,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.writeInTransaction(tx, {
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action,
      entity,
      entityId,
      meta,
    });
  }

  private async record(
    campusId: string,
    caller: AuthUser,
    action: string,
    entity: string,
    entityId: string | null,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action,
      entity,
      entityId,
      meta,
    });
  }
}
