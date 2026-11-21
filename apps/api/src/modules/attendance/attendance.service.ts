import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AcademicLevelType,
  AttendanceMode,
  AttendanceStatus,
  EnrollmentStatus,
  Prisma,
  Role,
  TermType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import {
  ScheduleEntry,
  dayOf,
  isoDay,
  monthRange,
  scheduleEntries,
  today,
  weekdayCode,
} from '../academic/academic.util';
import {
  AttendanceRowDto,
  MarkAttendanceDto,
  RosterQueryDto,
  Sf2QueryDto,
  SummaryQueryDto,
} from './attendance.dto';

type Tx = Prisma.TransactionClient;

/** One learner-day mark in the SF2 matrix, with where it came from. */
interface DayMark {
  status: AttendanceStatus;
  source: 'HOMEROOM' | 'SUBJECT';
}

/** Resolved attendance context — a subject load, or a homeroom section. */
interface Scope {
  kind: 'load' | 'section';
  sectionId: string;
  sectionName: string;
  gradeLevel: string;
  levelType: AcademicLevelType;
  program: string | null;
  capacity: number;
  loadId: string | null;
  subjectId: string | null;
  subjectCode: string | null;
  subjectName: string | null;
  term: { id: string; code: string; type: TermType; startsAt: Date; endsAt: Date } | null;
  schedule: ScheduleEntry[];
  facultyName: string | null;
  adviserName: string | null;
}

const STATUS_LETTER: Record<AttendanceStatus, string> = {
  PRESENT: 'P',
  LATE: 'L',
  ABSENT: 'A',
  EXCUSED: 'E',
};

/** Absent beats late beats excused beats present when folding a day's marks. */
const SEVERITY: Record<AttendanceStatus, number> = {
  ABSENT: 3,
  LATE: 2,
  EXCUSED: 1,
  PRESENT: 0,
};

/**
 * M5/M7 attendance: the faculty daily/subject sheet (roster + one save for the
 * whole class and date), per-learner summaries, and the DepEd SF2 Daily
 * Attendance report.
 *
 * The schema's `@@unique([enrollmentId, loadId, date])` has a NULLABLE loadId
 * and PostgreSQL treats NULL as distinct in a unique index, so `ON CONFLICT`
 * (Prisma `upsert`) can never match a homeroom row. Every write here therefore
 * reads the existing rows for the day and issues an explicit update or create.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* --------------------------------- roster -------------------------------- */

  async roster(campusId: string, query: RosterQueryDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, query);
      const date = query.date ? dayOf(query.date) : today();
      const enrollments = await this.loadRoster(tx, campusId, scope.sectionId);
      const ids = enrollments.map((row) => row.id);
      const existing = await this.findMarks(tx, ids, date, scope);
      const byEnrollment = new Map(existing.map((row) => [row.enrollmentId, row]));

      const rows = enrollments.map((enrollment) => {
        const mark = byEnrollment.get(enrollment.id);
        return {
          enrollmentId: enrollment.id,
          studentId: enrollment.studentId,
          lrn: enrollment.student.lrn,
          firstName: enrollment.student.person.firstName,
          lastName: enrollment.student.person.lastName,
          middleName: enrollment.student.person.middleName,
          sex: enrollment.student.person.sex,
          status: mark?.status ?? null,
          note: mark?.note ?? null,
          recordedAt: mark?.createdAt ?? null,
        };
      });

      const marks = existing.length;
      const present = rows.filter(
        (row) => row.status === AttendanceStatus.PRESENT || row.status === AttendanceStatus.LATE,
      ).length;
      const todayDate = today();
      return {
        date: isoDay(date),
        isToday: isoDay(date) === isoDay(todayDate),
        isFuture: date > todayDate,
        schoolDay: isSchoolDay(date),
        saved: marks > 0,
        savedAt:
          existing.length > 0
            ? existing.map((row) => row.createdAt).sort((a, b) => b.getTime() - a.getTime())[0]
            : null,
        scope,
        rows,
        summary: {
          total: rows.length,
          marked: marks,
          unmarked: rows.length - marks,
          coverageRate: rows.length ? Math.round((marks / rows.length) * 1000) / 10 : null,
          present: rows.filter((row) => row.status === AttendanceStatus.PRESENT).length,
          late: rows.filter((row) => row.status === AttendanceStatus.LATE).length,
          absent: rows.filter((row) => row.status === AttendanceStatus.ABSENT).length,
          excused: rows.filter((row) => row.status === AttendanceStatus.EXCUSED).length,
          rate: marks ? Math.round((present / marks) * 1000) / 10 : null,
        },
      };
    });
  }

  /* ---------------------------------- save --------------------------------- */

  /** One save for the whole class and date. Unlisted learners are left alone. */
  async mark(campusId: string, dto: MarkAttendanceDto, caller: AuthUser) {
    const date = dayOf(dto.date);
    const todayDate = today();
    if (date > todayDate) {
      throw new BadRequestException('Attendance cannot be recorded for a future date.');
    }

    const wanted = new Map<string, AttendanceRowDto>();
    for (const row of dto.records) {
      if (wanted.has(row.enrollmentId)) {
        throw new BadRequestException(
          'The attendance submission contains the same learner more than once.',
        );
      }
      wanted.set(row.enrollmentId, row);
    }

    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, dto);
      // Homeroom attendance has a nullable loadId, so PostgreSQL's ordinary
      // unique constraint cannot prevent duplicate rows from concurrent saves.
      // Serialize saves for this campus/section/scope/day before reading marks.
      const lockKey = `${scope.sectionId}:${scope.loadId ?? 'HOMEROOM'}:${isoDay(date)}`;
      await tx.$queryRaw<Array<{ pg_advisory_xact_lock: null }>>`
        SELECT pg_advisory_xact_lock(hashtext(${campusId}), hashtext(${lockKey}))`;
      const enrollments = await tx.enrollment.findMany({
        where: {
          campusId,
          sectionId: scope.sectionId,
          status: EnrollmentStatus.ENROLLED,
          student: { campusId },
        },
        select: { id: true, studentId: true },
      });
      if (!enrollments.length) {
        throw new BadRequestException(`No learners are enrolled in ${scope.sectionName}.`);
      }
      const studentByEnrollment = new Map(enrollments.map((row) => [row.id, row.studentId]));
      const strays = [...wanted.keys()].filter((id) => !studentByEnrollment.has(id));
      if (strays.length) {
        throw new BadRequestException(
          'Some learners in this submission are not enrolled in the section.',
        );
      }

      // Manual roster saves and ID scans must coordinate on the same daily
      // attendance-record lock. The section/day lock above serializes manual
      // batches with each other, but scans lock per learner and do not take
      // that batch lock. Acquire the shared per-record lock in stable order so
      // a manual save cannot race a scan into duplicate homeroom rows or lose
      // one writer's status update.
      const recordScope = scope.loadId ?? 'homeroom';
      for (const enrollmentId of [...wanted.keys()].sort()) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(
          hashtext(${`student-attendance:${campusId}:${enrollmentId}:${recordScope}:${isoDay(date)}`})
        )`;
      }

      const existing = await this.findMarks(tx, [...studentByEnrollment.keys()], date, scope);
      const byEnrollment = new Map(existing.map((row) => [row.enrollmentId, row]));
      const tally = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 };
      let created = 0;
      let updated = 0;
      const changes: Array<Record<string, unknown>> = [];

      for (const [enrollmentId, row] of wanted) {
        tally[row.status] += 1;
        const current = byEnrollment.get(enrollmentId);
        if (current) {
          if (
            current.status === row.status &&
            row.note === undefined &&
            current.source === AttendanceMode.MANUAL
          ) continue;
          const nextNote = row.note !== undefined ? row.note || null : current.note;
          await tx.attendanceRecord.update({
            where: { id: current.id },
            data: {
              status: row.status,
              // A teacher's later correction becomes the current source of the
              // mark. Keep any scan timestamps and session link as supporting
              // history, but do not continue labelling the corrected status
              // as if the scanner made the final decision.
              source: AttendanceMode.MANUAL,
              ...(row.note !== undefined ? { note: nextNote } : {}),
              recordedById: caller.sub,
            },
          });
          changes.push({ operation: 'UPDATED', recordId: current.id, enrollmentId, before: { status: current.status, note: current.note, source: current.source }, after: { status: row.status, note: nextNote, source: AttendanceMode.MANUAL } });
          updated += 1;
        } else {
          const inserted = await tx.attendanceRecord.create({
            data: {
              campusId,
              enrollmentId,
              studentId: studentByEnrollment.get(enrollmentId) ?? null,
              subjectId: scope.subjectId,
              loadId: scope.loadId,
              date,
              status: row.status,
              note: row.note || null,
              recordedById: caller.sub,
            },
            select: { id: true },
          });
          changes.push({ operation: 'CREATED', recordId: inserted.id, enrollmentId, before: null, after: { status: row.status, note: row.note || null } });
          created += 1;
        }
      }
      return { scope, created, updated, tally, changes };
    });

    await this.record(campusId, caller, 'attendance.marked', 'AttendanceRecord', null, {
      date: isoDay(date),
      kind: result.scope.kind,
      sectionId: result.scope.sectionId,
      sectionName: result.scope.sectionName,
      loadId: result.scope.loadId,
      subjectCode: result.scope.subjectCode,
      created: result.created,
      updated: result.updated,
      changes: result.changes,
      present: result.tally.PRESENT,
      late: result.tally.LATE,
      absent: result.tally.ABSENT,
      excused: result.tally.EXCUSED,
    });

    return {
      date: isoDay(date),
      scope: result.scope,
      created: result.created,
      updated: result.updated,
      saved: result.created + result.updated,
      tally: result.tally,
    };
  }

  /* -------------------------------- summary -------------------------------- */

  /** Per-learner attendance totals for a load or section over a date range. */
  async summary(campusId: string, query: SummaryQueryDto, caller: AuthUser) {
    // YYYY-MM-DD values sort lexicographically, so reject inverted ranges
    // before opening a tenant transaction or issuing a database query.
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('"from" must be on or before "to".');
    }

    return withTenant(this.prisma, campusId, async (tx) => {
      const scope = await this.resolveScope(tx, campusId, caller, query);
      const enrollments = await this.loadRoster(tx, campusId, scope.sectionId);
      const ids = enrollments.map((row) => row.id);

      const where: Prisma.AttendanceRecordWhereInput = { loadId: scope.loadId };
      if (scope.subjectId) where.subjectId = scope.subjectId;
      if (ids.length) where.enrollmentId = { in: ids };
      if (query.from || query.to) {
        const range: Prisma.DateTimeFilter = {};
        if (query.from) range.gte = dayOf(query.from);
        if (query.to) range.lte = dayOf(query.to);
        where.date = range;
      }

      const records = ids.length
        ? await tx.attendanceRecord.findMany({
            where,
            select: { enrollmentId: true, status: true },
          })
        : [];
      const byEnrollment = new Map<string, Record<AttendanceStatus, number>>();
      for (const record of records) {
        const bucket =
          byEnrollment.get(record.enrollmentId) ??
          { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 };
        bucket[record.status] += 1;
        byEnrollment.set(record.enrollmentId, bucket);
      }

      const rows = enrollments.map((enrollment, index) => {
        const counts =
          byEnrollment.get(enrollment.id) ?? { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 };
        const total = counts.PRESENT + counts.LATE + counts.ABSENT + counts.EXCUSED;
        return {
          no: index + 1,
          enrollmentId: enrollment.id,
          studentId: enrollment.studentId,
          lrn: enrollment.student.lrn,
          firstName: enrollment.student.person.firstName,
          lastName: enrollment.student.person.lastName,
          name: `${enrollment.student.person.lastName}, ${enrollment.student.person.firstName}`,
          sex: enrollment.student.person.sex,
          ...counts,
          total,
          rate: total ? Math.round(((counts.PRESENT + counts.LATE) / total) * 1000) / 10 : null,
        };
      });

      const totals = rows.reduce(
        (acc, row) => ({
          PRESENT: acc.PRESENT + row.PRESENT,
          LATE: acc.LATE + row.LATE,
          ABSENT: acc.ABSENT + row.ABSENT,
          EXCUSED: acc.EXCUSED + row.EXCUSED,
          total: acc.total + row.total,
        }),
        { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0 },
      );

      return {
        scope,
        from: query.from ?? null,
        to: query.to ?? null,
        rows,
        totals: {
          ...totals,
          rate: totals.total
            ? Math.round(((totals.PRESENT + totals.LATE) / totals.total) * 1000) / 10
            : null,
        },
      };
    });
  }

  /* ---------------------------------- SF2 ---------------------------------- */

  /**
   * DepEd School Form 2 — Daily Attendance Report of Learners for one section
   * and month. The day's mark for a learner is the homeroom record when one
   * exists, otherwise the most severe subject mark of that day; each cell
   * reports which of the two it came from so the printed form is auditable.
   */
  async sf2(campusId: string, query: Sf2QueryDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const section = await tx.section.findUnique({
        where: { id: query.sectionId },
        include: {
          adviser: { select: { name: true } },
          academicYear: true,
          campus: { select: { id: true, name: true, slug: true } },
        },
      });
      if (!section) throw new NotFoundException('Section not found');

      const { start, end, days } = monthRange(query.month);
      const enrollments = await tx.enrollment.findMany({
        where: { sectionId: query.sectionId, status: EnrollmentStatus.ENROLLED },
        include: { student: { include: { person: true } } },
      });
      const ids = enrollments.map((row) => row.id);
      const records = ids.length
        ? await tx.attendanceRecord.findMany({
            where: { enrollmentId: { in: ids }, date: { gte: start, lt: end } },
            select: { enrollmentId: true, date: true, status: true, loadId: true },
          })
        : [];

      // enrollmentId → 'YYYY-MM-DD' → the day's mark
      const byEnrollment = new Map<string, Map<string, DayMark>>();
      for (const record of records) {
        const key = isoDay(record.date);
        const dayMap = byEnrollment.get(record.enrollmentId) ?? new Map<string, DayMark>();
        const current = dayMap.get(key);
        const source: 'HOMEROOM' | 'SUBJECT' = record.loadId === null ? 'HOMEROOM' : 'SUBJECT';
        if (!current) {
          dayMap.set(key, { status: record.status, source });
        } else if (current.source === 'SUBJECT' && source === 'HOMEROOM') {
          dayMap.set(key, { status: record.status, source });
        } else if (
          current.source === source &&
          SEVERITY[record.status] > SEVERITY[current.status]
        ) {
          dayMap.set(key, { status: record.status, source });
        }
        byEnrollment.set(record.enrollmentId, dayMap);
      }

      const todayDate = today();
      const columns: Array<{ date: string; day: string; weekday: string; future: boolean }> = [];
      for (let day = 1; day <= days; day += 1) {
        const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), day));
        if (!isSchoolDay(date)) continue;
        columns.push({
          date: isoDay(date),
          day: String(day).padStart(2, '0'),
          weekday: weekdayCode(date),
          future: date > todayDate,
        });
      }

      const enrollmentByStudent = new Map(enrollments.map((row) => [row.studentId, row.id]));
      const rows = enrollments
        .map((enrollment) => enrollment.student)
        .map((student) => ({ student }))
        .sort((a, b) =>
          `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
            `${b.student.person.lastName} ${b.student.person.firstName}`,
          ),
        )
        .map(({ student }, index) => {
          const marks: Record<string, { code: string; source: string }> = {};
          const counts = { present: 0, late: 0, absent: 0, excused: 0, marked: 0 };
          const enrollmentId = enrollmentByStudent.get(student.id);
          const dayMap = enrollmentId ? byEnrollment.get(enrollmentId) : undefined;
          for (const column of columns) {
            const mark = dayMap?.get(column.date);
            if (!mark) {
              marks[column.date] = { code: '', source: 'NONE' };
              continue;
            }
            marks[column.date] = { code: STATUS_LETTER[mark.status], source: mark.source };
            counts.marked += 1;
            if (mark.status === AttendanceStatus.PRESENT) counts.present += 1;
            else if (mark.status === AttendanceStatus.LATE) counts.late += 1;
            else if (mark.status === AttendanceStatus.ABSENT) counts.absent += 1;
            else counts.excused += 1;
          }
          return {
            no: index + 1,
            studentId: student.id,
            lrn: student.lrn,
            lastName: student.person.lastName,
            firstName: student.person.firstName,
            middleName: student.person.middleName,
            name: `${student.person.lastName}, ${student.person.firstName}`,
            sex: student.person.sex,
            marks,
            ...counts,
          };
        });

      return {
        school: { name: section.campus.name, slug: section.campus.slug },
        section: {
          id: section.id,
          name: section.name,
          gradeLevel: section.gradeLevel,
          levelType: section.levelType,
          program: section.program,
          adviserName: section.adviser?.name ?? null,
        },
        academicYear: { code: section.academicYear.code },
        month: query.month,
        columns,
        rows,
        legend: Object.entries(STATUS_LETTER).map(([status, letter]) => ({ status, letter })),
        summary: {
          male: rows.filter((row) => row.sex?.toUpperCase().startsWith('M')).length,
          female: rows.filter((row) => row.sex?.toUpperCase().startsWith('F')).length,
          total: rows.length,
          schoolDays: columns.length,
          classDays: columns.filter((column) => !column.future).length,
        },
      };
    });
  }

  /* -------------------------------- helpers -------------------------------- */

  /**
   * Resolve a load or homeroom section into an attendance scope, enforcing
   * ownership: a FACULTY caller may only reach their own load or the section
   * they advise. Public so the Phase 2 session service reuses this one check
   * rather than growing a second, drift-prone copy of it.
   */
  async resolveScope(
    tx: Tx,
    campusId: string,
    caller: AuthUser,
    ref: { loadId?: string; sectionId?: string },
  ): Promise<Scope> {
    if (!ref.loadId && !ref.sectionId) {
      throw new BadRequestException('Pass a loadId (subject class) or a sectionId (homeroom).');
    }

    if (ref.loadId) {
      const load = await tx.sectionSubject.findFirst({
        where: { id: ref.loadId, section: { campusId } },
        include: {
          subject: true,
          term: true,
          faculty: { select: { id: true, name: true } },
          section: {
            include: { adviser: { select: { id: true, name: true } } },
          },
        },
      });
      if (!load) throw new NotFoundException('Teaching load not found');
      if (caller.role === Role.FACULTY && load.facultyId !== caller.sub) {
        throw new ForbiddenException('You can only take attendance for your own classes.');
      }
      if (ref.sectionId && ref.sectionId !== load.sectionId) {
        throw new BadRequestException('That section does not match the teaching load.');
      }
      return {
        kind: 'load',
        sectionId: load.sectionId,
        sectionName: load.section.name,
        gradeLevel: load.section.gradeLevel,
        levelType: load.section.levelType,
        program: load.section.program,
        capacity: load.section.capacity,
        loadId: load.id,
        subjectId: load.subjectId,
        subjectCode: load.subject.code,
        subjectName: load.subject.name,
        term: {
          id: load.term.id,
          code: load.term.code,
          type: load.term.type,
          startsAt: load.term.startsAt,
          endsAt: load.term.endsAt,
        },
        schedule: scheduleEntries(load.schedule),
        facultyName: load.faculty?.name ?? null,
        adviserName: load.section.adviser?.name ?? null,
      };
    }

    const section = await tx.section.findFirst({
      where: { id: ref.sectionId!, campusId },
      include: { adviser: { select: { id: true, name: true } } },
    });
    if (!section) throw new NotFoundException('Section not found');
    if (caller.role === Role.FACULTY && section.adviserId !== caller.sub) {
      throw new ForbiddenException('Homeroom attendance is taken by the class adviser.');
    }
    return {
      kind: 'section',
      sectionId: section.id,
      sectionName: section.name,
      gradeLevel: section.gradeLevel,
      levelType: section.levelType,
      program: section.program,
      capacity: section.capacity,
      loadId: null,
      subjectId: null,
      subjectCode: null,
      subjectName: null,
      term: null,
      schedule: [],
      facultyName: null,
      adviserName: section.adviser?.name ?? null,
    };
  }

  private loadRoster(tx: Tx, campusId: string, sectionId: string) {
    return tx.enrollment.findMany({
      where: {
        campusId,
        sectionId,
        status: EnrollmentStatus.ENROLLED,
        student: { campusId },
      },
      include: { student: { include: { person: true } } },
      orderBy: [{ student: { person: { lastName: 'asc' } } }, { student: { person: { firstName: 'asc' } } }],
    });
  }

  /**
   * Existing marks for a day, matched on the nullable (loadId, subjectId) pair.
   * Never use `upsert` here: NULL is distinct in a unique index, so the
   * generated ON CONFLICT clause would never match a homeroom row.
   */
  private findMarks(tx: Tx, enrollmentIds: string[], date: Date, scope: Scope) {
    if (!enrollmentIds.length) {
      return Promise.resolve(
        [] as Array<{
          id: string;
          enrollmentId: string;
          status: AttendanceStatus;
          note: string | null;
          source: AttendanceMode;
          createdAt: Date;
        }>,
      );
    }
    return tx.attendanceRecord.findMany({
      where: {
        enrollmentId: { in: enrollmentIds },
        date,
        loadId: scope.loadId,
        subjectId: scope.subjectId,
      },
      select: { id: true, enrollmentId: true, status: true, note: true, source: true, createdAt: true },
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

function isSchoolDay(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}
