import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  EnrollmentStatus,
  Prisma,
  Role,
  ScanKind,
  ScanResult,
  SessionStatus,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { assertFeatureEnabled } from '../../common/feature-flags';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { dayOf, instantAt, isoDay, monthRange, today } from '../academic/academic.util';
import { AttendanceService } from './attendance.service';
import { OpenSessionDto, ScanLogQueryDto, SessionQueryDto } from './attendance.dto';
import { windowFor } from './attendance-scan.util';

type Tx = Prisma.TransactionClient;

/**
 * Phase 2 — roll-call windows.
 *
 * A session is one class (or one homeroom) on one day. Opening one is the same
 * ownership question the manual sheet already asks, so it goes through
 * `AttendanceService.resolveScope` — a FACULTY caller can only open their own
 * load or the section they advise. Manning a *station* against an already-open
 * session is a different question and is deliberately NOT restricted here; see
 * attendance-scans.service.ts.
 *
 * The one-per-day rule is enforced by the database, not by this code:
 * `AttendanceSession.loadId` is nullable, so the `@@unique` in the schema does
 * not constrain a homeroom row (Postgres treats NULLs as distinct). The real
 * guard is the partial unique index applied from scripts/db/002-indexes.sql,
 * which this service re-reads *after* a P2002 rather than relying on the
 * read-then-write in front of it.
 */
@Injectable()
export class AttendanceSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly audit: AuditService,
  ) {}

  /* --------------------------------- open ---------------------------------- */

  async open(campusId: string, dto: OpenSessionDto, caller: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const date = dto.date ? dayOf(dto.date) : today();

    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.attendance.resolveScope(tx, campusId, caller, dto);

      // A hand-set window wins; otherwise derive it from the timetable rows
      // that actually meet this weekday. A homeroom has no timetable, so it
      // legitimately ends up with no window at all unless one is given.
      const derived = windowFor(date, scope.schedule);
      const startsAt = dto.startsAt ? instantAt(date, dto.startsAt) : derived.startsAt;
      const endsAt = dto.endsAt ? instantAt(date, dto.endsAt) : derived.endsAt;

      // loadId is nullable for homeroom sessions, and PostgreSQL UNIQUE
      // treats NULL values as distinct. Share the same transaction lock key
      // as daily attendance saves so concurrent opens cannot create duplicate
      // homeroom sessions for one campus/section/day.
      const lockKey = `${scope.sectionId}:${scope.loadId ?? 'HOMEROOM'}:${isoDay(date)}`;
      await tx.$queryRaw<Array<{ pg_advisory_xact_lock: null }>>`
        SELECT pg_advisory_xact_lock(hashtext(${campusId}), hashtext(${lockKey}))`;

      const existing = await tx.attendanceSession.findFirst({
        where: { sectionId: scope.sectionId, loadId: scope.loadId, date },
        select: { id: true, status: true },
      });
      if (existing) {
        // Reject rather than silently reuse: a teacher who opens a session has
        // to be told theirs already exists, or two boards run against the same
        // roster and neither shows the whole picture.
        throw new ConflictException(
          existing.status === SessionStatus.OPEN
            ? 'That class already has an open session today.'
            : 'That class already had a session today, and it is closed.',
        );
      }

      let created: Awaited<ReturnType<typeof tx.attendanceSession.create>>;
      try {
        created = await tx.attendanceSession.create({
          data: {
            campusId,
            sectionId: scope.sectionId,
            loadId: scope.loadId,
            date,
            status: SessionStatus.OPEN,
            startsAt,
            endsAt,
            graceMinutes: dto.graceMinutes ?? 15,
            openedById: caller.sub,
          },
        });
      } catch (error) {
        // P2002 = the partial unique index beat us: two opens raced. The
        // database is the guard, so surface it as the same 409 a sequential
        // second open would have produced.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException('That class already has a session today.');
        }
        throw error;
      }
      await this.record(tx, campusId, caller, 'attendance.session.open', created.id, {
        sectionId: created.sectionId,
        loadId: created.loadId,
        date: isoDay(date),
      });
      return created;
    });

    // The same shape `close` and `GET /sessions/:id` return, with `created`
    // added — so a caller holds ONE board shape across all three routes.
    return { ...(await this.board(campusId, result.id, caller)), created: true };
  }

  /* --------------------------------- close --------------------------------- */

  async close(campusId: string, sessionId: string, caller: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const session = await withTenant(this.prisma, campusId, async (tx) => {
      // Lock before checking status so two close requests cannot both report
      // success or emit duplicate close audit events.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "AttendanceSession"
        WHERE "id" = ${sessionId} AND "campusId" = ${campusId}
        FOR UPDATE`;
      if (!locked) throw new NotFoundException('Attendance session not found');

      const found = await tx.attendanceSession.findUnique({
        where: { id: sessionId },
        include: {
          load: { select: { facultyId: true } },
          section: { select: { adviserId: true } },
        },
      });
      if (!found) throw new NotFoundException('Attendance session not found');
      if (
        caller.role === Role.FACULTY &&
        (found.loadId
          ? found.load?.facultyId !== caller.sub
          : found.section.adviserId !== caller.sub)
      ) {
        // Match the ownership rule used when opening a session: a faculty
        // member may close only their own teaching load or advised homeroom.
        throw new NotFoundException('Attendance session not found');
      }
      if (found.status === SessionStatus.CLOSED) {
        throw new ConflictException('That session is already closed.');
      }
      const closed = await tx.attendanceSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.CLOSED, closedAt: new Date() },
      });
      await this.record(tx, campusId, caller, 'attendance.session.close', closed.id, {
        date: isoDay(closed.date),
      });
      return closed;
    });

    return this.board(campusId, sessionId, caller);
  }

  /* --------------------------------- list ---------------------------------- */

  /** Sessions for a day (default today), optionally narrowed to one class. */
  async list(campusId: string, query: SessionQueryDto, caller: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const date = query.date ? dayOf(query.date) : today();
    return withTenant(this.prisma, campusId, async (tx) => {
      // A FACULTY caller sees the sessions they could have opened; leadership
      // sees the campus. This is a read filter, matching how `roster` narrows.
      const isFaculty = caller.role === Role.FACULTY;
      const sessions = await tx.attendanceSession.findMany({
        where: {
          date,
          ...(query.sectionId ? { sectionId: query.sectionId } : {}),
          ...(query.loadId ? { loadId: query.loadId } : {}),
          ...(isFaculty
            ? {
                OR: [
                  { load: { facultyId: caller.sub } },
                  { loadId: null, section: { adviserId: caller.sub } },
                ],
              }
            : {}),
        },
        include: {
          section: { select: { id: true, name: true, gradeLevel: true, levelType: true } },
          load: { include: { subject: { select: { code: true, name: true } } } },
          openedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ openedAt: 'desc' }],
      });

      // The saved mark belongs to the learner's daily class/load, not
      // necessarily to this particular scan session. Count those records so
      // the session list agrees with the live board and manual attendance sheet.
      const recordCounts = sessions.length
        ? await tx.attendanceRecord.findMany({
            where: {
              OR: sessions.map((session) => ({
                date: session.date,
                loadId: session.loadId,
                subjectId: session.load?.subjectId ?? null,
                enrollment: { sectionId: session.sectionId },
              })),
            },
            select: {
              date: true,
              loadId: true,
              subjectId: true,
              enrollment: { select: { sectionId: true } },
            },
          })
        : [];
      const markedByScope = new Map<string, number>();
      for (const record of recordCounts) {
        const key = `${record.enrollment.sectionId}:${record.loadId ?? 'homeroom'}:${record.subjectId ?? 'no-subject'}:${isoDay(record.date)}`;
        markedByScope.set(key, (markedByScope.get(key) ?? 0) + 1);
      }

      return {
        date: isoDay(date),
        isToday: isoDay(date) === isoDay(today()),
        sessions: sessions.map((session) => ({
          id: session.id,
          status: session.status,
          mode: session.mode,
          sectionId: session.sectionId,
          sectionName: session.section.name,
          gradeLevel: session.section.gradeLevel,
          levelType: session.section.levelType,
          loadId: session.loadId,
          subjectCode: session.load?.subject.code ?? null,
          subjectName: session.load?.subject.name ?? null,
          startsAt: session.startsAt,
          endsAt: session.endsAt,
          graceMinutes: session.graceMinutes,
          openedAt: session.openedAt,
          openedByName: session.openedBy?.name ?? null,
          closedAt: session.closedAt,
          marked:
            markedByScope.get(
              `${session.sectionId}:${session.loadId ?? 'homeroom'}:${session.load?.subjectId ?? 'no-subject'}:${isoDay(session.date)}`,
            ) ?? 0,
        })),
      };
    });
  }

  /* --------------------------------- board --------------------------------- */

  /**
   * The live board: the roster as it stands, with each learner's mark and the
   * scans that produced it. Enrolled learners come from `Enrollment`, not from
   * the scans — so a learner who has not scanned in is *present in the list and
   * visibly unmarked*, rather than merely absent from it.
   */
  async board(campusId: string, sessionId: string, caller?: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    return withTenant(this.prisma, campusId, async (tx) => {
      const session = await tx.attendanceSession.findUnique({
        where: { id: sessionId },
        include: {
          section: { select: { id: true, name: true, gradeLevel: true, levelType: true, program: true, adviserId: true } },
          load: { include: { subject: { select: { code: true, name: true } } } },
          openedBy: { select: { id: true, name: true } },
        },
      });
      if (!session) throw new NotFoundException('Attendance session not found');

      if (
        caller &&
        caller.role === Role.FACULTY &&
        (session.loadId
          ? session.load?.facultyId !== caller.sub
          : session.section.adviserId !== caller.sub)
      ) {
        // Keep board access aligned with resolveScope: owning a section does
        // not grant access to another teacher's subject-load session.
        throw new NotFoundException('Attendance session not found');
      }

      const enrollments = await tx.enrollment.findMany({
        where: { sectionId: session.sectionId, status: EnrollmentStatus.ENROLLED },
        include: { student: { include: { person: true } } },
        orderBy: [
          { student: { person: { lastName: 'asc' } } },
          { student: { person: { firstName: 'asc' } } },
        ],
      });

      // Attendance is one daily record per learner and class/load, not one
      // record per scan session. Include manual marks too, even when they have
      // no sessionId, so the live board agrees with the teacher's attendance sheet.
      const records = await tx.attendanceRecord.findMany({
        where: {
          enrollmentId: { in: enrollments.map((row) => row.id) },
          date: session.date,
          loadId: session.loadId,
          subjectId: session.load?.subjectId ?? null,
        },
        select: {
          id: true,
          enrollmentId: true,
          status: true,
          timeIn: true,
          timeOut: true,
          minutesLate: true,
          note: true,
        },
      });
      const byEnrollment = new Map(records.map((row) => [row.enrollmentId, row]));

      const scans = await tx.attendanceScan.findMany({
        where: { sessionId: session.id },
        include: {
          student: { include: { person: true } },
          staffUser: { select: { id: true, name: true } },
          scannedBy: { select: { id: true, name: true } },
        },
        orderBy: { scannedAt: 'desc' },
        take: 50,
      });

      // Keep actual accepted IN scans separate from the daily attendance
      // mark: a teacher may mark a learner manually without an ID scan.
      const acceptedIns = await tx.attendanceScan.findMany({
        where: {
          sessionId: session.id,
          result: ScanResult.ACCEPTED,
          kind: ScanKind.IN,
          studentId: { not: null },
        },
        select: { studentId: true, scannedAt: true },
      });
      const scannedAtByStudentId = new Map<string, Date>();
      for (const scan of acceptedIns) {
        if (scan.studentId) scannedAtByStudentId.set(scan.studentId, scan.scannedAt);
      }

      const rows = enrollments.map((enrollment) => {
        const record = byEnrollment.get(enrollment.id) ?? null;
        return {
          enrollmentId: enrollment.id,
          studentId: enrollment.studentId,
          lrn: enrollment.student.lrn,
          firstName: enrollment.student.person.firstName,
          lastName: enrollment.student.person.lastName,
          middleName: enrollment.student.person.middleName,
          sex: enrollment.student.person.sex,
          status: record?.status ?? null,
          timeIn: record?.timeIn ?? null,
          scannedAt: scannedAtByStudentId.get(enrollment.studentId) ?? null,
          timeOut: record?.timeOut ?? null,
          minutesLate: record?.minutesLate ?? null,
          note: record?.note ?? null,
          marked: record !== null,
          scanned: scannedAtByStudentId.has(enrollment.studentId),
        };
      });

      const marked = rows.filter((row) => row.marked).length;
      const present = rows.filter(
        (row) => row.status === AttendanceStatus.PRESENT || row.status === AttendanceStatus.LATE,
      ).length;

      return {
        session: {
          id: session.id,
          status: session.status,
          mode: session.mode,
          date: isoDay(session.date),
          sectionId: session.sectionId,
          sectionName: session.section.name,
          gradeLevel: session.section.gradeLevel,
          levelType: session.section.levelType,
          program: session.section.program,
          loadId: session.loadId,
          subjectCode: session.load?.subject.code ?? null,
          subjectName: session.load?.subject.name ?? null,
          startsAt: session.startsAt,
          endsAt: session.endsAt,
          graceMinutes: session.graceMinutes,
          openedAt: session.openedAt,
          openedByName: session.openedBy?.name ?? null,
          closedAt: session.closedAt,
        },
        rows,
        scans: scans.map((scan) => ({
          id: scan.id,
          kind: scan.kind,
          result: scan.result,
          idValue: scan.idValue,
          scannedAt: scan.scannedAt,
          deviceLabel: scan.deviceLabel,
          scannedByName: scan.scannedBy?.name ?? null,
          personName: scan.student
            ? `${scan.student.person.firstName} ${scan.student.person.lastName}`.trim()
            : scan.staffUser?.name ?? null,
        })),
        summary: {
          total: rows.length,
          marked,
          unmarked: rows.length - marked,
          coverageRate: rows.length ? Math.round((marked / rows.length) * 1000) / 10 : null,
          present: rows.filter((row) => row.status === AttendanceStatus.PRESENT).length,
          late: rows.filter((row) => row.status === AttendanceStatus.LATE).length,
          absent: rows.filter((row) => row.status === AttendanceStatus.ABSENT).length,
          excused: rows.filter((row) => row.status === AttendanceStatus.EXCUSED).length,
          rate: marked ? Math.round((present / marked) * 1000) / 10 : null,
        },
      };
    });
  }

  /* -------------------------------- scan log ------------------------------- */

  /**
   * The ledger, read back. Rejections are in here on purpose: "why did this
   * badge not work at 07:42" is answerable only if the refusals were kept.
   */
  async scanLog(campusId: string, query: ScanLogQueryDto, caller: AuthUser) {
    // YYYY-MM-DD values sort lexicographically; reject inverted ranges before querying.
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('\"from\" must be on or before \"to\".');
    }

    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const to = query.to ? dayOf(query.to) : today();
    const from = query.from ? dayOf(query.from) : new Date(to.getTime() - 6 * 86_400_000);
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 200);

    return withTenant(this.prisma, campusId, async (tx) => {
      const scans = await tx.attendanceScan.findMany({
        where: {
          ...(query.sessionId ? { sessionId: query.sessionId } : {}),
          ...(caller.role === Role.FACULTY
            ? {
                session: {
                  is: {
                    OR: [
                      { load: { facultyId: caller.sub } },
                      { loadId: null, section: { adviserId: caller.sub } },
                    ],
                  },
                },
              }
            : {}),
          scannedAt: { gte: from, lt: new Date(to.getTime() + 86_400_000) },
        },
        include: {
          student: { include: { person: true } },
          staffUser: { select: { id: true, name: true } },
          scannedBy: { select: { id: true, name: true } },
          session: { include: { section: { select: { name: true } } } },
        },
        orderBy: { scannedAt: 'desc' },
        take: limit,
      });

      const rejected = scans.filter((scan) => scan.result !== 'ACCEPTED');

      return {
        from: isoDay(from),
        to: isoDay(to),
        scans: scans.map((scan) => ({
          id: scan.id,
          kind: scan.kind,
          result: scan.result,
          idValue: scan.idValue,
          scannedAt: scan.scannedAt,
          deviceLabel: scan.deviceLabel,
          personName: scan.student
            ? `${scan.student.person.firstName} ${scan.student.person.lastName}`.trim()
            : scan.staffUser?.name ?? null,
          scannedByName: scan.scannedBy?.name ?? null,
          sessionId: scan.sessionId,
          sectionName: scan.session?.section.name ?? null,
        })),
        summary: {
          total: scans.length,
          accepted: scans.length - rejected.length,
          rejected: rejected.length,
        },
      };
    });
  }

  /* -------------------------------- staff view ----------------------------- */

  /** A staff member's own attendance for a month, against their work schedule. */
  async staffMonth(campusId: string, caller: AuthUser, month: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const { start, end, days } = monthRange(month);
    return withTenant(this.prisma, campusId, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: caller.sub },
        select: { id: true, name: true, employeeNo: true, workSchedule: true },
      });
      if (!user) throw new NotFoundException('Account not found');

      const rows = await tx.staffAttendance.findMany({
        where: { userId: caller.sub, date: { gte: start, lt: end } },
        orderBy: { date: 'asc' },
      });

      return {
        month,
        employeeNo: user.employeeNo,
        name: user.name,
        workSchedule: user.workSchedule ?? null,
        days,
        rows: rows.map((row) => ({
          date: isoDay(row.date),
          timeIn: row.timeIn,
          timeOut: row.timeOut,
          minutesLate: row.minutesLate,
          status: row.status,
          method: row.method,
          note: row.note,
        })),
        summary: {
          recorded: rows.length,
          present: rows.filter((row) => row.status === AttendanceStatus.PRESENT).length,
          late: rows.filter((row) => row.status === AttendanceStatus.LATE).length,
          absent: rows.filter((row) => row.status === AttendanceStatus.ABSENT).length,
          excused: rows.filter((row) => row.status === AttendanceStatus.EXCUSED).length,
        },
      };
    });
  }

  /* -------------------------- staff day (oversight) ------------------------ */

  /**
   * The whole campus's staff attendance for one day.
   *
   * Every *active staff account* is listed, not just the ones with a row — for
   * the same reason the class board reads `Enrollment` rather than the scans.
   * "Who has not timed in" is the question a principal actually has, and it is
   * unanswerable from a list of people who did.
   */
  async staffDay(campusId: string, date?: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const day = date ? dayOf(date) : today();
    return withTenant(this.prisma, campusId, async (tx) => {
      const staff = await tx.user.findMany({
        where: {
          campusId,
          active: true,
          role: { notIn: [Role.STUDENT, Role.PARENT] },
        },
        select: { id: true, name: true, role: true, employeeNo: true, workSchedule: true },
        orderBy: [{ name: 'asc' }],
      });

      const marks = await tx.staffAttendance.findMany({
        where: { date: day },
        select: {
          userId: true,
          status: true,
          timeIn: true,
          timeOut: true,
          minutesLate: true,
          method: true,
          note: true,
        },
      });
      const byUser = new Map(marks.map((mark) => [mark.userId, mark]));

      const rows = staff.map((member) => {
        const mark = byUser.get(member.id) ?? null;
        return {
          userId: member.id,
          name: member.name,
          role: member.role,
          employeeNo: member.employeeNo,
          workSchedule: member.workSchedule ?? null,
          recorded: mark !== null,
          status: mark?.status ?? null,
          timeIn: mark?.timeIn ?? null,
          timeOut: mark?.timeOut ?? null,
          minutesLate: mark?.minutesLate ?? null,
          method: mark?.method ?? null,
          note: mark?.note ?? null,
        };
      });

      const withRow = rows.filter((row) => row.recorded);
      const countOf = (status: AttendanceStatus) =>
        withRow.filter((row) => row.status === status).length;

      return {
        date: isoDay(day),
        isToday: isoDay(day) === isoDay(today()),
        rows,
        summary: {
          staff: rows.length,
          recorded: withRow.length,
          // Deliberately "not recorded", not "absent": nobody has marked them
          // either way yet, and calling that absence would be a claim the data
          // does not support.
          notIn: rows.length - withRow.length,
          present: countOf(AttendanceStatus.PRESENT),
          late: countOf(AttendanceStatus.LATE),
          absent: countOf(AttendanceStatus.ABSENT),
          excused: countOf(AttendanceStatus.EXCUSED),
        },
      };
    });
  }

  /* -------------------------------- helpers -------------------------------- */

  private async record(
    tx: Tx,
    campusId: string,
    caller: AuthUser,
    action: string,
    entityId: string | null,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.writeInTransaction(tx, {
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action,
      entity: 'AttendanceSession',
      entityId,
      meta,
    });
  }
}
