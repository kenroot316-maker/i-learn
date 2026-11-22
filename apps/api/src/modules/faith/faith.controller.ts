import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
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

const FAITH_ROLES = [Role.FFC, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN] as const;
const SACRAMENT_TYPES = Object.values(SacramentType);
const EVENT_KINDS = Object.values(FormationEventKind);
const LOG_STATUSES = Object.values(ServiceLogStatus);

export class CreateSacramentDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsIn(SACRAMENT_TYPES as unknown as string[])
  type!: SacramentType;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  churchName?: string;

  @IsOptional()
  @IsString()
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
  churchName?: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  officiant?: string;

  @IsOptional()
  @IsString()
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
  async overview() {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const now = new Date();
      const [upcoming, sacraments, pendingLogs, approvedHours, eventCount] =
        await Promise.all([
          tx.formationEvent.count({ where: { startsAt: { gte: now } } }),
          tx.sacramentRecord.count(),
          tx.serviceHourLog.count({ where: { status: ServiceLogStatus.PENDING } }),
          tx.serviceHourLog.aggregate({
            where: { status: ServiceLogStatus.APPROVED },
            _sum: { hours: true },
          }),
          tx.formationEvent.count(),
        ]);
      const byType = await tx.sacramentRecord.groupBy({
        by: ['type'],
        _count: { _all: true },
      });
      return {
        upcomingEvents: upcoming,
        totalEvents: eventCount,
        sacraments,
        sacramentsByType: byType.map((r) => ({ type: r.type, count: r._count._all })),
        pendingServiceLogs: pendingLogs,
        approvedHours: approvedHours._sum.hours ?? 0,
      };
    });
  }

  /* -------------------------------- sacraments ------------------------------- */

  @Get('sacraments')
  @Roles(...FAITH_ROLES)
  async listSacraments(@Query('studentId') studentId?: string, @Query('type') type?: string) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    const where: Prisma.SacramentRecordWhereInput = { campusId, student: { campusId } };
    if (studentId) where.studentId = studentId;
    if (type && (SACRAMENT_TYPES as string[]).includes(type)) where.type = type as SacramentType;
    return withTenant(this.prisma, campusId, (tx) =>
      tx.sacramentRecord.findMany({
        where,
        include: {
          student: {
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      }),
    );
  }

  @Post('sacraments')
  @Roles(...FAITH_ROLES)
  async createSacrament(@Body() dto: CreateSacramentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findFirst({ where: { id: dto.studentId, campusId } });
      if (!student) throw new NotFoundException('Student not found');
      const record = await tx.sacramentRecord.create({
        data: {
          campusId,
          studentId: dto.studentId,
          type: dto.type,
          churchName: dto.churchName ?? null,
          date: dto.date ? parseDate(dto.date) : null,
          officiant: dto.officiant ?? null,
          notes: dto.notes ?? null,
        },
      });
      await audit(tx, campusId, req.user, 'sacrament.created', 'SacramentRecord', record.id, {
        studentId: dto.studentId,
        type: dto.type,
      });
      return record;
    });
  }

  @Patch('sacraments/:id')
  @Roles(...FAITH_ROLES)
  async updateSacrament(
    @Param('id') id: string,
    @Body() dto: UpdateSacramentDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.sacramentRecord.findFirst({ where: { id, campusId, student: { campusId } } });
      if (!existing) throw new NotFoundException('Sacrament record not found');
      const record = await tx.sacramentRecord.update({
        where: { id },
        data: {
          ...(dto.type !== undefined ? { type: dto.type } : {}),
          ...(dto.churchName !== undefined ? { churchName: dto.churchName } : {}),
          ...(dto.date !== undefined ? { date: dto.date ? parseDate(dto.date) : null } : {}),
          ...(dto.officiant !== undefined ? { officiant: dto.officiant } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        },
      });
      await audit(tx, campusId, req.user, 'sacrament.updated', 'SacramentRecord', id, {});
      return record;
    });
  }

  @Delete('sacraments/:id')
  @Roles(...FAITH_ROLES)
  async deleteSacrament(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.sacramentRecord.findFirst({ where: { id, campusId, student: { campusId } } });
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
      const existing = await tx.formationEvent.findFirst({ where: { id, campusId } });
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
      const event = await tx.formationEvent.findFirst({ where: { id, campusId } });
      if (!event) throw new NotFoundException('Event not found');
      const [students, records] = await Promise.all([
        tx.student.findMany({
          where: { campusId },
          select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          orderBy: [{ person: { lastName: 'asc' } }, { person: { firstName: 'asc' } }],
        }),
        tx.retreatAttendance.findMany({ where: { eventId: id, campusId, student: { campusId } } }),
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
      // Serialize whole-roster saves for this event. Without the row lock, two
      // overlapping submissions can interleave their per-student upserts and
      // leave a mixed snapshot that matches neither operator's saved roster.
      const [eventLock] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "FormationEvent"
        WHERE "id" = ${id} AND "campusId" = ${campusId}
        FOR UPDATE`;
      if (!eventLock) throw new NotFoundException('Event not found');

      const event = await tx.formationEvent.findFirst({ where: { id, campusId } });
      if (!event) throw new NotFoundException('Event not found');

      // One entry per student is required. A duplicate would otherwise be
      // silently upserted twice (last value wins) while the audit reports both.
      const submittedIds = dto.entries.map((entry) => entry.studentId);
      const submittedStudentIds = [...new Set(submittedIds)];
      if (submittedStudentIds.length !== submittedIds.length) {
        throw new BadRequestException('An event attendance submission cannot include a learner more than once.');
      }

      // RetreatAttendance has its own campusId, but its student foreign key is
      // a globally unique Student id rather than a (campusId, studentId) pair.
      // RLS on RetreatAttendance therefore cannot prevent a caller from
      // attaching a foreign-campus student id to a local event unless we
      // validate every submitted student against the active tenant first.
      const localStudents = await tx.student.findMany({
        where: { id: { in: submittedStudentIds }, campusId },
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
    const where: Prisma.ServiceHourLogWhereInput = { campusId, student: { campusId } };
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
      const student = await tx.student.findFirst({ where: { id: dto.studentId, campusId } });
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
      // Serialize competing reviewer submissions so each reads the status
      // committed by the previous reviewer before writing its own decision.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "ServiceHourLog"
        WHERE "id" = ${id} AND "campusId" = ${campusId}
        FOR UPDATE`;
      if (!locked) throw new NotFoundException('Service hour log not found');

      const log = await tx.serviceHourLog.findFirst({ where: { id, campusId, student: { campusId } } });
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
  async reports() {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const [logs, sacraments, events] = await Promise.all([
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
        tx.sacramentRecord.groupBy({ by: ['type'], _count: { _all: true } }),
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

      return {
        serviceHours: [...perStudent.values()].sort((a, b) => a.name.localeCompare(b.name)),
        sacramentsByType: sacraments.map((s) => ({ type: s.type, count: s._count._all })),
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
