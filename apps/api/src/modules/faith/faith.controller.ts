import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  FormationEventKind,
  Prisma,
  SacramentType,
  ServiceLogStatus,
  Role,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { audit, parseDate, parseDay } from '../portal/tenant-helpers';
import { assertFaithEnabled } from './faith-gate';
import {
  decryptSacramentData,
  encryptSacramentData,
  getActiveSacramentStudentLookupHash,
  getSacramentStudentLookupHashes,
  type SacramentPayload,
} from './sacrament-crypto';

function sacramentApiRecord<T extends { encryptedData?: string | null; legacyStudentId?: string | null; studentLookupHash?: string | null }>(
  record: T,
  payload: SacramentPayload,
  student?: unknown,
) {
  const {
    encryptedData: _encryptedData,
    legacyStudentId: _legacyStudentId,
    studentLookupHash: _studentLookupHash,
    ...safeRecord
  } = record;
  return {
    ...safeRecord,
    studentId: payload.studentId,
    type: payload.type as SacramentType,
    churchName: payload.churchName,
    date: payload.date ? new Date(payload.date) : null,
    officiant: payload.officiant,
    notes: payload.notes,
    ...(student === undefined ? {} : { student }),
  };
}

const FAITH_ROLES = [Role.FFC, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN] as const;
const SACRAMENT_TYPES = Object.values(SacramentType);
const EVENT_KINDS = Object.values(FormationEventKind);
const LOG_STATUSES = Object.values(ServiceLogStatus);

export class CreateSacramentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  studentId!: string;

  @IsIn(SACRAMENT_TYPES as unknown as string[])
  type!: SacramentType;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  churchName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  officiant?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateSacramentDto {
  @IsOptional()
  @IsIn(SACRAMENT_TYPES as unknown as string[])
  type?: SacramentType;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  churchName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  officiant?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateEventDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @IsIn(EVENT_KINDS as unknown as string[])
  kind!: FormationEventKind;

  @IsString()
  @IsNotEmpty()
  startsAt!: string;

  @IsOptional()
  @IsString()
  endsAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}

export class UpdateEventDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsIn(EVENT_KINDS as unknown as string[])
  kind?: FormationEventKind;

  @IsOptional()
  @IsString()
  startsAt?: string;

  @IsOptional()
  @IsString()
  endsAt?: string;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class AttendanceEntryDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsBoolean()
  attended!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class TakeEventAttendanceDto {
  @IsArray()
  @ArrayNotEmpty()
  @Type(() => AttendanceEntryDto)
  entries!: AttendanceEntryDto[];
}

export class CreateServiceLogDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsString()
  @IsNotEmpty()
  date!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(200)
  hours!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  description!: string;
}

export class ReviewServiceLogDto {
  @IsIn([ServiceLogStatus.APPROVED, ServiceLogStatus.REJECTED] as unknown as string[])
  status!: ServiceLogStatus;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reviewNote?: string;
}

export class ListServiceLogsDto {
  @IsOptional()
  @IsIn(LOG_STATUSES as unknown as string[])
  status?: ServiceLogStatus;
}

/**
 * M11 Faith Formation slice (Catholic campuses only). Every endpoint calls
 * assertFaithEnabled() FIRST — the whole module 403s when the campus toggle is
 * off (docs: config-over-fork). All tenant work runs inside withTenant().
 */
@Controller('faith')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FaithController {
  constructor(private readonly prisma: PrismaService) {}

  /* --------------------------------- overview -------------------------------- */

  @Get('overview')
  @Roles(...FAITH_ROLES)
  async overview(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const now = new Date();
      const [upcoming, pendingLogs, approvedHours, eventCount] = await Promise.all([
        tx.formationEvent.count({ where: { startsAt: { gte: now } } }),
        tx.serviceHourLog.count({ where: { status: ServiceLogStatus.PENDING } }),
        tx.serviceHourLog.aggregate({
          where: { status: ServiceLogStatus.APPROVED },
          _sum: { hours: true },
        }),
        tx.formationEvent.count(),
      ]);

      // Campus/network administrators can manage the module toggle and event
      // operations, but sacrament aggregates are disclosed only to the FFC.
      let sacramentSummary: {
        sacraments: number;
        sacramentsByType: { type: string; count: number }[];
      } | null = null;
      if (req.user.role === Role.FFC) {
        const byType = new Map<string, number>();
        let sacramentCount = 0;
        let cursor: string | undefined;

        // Decrypt in bounded pages so the summary remains correct for campuses
        // with more than 1,000 historical sacrament records.
        while (true) {
          const rows = await tx.sacramentRecord.findMany({
            select: {
              id: true,
              campusId: true,
              legacyStudentId: true,
              studentLookupHash: true,
              encryptedData: true,
              type: true,
              churchName: true,
              date: true,
              officiant: true,
              notes: true,
            },
            orderBy: { id: 'asc' },
            take: 500,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          });
          if (!rows.length) break;
          for (const row of rows) {
            const payload = decryptSacramentData(row);
            byType.set(payload.type, (byType.get(payload.type) ?? 0) + 1);
          }
          sacramentCount += rows.length;
          if (rows.length < 500) break;
          cursor = rows[rows.length - 1].id;
        }

        sacramentSummary = {
          sacraments: sacramentCount,
          sacramentsByType: [...byType.entries()].map(([type, count]) => ({ type, count })),
        };
        await audit(tx, campusId, req.user, 'sacrament.summary_viewed', 'SacramentRecord', undefined, {});
      }

      return {
        upcomingEvents: upcoming,
        totalEvents: eventCount,
        ...(sacramentSummary ?? {}),
        pendingServiceLogs: pendingLogs,
        approvedHours: approvedHours._sum.hours ?? 0,
      };
    });
  }

  /* -------------------------------- sacraments ------------------------------- */

  @Get('sacraments')
  @Roles(Role.FFC)
  async listSacraments(
    @Query('studentId') studentId: string | undefined,
    @Query('type') type: string | undefined,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    if (type && !(SACRAMENT_TYPES as string[]).includes(type)) {
      throw new BadRequestException('Unknown sacrament type.');
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.SacramentRecordWhereInput = {};
      if (studentId) {
        const hashes = getSacramentStudentLookupHashes(campusId, studentId);
        where.OR = [
          { studentLookupHash: { in: hashes } },
          ...(process.env.NODE_ENV === 'production' ? [] : [{ legacyStudentId: studentId }]),
        ];
      }
      const decoded: { record: Prisma.SacramentRecordGetPayload<{}>; payload: SacramentPayload }[] = [];
      let cursor: string | undefined;

      // Sacrament type/date are encrypted, so the database cannot filter or
      // sort them. Page until 500 matching rows are found rather than taking
      // the first 500 campus rows and accidentally hiding an older match.
      while (decoded.length < 500) {
        const rows = await tx.sacramentRecord.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 500,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (!rows.length) break;
        for (const record of rows) {
          const payload = decryptSacramentData(record);
          if (!type || payload.type === type) {
            decoded.push({ record, payload });
            if (decoded.length === 500) break;
          }
        }
        cursor = rows[rows.length - 1].id;
        if (rows.length < 500 || decoded.length === 500) break;
      }
      const wantedStudentIds = [...new Set(decoded.map(({ payload }) => payload.studentId))];
      const students = wantedStudentIds.length
        ? await tx.student.findMany({
            where: { campusId, id: { in: wantedStudentIds } },
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          })
        : [];
      const studentsById = new Map(students.map((student) => [student.id, student]));
      const result = decoded
        .map(({ record, payload }) => {
          const student = studentsById.get(payload.studentId);
          if (!student) throw new InternalServerErrorException('A sacramental record references an unavailable student in this campus.');
          return sacramentApiRecord(record, payload, student);
        })
        .sort((a, b) =>
          (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
        );
      await audit(tx, campusId, req.user, 'sacrament.listed', 'SacramentRecord', undefined, {
        resultCount: result.length,
      });
      return result;
    });
  }

  @Post('sacraments')
  @Roles(Role.FFC)
  async createSacrament(@Body() dto: CreateSacramentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: dto.studentId, campusId },
        include: { person: { select: { firstName: true, lastName: true } } },
      });
      if (!student) throw new NotFoundException('Student not found');
      const id = randomUUID();
      const payload: SacramentPayload = {
        studentId: dto.studentId,
        type: dto.type,
        churchName: dto.churchName ?? null,
        date: dto.date ? parseDate(dto.date).toISOString() : null,
        officiant: dto.officiant ?? null,
        notes: dto.notes ?? null,
      };
      const record = await tx.sacramentRecord.create({
        data: {
          id,
          campusId,
          legacyStudentId: null,
          studentLookupHash: getActiveSacramentStudentLookupHash(campusId, dto.studentId),
          encryptedData: encryptSacramentData(payload, { id, campusId }),
          type: null,
          churchName: null,
          date: null,
          officiant: null,
          notes: null,
        },
      });
      await audit(tx, campusId, req.user, 'sacrament.created', 'SacramentRecord', record.id, {});
      return sacramentApiRecord(record, payload, {
        id: student.id,
        lrn: student.lrn,
        person: student.person,
      });
    });
  }

  @Patch('sacraments/:id')
  @Roles(Role.FFC)
  async updateSacrament(
    @Param('id') id: string,
    @Body() dto: UpdateSacramentDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.sacramentRecord.findFirst({ where: { id } });
      if (!existing) throw new NotFoundException('Sacrament record not found');
      const current = decryptSacramentData(existing);
      const next: SacramentPayload = {
        studentId: current.studentId,
        type: dto.type ?? current.type,
        churchName: dto.churchName !== undefined ? dto.churchName : current.churchName,
        date: dto.date !== undefined
          ? (dto.date ? parseDate(dto.date).toISOString() : null)
          : current.date,
        officiant: dto.officiant !== undefined ? dto.officiant : current.officiant,
        notes: dto.notes !== undefined ? dto.notes : current.notes,
      };
      const record = await tx.sacramentRecord.update({
        where: { id },
        data: {
          studentLookupHash: getActiveSacramentStudentLookupHash(campusId, next.studentId),
          encryptedData: encryptSacramentData(next, { id, campusId }),
          legacyStudentId: null,
          type: null,
          churchName: null,
          date: null,
          officiant: null,
          notes: null,
        },
      });
      await audit(tx, campusId, req.user, 'sacrament.updated', 'SacramentRecord', id, {});
      return sacramentApiRecord(record, next);
    });
  }

  @Delete('sacraments/:id')
  @Roles(Role.FFC)
  async deleteSacrament(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.sacramentRecord.findFirst({ where: { id } });
      if (!existing) throw new NotFoundException('Sacrament record not found');
      await tx.sacramentRecord.delete({ where: { id } });
      await audit(tx, campusId, req.user, 'sacrament.deleted', 'SacramentRecord', id, {});
      return { ok: true };
    });
  }

  /* ------------------------------ retreats/events ---------------------------- */

  @Get('events')
  @Roles(...FAITH_ROLES)
  async listEvents() {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const now = new Date();
      const events = await tx.formationEvent.findMany({
        // Filtered relation count — headcount, not ledger rows. The attendance
        // sheet records absentees too (attended: false), and a row for a learner
        // who did NOT attend must not inflate the "Attended" column.
        include: { _count: { select: { attendances: { where: { attended: true } } } } },
        orderBy: { startsAt: 'desc' },
      });
      return events.map((e) => ({
        ...e,
        upcoming: e.startsAt >= now,
        attendanceCount: e._count.attendances,
      }));
    });
  }

  @Post('events')
  @Roles(...FAITH_ROLES)
  async createEvent(@Body() dto: CreateEventDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const event = await tx.formationEvent.create({
        data: {
          campusId,
          title: dto.title,
          kind: dto.kind,
          startsAt: parseDate(dto.startsAt),
          endsAt: dto.endsAt ? parseDate(dto.endsAt) : null,
          location: dto.location ?? null,
          description: dto.description ?? null,
        },
      });
      await audit(tx, campusId, req.user, 'formationEvent.created', 'FormationEvent', event.id, {
        title: event.title,
        kind: event.kind,
      });
      return event;
    });
  }

  @Patch('events/:id')
  @Roles(...FAITH_ROLES)
  async updateEvent(
    @Param('id') id: string,
    @Body() dto: UpdateEventDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.formationEvent.findFirst({ where: { id } });
      if (!existing) throw new NotFoundException('Event not found');
      const event = await tx.formationEvent.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.startsAt !== undefined ? { startsAt: parseDate(dto.startsAt) } : {}),
          ...(dto.endsAt !== undefined
            ? { endsAt: dto.endsAt ? parseDate(dto.endsAt) : null }
            : {}),
          ...(dto.location !== undefined ? { location: dto.location } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
        },
      });
      await audit(tx, campusId, req.user, 'formationEvent.updated', 'FormationEvent', id, {});
      return event;
    });
  }

  /** Roster + per-student attendance state for one event. */
  @Get('events/:id/attendance')
  @Roles(...FAITH_ROLES)
  async eventAttendance(@Param('id') id: string) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const event = await tx.formationEvent.findFirst({ where: { id } });
      if (!event) throw new NotFoundException('Event not found');
      const [students, records] = await Promise.all([
        tx.student.findMany({
          select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          orderBy: [{ person: { lastName: 'asc' } }, { person: { firstName: 'asc' } }],
        }),
        tx.retreatAttendance.findMany({ where: { eventId: id } }),
      ]);
      const byStudent = new Map(records.map((r) => [r.studentId, r]));
      return {
        event,
        roster: students.map((s) => {
          const rec = byStudent.get(s.id);
          return {
            studentId: s.id,
            lrn: s.lrn,
            name: `${s.person.firstName} ${s.person.lastName}`,
            attended: rec?.attended ?? false,
            note: rec?.note ?? null,
            recorded: !!rec,
          };
        }),
      };
    });
  }

  @Put('events/:id/attendance')
  @Roles(...FAITH_ROLES)
  async takeEventAttendance(
    @Param('id') id: string,
    @Body() dto: TakeEventAttendanceDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const event = await tx.formationEvent.findFirst({ where: { id } });
      if (!event) throw new NotFoundException('Event not found');

      // RetreatAttendance has its own campusId, but its student foreign key is
      // a globally unique Student id rather than a (campusId, studentId) pair.
      // RLS on RetreatAttendance therefore cannot prevent a caller from
      // attaching a foreign-campus student id to a local event unless we
      // validate every submitted student against the active tenant first.
      const submittedStudentIds = [...new Set(dto.entries.map((entry) => entry.studentId))];
      const localStudents = await tx.student.findMany({
        where: { id: { in: submittedStudentIds } },
        select: { id: true },
      });
      if (localStudents.length !== submittedStudentIds.length) {
        throw new NotFoundException('One or more students were not found in this campus');
      }

      for (const entry of dto.entries) {
        await tx.retreatAttendance.upsert({
          where: { eventId_studentId: { eventId: id, studentId: entry.studentId } },
          create: {
            campusId,
            eventId: id,
            studentId: entry.studentId,
            attended: entry.attended,
            note: entry.note ?? null,
          },
          update: { attended: entry.attended, note: entry.note ?? null },
        });
      }
      await audit(tx, campusId, req.user, 'retreatAttendance.taken', 'FormationEvent', id, {
        entries: dto.entries.length,
        present: dto.entries.filter((e) => e.attended).length,
      });
      return { ok: true, saved: dto.entries.length };
    });
  }

  /* ------------------------------ service hours ------------------------------ */

  @Get('service-logs')
  @Roles(...FAITH_ROLES)
  async listServiceLogs(@Query() query: ListServiceLogsDto) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    const where: Prisma.ServiceHourLogWhereInput = {};
    if (query.status) where.status = query.status;
    return withTenant(this.prisma, campusId, (tx) =>
      tx.serviceHourLog.findMany({
        where,
        include: {
          student: {
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
          reviewedBy: { select: { name: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      }),
    );
  }

  @Post('service-logs')
  @Roles(...FAITH_ROLES)
  async createServiceLog(@Body() dto: CreateServiceLogDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findFirst({ where: { id: dto.studentId } });
      if (!student) throw new NotFoundException('Student not found');
      const log = await tx.serviceHourLog.create({
        data: {
          campusId,
          studentId: dto.studentId,
          date: parseDay(dto.date),
          hours: dto.hours,
          description: dto.description,
          status: ServiceLogStatus.PENDING,
        },
      });
      await audit(tx, campusId, req.user, 'serviceHour.logged', 'ServiceHourLog', log.id, {
        studentId: dto.studentId,
        hours: dto.hours,
      });
      return log;
    });
  }

  @Post('service-logs/:id/review')
  @Roles(...FAITH_ROLES)
  async reviewServiceLog(
    @Param('id') id: string,
    @Body() dto: ReviewServiceLogDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const log = await tx.serviceHourLog.findFirst({ where: { id } });
      if (!log) throw new NotFoundException('Service hour log not found');
      const reviewed = await tx.serviceHourLog.update({
        where: { id },
        data: {
          status: dto.status,
          reviewedById: req.user.sub,
          reviewNote: dto.reviewNote ?? null,
        },
      });
      await audit(tx, campusId, req.user, `serviceHour.${dto.status.toLowerCase()}`, 'ServiceHourLog', id, {
        hours: log.hours,
        studentId: log.studentId,
      });
      return reviewed;
    });
  }

  /* --------------------------------- reports --------------------------------- */

  @Get('reports')
  @Roles(...FAITH_ROLES)
  async reports(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const [logs, events] = await Promise.all([
        tx.serviceHourLog.findMany({
          include: {
            student: {
              select: {
                id: true,
                lrn: true,
                person: { select: { firstName: true, lastName: true } },
                enrollments: {
                  select: { section: { select: { name: true, gradeLevel: true } } },
                  orderBy: { createdAt: 'desc' },
                  take: 1,
                },
              },
            },
          },
        }),
        tx.formationEvent.findMany({
          // Same filtered count as listEvents — students who attended, so the
          // per-event rows and the "Event attendance" total add up.
          include: { _count: { select: { attendances: { where: { attended: true } } } } },
          orderBy: { startsAt: 'desc' },
        }),
      ]);

      const perStudent = new Map<
        string,
        { studentId: string; name: string; lrn: string | null; section: string | null; approved: number; pending: number; rejected: number }
      >();
      for (const log of logs) {
        const key = log.studentId;
        let row = perStudent.get(key);
        if (!row) {
          row = {
            studentId: key,
            name: `${log.student.person.firstName} ${log.student.person.lastName}`,
            lrn: log.student.lrn,
            section: log.student.enrollments[0]?.section.name ?? null,
            approved: 0,
            pending: 0,
            rejected: 0,
          };
          perStudent.set(key, row);
        }
        if (log.status === ServiceLogStatus.APPROVED) row.approved += log.hours;
        else if (log.status === ServiceLogStatus.PENDING) row.pending += log.hours;
        else row.rejected += log.hours;
      }

      // Sacramental categories are restricted to FFC. Campus/network admins
      // receive operational reports only; even aggregate counts are omitted.
      let sacramentSummary: { sacramentsByType: { type: string; count: number }[] } | null = null;
      if (req.user.role === Role.FFC) {
        const byType = new Map<string, number>();
        let sacramentCount = 0;
        let cursor: string | undefined;

        // Read encrypted payloads in bounded pages; never trust the legacy
        // plaintext type column, which is null for encrypted records.
        while (true) {
          const rows = await tx.sacramentRecord.findMany({
            select: {
              id: true,
              campusId: true,
              legacyStudentId: true,
              studentLookupHash: true,
              encryptedData: true,
              type: true,
              churchName: true,
              date: true,
              officiant: true,
              notes: true,
            },
            orderBy: { id: 'asc' },
            take: 500,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          });
          if (!rows.length) break;
          for (const row of rows) {
            const payload = decryptSacramentData(row);
            byType.set(payload.type, (byType.get(payload.type) ?? 0) + 1);
          }
          sacramentCount += rows.length;
          if (rows.length < 500) break;
          cursor = rows[rows.length - 1].id;
        }

        sacramentSummary = {
          sacramentsByType: [...byType.entries()].map(([type, count]) => ({ type, count })),
        };
        await audit(tx, campusId, req.user, 'sacrament.report_summary_viewed', 'SacramentRecord', undefined, {
          resultCount: sacramentCount,
        });
      }

      return {
        serviceHours: [...perStudent.values()].sort((a, b) => a.name.localeCompare(b.name)),
        ...(sacramentSummary ?? {}),
        events: events.map((e) => ({
          id: e.id,
          title: e.title,
          kind: e.kind,
          startsAt: e.startsAt.toISOString(),
          attended: e._count.attendances,
        })),
      };
    });
  }
}
