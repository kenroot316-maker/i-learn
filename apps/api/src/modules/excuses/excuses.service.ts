import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceStatus, ExcuseStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { dayOf } from '../academic/academic.util';
import {
  checkLetterDate,
  Decision,
  storedDecisionNote,
  validateDecision,
} from './excuse-state';
import { CreateExcuseDto, DecideExcuseDto, ListExcusesQueryDto } from './excuses.dto';

type Tx = Prisma.TransactionClient;

/** One row of GET /excuses — the letter plus the human context around it. */
export interface ExcuseLetterView {
  id: string;
  campusId: string;
  studentId: string;
  studentName: string;
  sectionName: string | null;
  date: string;
  reason: string;
  status: ExcuseStatus;
  submittedById: string;
  submittedByName: string;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Filed AFTER the covered day — a retroactive (backfill) excuse. */
  backfilled: boolean;
  createdAt: string;
}

export interface ExcuseListPayload {
  items: ExcuseLetterView[];
  /** Total matching rows regardless of the limit — the UI badge count. */
  total: number;
}

/** GET /excuses/summary — the counts behind the queue badges. */
export interface ExcuseSummary {
  pending: number;
  approved: number;
  rejected: number;
  /** Letters whose covered date is strictly before their filing date. */
  backfilledCount: number;
}

export interface DecideResult extends ExcuseLetterView {
  /** How many AttendanceRecord rows the approval flipped to EXCUSED. */
  attendanceUpdated: number;
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

/** Roles that review excuses campus-wide (H4: adviser/registrar side). */
export const EXCUSE_REVIEWER_ROLES: Role[] = [
  Role.FACULTY,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.CAMPUS_ADMIN,
  Role.SUPER_ADMIN,
];

/**
 * H4 excuse letters — a parent files for a day their child missed, the
 * adviser/registrar decides, and an approval moves that day's attendance
 * records to EXCUSED.
 *
 * Tenant model: ExcuseLetter is a plain-String table (no Prisma relations —
 * see WP-0); the campusId column plus RLS (scripts/db/001-rls.sql) is the
 * tenant boundary, and every handler runs inside withTenant(). Student and
 * guardian joins are done manually for the same reason.
 */
@Injectable()
export class ExcusesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /* --------------------------------- submit --------------------------------- */

  /** POST /excuses — a PARENT files for one of their children (SUPER_ADMIN allowed for testing). */
  async submit(campusId: string, dto: CreateExcuseDto, caller: AuthUser): Promise<ExcuseLetterView> {
    const date = this.parseDate(dto.date);
    // Backfill wave: a letter covers today or a past day, never a future one.
    // A past-day filing is the retroactive case — flagged on the letter so the
    // review queue shows it was filed after the fact.
    const dateCheck = checkLetterDate(date, new Date());
    if ('message' in dateCheck) throw new BadRequestException(dateCheck.message);
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Please tell the school why your child was absent.');

    return withTenant(this.prisma, campusId, async (tx) => {
      // The student must exist on THIS campus — a foreign studentId (guessed or
      // replayed) is a 404, not a cross-tenant write.
      const student = await tx.student.findFirst({
        where: { id: dto.studentId, campusId },
        select: { id: true, person: { select: { firstName: true, lastName: true } } },
      });
      if (!student) throw new NotFoundException('Student not found in this campus.');

      if (caller.role === Role.PARENT) {
        await this.assertOwnChild(tx, caller.sub, dto.studentId);
      }
      // SUPER_ADMIN submits without a Guardian row (testing path) — the campus
      // check above is still the gate.

      // Serialize submissions for this student. The pending-duplicate check
      // below is otherwise check-then-insert: two concurrent parent requests
      // can both observe no letter and create duplicate PENDING rows.
      const [studentLock] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Student"
        WHERE "id" = ${dto.studentId} AND "campusId" = ${campusId}
        FOR UPDATE`;
      if (!studentLock) throw new NotFoundException('Student not found in this campus.');

      const duplicate = await tx.excuseLetter.findFirst({
        where: { campusId, studentId: dto.studentId, date, status: ExcuseStatus.PENDING },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException(
          'An excuse for this date is already awaiting review.',
        );
      }

      const letter = await tx.excuseLetter.create({
        data: {
          campusId,
          studentId: dto.studentId,
          date,
          reason,
          submittedById: caller.sub,
          submittedByName: caller.name ?? caller.email,
          status: ExcuseStatus.PENDING,
          backfilled: dateCheck.backfilled,
        },
      });

      return this.toView(letter, {
        name: `${student.person.firstName} ${student.person.lastName}`,
        sectionName: null,
      });
    }).then(async (view) => {
      await this.record(campusId, caller, 'excuse.submitted', 'ExcuseLetter', view.id, {
        studentId: view.studentId,
        date: view.date,
        backfilled: view.backfilled,
      });
      return view;
    });
  }

  /* ---------------------------------- list ---------------------------------- */

  /**
   * GET /excuses — staff see the campus queue; a PARENT sees only their own
   * children's letters (the GuardianStudent link is the filter, not a filter
   * the client can widen). Ordered PENDING first, then newest first.
   */
  async list(campusId: string, query: ListExcusesQueryDto, caller: AuthUser): Promise<ExcuseListPayload> {
    const take = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.ExcuseLetterWhereInput = { campusId };

      if (caller.role === Role.PARENT) {
        const childIds = await this.childIdsOf(tx, caller.sub, campusId);
        // An empty link list yields an empty result — never a campus-wide read.
        where.studentId = { in: childIds };
        if (query.studentId) {
          // A parent asking for a specific child still only sees their own.
          where.studentId = childIds.includes(query.studentId)
            ? query.studentId
            : { in: [] };
        }
      } else if (query.studentId) {
        where.studentId = query.studentId;
      }
      if (query.status) where.status = query.status;
      // `!== undefined` (not truthiness) — ?backfilled=false is a real filter.
      if (query.backfilled !== undefined) where.backfilled = query.backfilled;

      const [total, rows] = await Promise.all([
        tx.excuseLetter.count({ where }),
        // Apply queue priority in SQL BEFORE take. Sorting after the limit can
        // hide older PENDING letters behind 100 newer decided letters.
        // ExcuseStatus enum order is PENDING, APPROVED, REJECTED.
        tx.excuseLetter.findMany({
          where,
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take,
        }),
      ]);

      const names = await this.studentNameMap(tx, [...new Set(rows.map((r) => r.studentId))]);
      const items = rows
        .map((row) => this.toView(row, names.get(row.studentId) ?? fallbackName(row.studentId)))
        // Prisma cannot order by enum position; PENDING first is the whole point
        // of a review queue, so partition in JS (stable — recency kept within group).
        .sort((a, b) => rank(a.status) - rank(b.status));

      return { items, total };
    });
  }

  /**
   * GET /excuses/summary — the four numbers behind the queue badges (pending /
   * approved / rejected / backfilled), scoped like list(): staff see the campus,
   * a PARENT sees only their own children. Two cheap aggregates, no rows.
   */
  async summary(campusId: string, caller: AuthUser): Promise<ExcuseSummary> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.ExcuseLetterWhereInput = { campusId };
      if (caller.role === Role.PARENT) {
        // Same clamp as list — an empty guardian link yields an empty result.
        where.studentId = { in: await this.childIdsOf(tx, caller.sub, campusId) };
      }
      const [byStatus, backfilledCount] = await Promise.all([
        tx.excuseLetter.groupBy({ by: ['status'], where, _count: { _all: true } }),
        tx.excuseLetter.count({ where: { ...where, backfilled: true } }),
      ]);
      const countOf = (status: ExcuseStatus): number =>
        byStatus.find((group) => group.status === status)?._count._all ?? 0;
      return {
        pending: countOf(ExcuseStatus.PENDING),
        approved: countOf(ExcuseStatus.APPROVED),
        rejected: countOf(ExcuseStatus.REJECTED),
        backfilledCount,
      };
    });
  }

  /** GET /excuses/mine — a PARENT's own submissions with their statuses. */
  async mine(campusId: string, caller: AuthUser): Promise<ExcuseListPayload> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.ExcuseLetterWhereInput = {
        campusId,
        submittedById: caller.sub,
      };
      const [total, rows] = await Promise.all([
        tx.excuseLetter.count({ where }),
        tx.excuseLetter.findMany({ where, orderBy: { createdAt: 'desc' }, take: MAX_LIMIT }),
      ]);
      const names = await this.studentNameMap(tx, [...new Set(rows.map((r) => r.studentId))]);
      return {
        items: rows.map((row) => this.toView(row, names.get(row.studentId) ?? fallbackName(row.studentId))),
        total,
      };
    });
  }

  /* --------------------------------- decide --------------------------------- */

  /**
   * POST /excuses/:id/decide — adviser/registrar/admin verdict. An APPROVAL
   * flips that student's attendance rows for the date to EXCUSED in the same
   * transaction; with no attendance on file the letter is approved and the
   * note says so.
   */
  async decide(campusId: string, id: string, dto: DecideExcuseDto, caller: AuthUser): Promise<DecideResult> {
    const decision: Decision = dto.status;

    const result = await withTenant(this.prisma, campusId, async (tx) => {
      // Serialize competing approve/reject requests. Without a row lock, two
      // reviewers can both read PENDING and each apply a different verdict;
      // the later update would overwrite the first after attendance side
      // effects have already run.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "ExcuseLetter"
        WHERE "id" = ${id} AND "campusId" = ${campusId}
        FOR UPDATE`;
      if (!locked) throw new NotFoundException('Excuse letter not found.');

      const letter = await tx.excuseLetter.findFirst({ where: { id, campusId } });
      if (!letter) throw new NotFoundException('Excuse letter not found.');

      const verdict = validateDecision({
        currentStatus: letter.status,
        decision,
        note: dto.decisionNote,
      });
      if ('status' in verdict) {
        throw verdict.status === 409
          ? new ConflictException(verdict.message)
          : new BadRequestException(verdict.message);
      }

      // AttendanceRecord's optional denormalized studentId is not populated
      // by every writer (the manual sheet and original seed use enrollmentId).
      // Resolve the authoritative student -> enrollment links in this campus,
      // then update the matching class rows by enrollmentId so approvals work
      // for both manual and scan-originated attendance.
      let attendanceUpdated = 0;
      if (decision === 'APPROVED') {
        const enrollments = await tx.enrollment.findMany({
          where: { campusId, studentId: letter.studentId },
          select: { id: true },
        });
        const enrollmentIds = enrollments.map((enrollment) => enrollment.id);
        if (enrollmentIds.length) {
          const flip = await tx.attendanceRecord.updateMany({
            where: {
              campusId,
              enrollmentId: { in: enrollmentIds },
              date: letter.date,
              status: { not: AttendanceStatus.EXCUSED },
            },
            data: { status: AttendanceStatus.EXCUSED },
          });
          attendanceUpdated = flip.count;
        }
      }

      const updated = await tx.excuseLetter.update({
        where: { id: letter.id },
        data: {
          status: decision,
          decidedById: caller.sub,
          decidedByName: caller.name ?? caller.email,
          decidedAt: new Date(),
          decisionNote: storedDecisionNote({
            decision,
            note: dto.decisionNote,
            attendanceUpdated,
          }),
        },
      });

      const names = await this.studentNameMap(tx, [updated.studentId]);
      return {
        view: this.toView(updated, names.get(updated.studentId) ?? fallbackName(updated.studentId)),
        attendanceUpdated,
      };
    });

    await this.record(campusId, caller, 'excuse.decided', 'ExcuseLetter', result.view.id, {
      decision,
      note: result.view.decisionNote ?? undefined,
      studentId: result.view.studentId,
      attendanceUpdated: result.attendanceUpdated,
    });
    if (result.attendanceUpdated > 0) {
      await this.record(campusId, caller, 'attendance.excused', 'AttendanceRecord', null, {
        excuseLetterId: result.view.id,
        studentId: result.view.studentId,
        date: result.view.date,
        count: result.attendanceUpdated,
      });
    }
    // In-app notification (PO wave 2.1): the student and their parents learn
    // the verdict without refreshing the portal. Best-effort by design — a
    // failed emit never undoes the already-durable decision.
    try {
      const recipients = await this.notifications.familyUserIds(campusId, result.view.studentId);
      await this.notifications.emit(campusId, recipients, {
        type: 'EXCUSE_DECISION',
        title: `Excuse letter ${decision.toLowerCase()} — ${result.view.studentName}`,
        body: `${result.view.date}${result.view.decisionNote ? ` · ${result.view.decisionNote}` : ''}`,
        link: '/parent/children',
      });
    } catch {
      // Notifications are best-effort; never fail the decision over one.
    }
    return { ...result.view, attendanceUpdated: result.attendanceUpdated };
  }

  /* -------------------------------- helpers --------------------------------- */

  /** YYYY-MM-DD → date-only UTC Date, or 400. Shared with the attendance sheet. */
  private parseDate(value: string): Date {
    try {
      return dayOf(value);
    } catch {
      throw new BadRequestException('Invalid date — expected YYYY-MM-DD.');
    }
  }

  /** 403 unless GuardianStudent links the caller's Guardian row to this student. */
  private async assertOwnChild(tx: Tx, userId: string, studentId: string): Promise<void> {
    const guardian = await tx.guardian.findFirst({
      where: { userId },
      select: { id: true },
    });
    if (!guardian) {
      throw new ForbiddenException('No guardian record is linked to this account.');
    }
    // Hold the relationship row until the excuse letter commits. This
    // serializes submission against a concurrent guardian-child unlink:
    // if unlink wins, no row is found; if this lock wins, unlink waits.
    const links = await tx.$queryRaw<Array<{ studentId: string }>>`SELECT "studentId" FROM "GuardianStudent" WHERE "guardianId" = ${guardian.id} AND "studentId" = ${studentId} FOR KEY SHARE`;
    if (!links.length) {
      throw new ForbiddenException('You can only submit excuse letters for your own child.');
    }
  }

  /** The student ids behind a PARENT account, locked through the scoped read transaction. */
  private async childIdsOf(tx: Tx, userId: string, campusId: string): Promise<string[]> {
    const guardian = await tx.guardian.findFirst({
      where: { userId, campusId },
      select: { id: true },
    });
    if (!guardian) return [];
    // GuardianStudent has no RLS policy. Join the student to enforce campus
    // scope explicitly, and hold each relationship through the caller's
    // subsequent excuse-letter query so unlink cannot race authorization.
    const links = await tx.$queryRaw<Array<{ studentId: string }>>`
      SELECT gs."studentId"
      FROM "GuardianStudent" gs
      INNER JOIN "Student" s ON s."id" = gs."studentId"
      WHERE gs."guardianId" = ${guardian.id}
        AND s."campusId" = ${campusId}
      FOR KEY SHARE OF gs`;
    return links.map((link) => link.studentId);
  }

  /** studentId → { name, sectionName } from the latest ENROLLED enrollment. */
  private async studentNameMap(
    tx: Tx,
    studentIds: string[],
  ): Promise<Map<string, { name: string; sectionName: string | null }>> {
    const map = new Map<string, { name: string; sectionName: string | null }>();
    if (!studentIds.length) return map;
    // RLS scopes this read to the caller's campus — the id list alone suffices.
    const students = await tx.student.findMany({
      where: { id: { in: studentIds } },
      select: {
        id: true,
        person: { select: { firstName: true, lastName: true } },
        enrollments: {
          where: { status: 'ENROLLED' },
          include: { section: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    for (const s of students) {
      map.set(s.id, {
        name: `${s.person.firstName} ${s.person.lastName}`,
        sectionName: s.enrollments[0]?.section.name ?? null,
      });
    }
    return map;
  }

  private toView(
    letter: {
      id: string;
      campusId: string;
      studentId: string;
      date: Date;
      reason: string;
      status: ExcuseStatus;
      submittedById: string;
      submittedByName: string;
      decidedById: string | null;
      decidedByName: string | null;
      decidedAt: Date | null;
      decisionNote: string | null;
      backfilled: boolean;
      createdAt: Date;
    },
    info: { name: string; sectionName: string | null },
  ): ExcuseLetterView {
    return {
      id: letter.id,
      campusId: letter.campusId,
      studentId: letter.studentId,
      studentName: info.name,
      sectionName: info.sectionName,
      // Date-only wire format, matching what the forms sent.
      date: letter.date.toISOString().slice(0, 10),
      reason: letter.reason,
      status: letter.status,
      submittedById: letter.submittedById,
      submittedByName: letter.submittedByName,
      decidedById: letter.decidedById,
      decidedByName: letter.decidedByName,
      decidedAt: letter.decidedAt ? letter.decidedAt.toISOString() : null,
      decisionNote: letter.decisionNote,
      backfilled: letter.backfilled,
      createdAt: letter.createdAt.toISOString(),
    };
  }

  /** Audit helper — same shape as grading.service.record(). */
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

/** PENDING sorts before everything else (review queue first). */
function rank(status: ExcuseStatus): number {
  return status === ExcuseStatus.PENDING ? 0 : 1;
}

function fallbackName(studentId: string): { name: string; sectionName: string | null } {
  return { name: `Student ${studentId.slice(-6)}`, sectionName: null };
}
