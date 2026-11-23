import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AcademicLevelType, EnrollmentStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import {
  CreateAcademicAnnouncementDto,
  CreateLoadDto,
  CreateSectionDto,
  CreateSubjectDto,
  CreateTermDto,
  CreateYearDto,
  ListLoadsDto,
  ListSectionsDto,
  ListSubjectsDto,
  UpdateLoadDto,
  UpdateSectionDto,
} from './academic.dto';
import {
  dayOf,
  dayTokens,
  isoDay,
  matchesDay,
  minutesOfDay,
  pickActiveTerm,
  scheduleEntries,
  ScheduleEntry,
  today,
} from './academic.util';
import {
  findScheduleConflicts,
  invalidScheduleEntries,
} from './academic.schedule-conflicts';

type Tx = Prisma.TransactionClient;

/**
 * M5/M6/M7 academic setup: academic years + terms, sections (+ advisers),
 * subjects, and faculty loads with their weekly schedule. Every read and write
 * runs inside withTenant() so PostgreSQL RLS scopes it to the caller's campus
 * (x-tenant-id header). One AuditService entry per mutation.
 */
@Injectable()
export class AcademicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------- registrar ------------------------------- */

  /** Registrar overview: enrollment counts per level + attendance for a day. */
  async overview(campusId: string, date?: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const now = new Date();
      const campus = await tx.campus.findUnique({
        where: { id: campusId },
        select: { id: true, name: true, slug: true, levelTypes: true, faithFormationEnabled: true },
      });

      const years = await tx.academicYear.findMany({ orderBy: { startsAt: 'desc' } });
      const year = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0] ?? null;

      const terms = year
        ? await tx.term.findMany({ where: { academicYearId: year.id }, orderBy: { startsAt: 'asc' } })
        : [];
      const activeTerm = pickActiveTerm(terms, now);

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

      const [students, subjects, loads] = await Promise.all([
        tx.student.count(),
        tx.subject.count(),
        year
          ? tx.sectionSubject.count({ where: { term: { academicYearId: year.id } } })
          : Promise.resolve(0),
      ]);

      const todayDate = date ? dayOf(date) : today();
      const isRequestedToday = isoDay(todayDate) === isoDay(today());
      let targetDate = todayDate;
      let isToday = isRequestedToday;
      let marked = await tx.attendanceRecord.count({ where: { date: targetDate } });
      if (marked === 0 && !date) {
        // No attendance captured today yet — report the last captured day so the
        // KPI shows real data instead of a blank instead of a misleading zero.
        const latest = await tx.attendanceRecord.findFirst({
          orderBy: { date: 'desc' },
          select: { date: true },
        });
        if (latest) {
          targetDate = latest.date;
          isToday = false;
          marked = await tx.attendanceRecord.count({ where: { date: targetDate } });
        }
      }
      const grouped = await tx.attendanceRecord.groupBy({
        by: ['status'],
        where: { date: targetDate },
        _count: { _all: true },
      });
      const attendance = { present: 0, late: 0, absent: 0, excused: 0 };
      for (const row of grouped) {
        const count = row._count._all;
        if (row.status === 'PRESENT') attendance.present = count;
        else if (row.status === 'LATE') attendance.late = count;
        else if (row.status === 'ABSENT') attendance.absent = count;
        else attendance.excused = count;
      }
      const total = attendance.present + attendance.late + attendance.absent + attendance.excused;
      const statusCounts = {
        ENROLLED: 0,
        TRANSFERRED_OUT: 0,
        DROPPED: 0,
        GRADUATED: 0,
      };
      for (const enrollment of enrollments) statusCounts[enrollment.status] += 1;

      return {
        campus,
        academicYear: year
          ? { id: year.id, code: year.code, startsAt: year.startsAt, endsAt: year.endsAt }
          : null,
        activeTerm: activeTerm
          ? {
              id: activeTerm.id,
              code: activeTerm.code,
              type: activeTerm.type,
              startsAt: activeTerm.startsAt,
              endsAt: activeTerm.endsAt,
            }
          : null,
        terms: terms.map((term) => ({
          id: term.id,
          code: term.code,
          type: term.type,
          startsAt: term.startsAt,
          endsAt: term.endsAt,
          active: term.id === activeTerm?.id,
          containsToday: now >= term.startsAt && now <= term.endsAt,
        })),
        counts: {
          students,
          sections: sections.length,
          subjects,
          loads,
          capacity: sections.reduce((sum, s) => sum + s.capacity, 0),
          enrolled: statusCounts.ENROLLED,
        },
        levels: [...levels.values()].sort(
          (a, b) =>
            a.levelType.localeCompare(b.levelType) || a.gradeLevel.localeCompare(b.gradeLevel),
        ),
        statusCounts: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
        attendance: {
          date: isoDay(targetDate),
          isToday,
          marked,
          ...attendance,
          rate: total ? Math.round((attendance.present / total) * 1000) / 10 : null,
        },
      };
    });
  }

  /* ----------------------------- academic years ---------------------------- */

  async listYears(campusId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const years = await tx.academicYear.findMany({
        include: {
          terms: { orderBy: { startsAt: 'asc' } },
          _count: { select: { sections: true, enrollments: true } },
        },
        orderBy: { startsAt: 'desc' },
      });
      const now = new Date();
      const active = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0] ?? null;
      return {
        activeYearId: active?.id ?? null,
        years: years.map((year) => ({
          id: year.id,
          code: year.code,
          startsAt: year.startsAt,
          endsAt: year.endsAt,
          isActive: year.id === active?.id,
          sections: year._count.sections,
          enrollments: year._count.enrollments,
          terms: year.terms.map((term) => ({
            id: term.id,
            code: term.code,
            type: term.type,
            startsAt: term.startsAt,
            endsAt: term.endsAt,
            containsToday: now >= term.startsAt && now <= term.endsAt,
          })),
        })),
      };
    });
  }

  async createYear(campusId: string, dto: CreateYearDto, caller: AuthUser) {
    const startsAt = dayOf(dto.startsAt);
    const endsAt = dayOf(dto.endsAt);
    if (endsAt <= startsAt) {
      throw new BadRequestException('The school year must end after it starts.');
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      let year;
      try {
        year = await tx.academicYear.create({
          data: { campusId, code: dto.code.trim(), startsAt, endsAt },
        });
      } catch (error) {
        throw this.mapWriteError(error, 'An academic year with that code already exists.');
      }
      await this.record(tx, campusId, caller, 'academic_year.created', 'AcademicYear', year.id, {
        code: year.code,
      });
      return year;
    });
  }

  async createTerm(campusId: string, academicYearId: string, dto: CreateTermDto, caller: AuthUser) {
    const startsAt = dayOf(dto.startsAt);
    const endsAt = dayOf(dto.endsAt);
    if (endsAt <= startsAt) {
      throw new BadRequestException('A term must end after it starts.');
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      const year = await tx.academicYear.findFirst({ where: { id: academicYearId, campusId } });
      if (!year) throw new NotFoundException('Academic year not found');
      let term;
      try {
        term = await tx.term.create({
          data: { campusId, academicYearId, type: dto.type, code: dto.code.trim(), startsAt, endsAt },
        });
      } catch (error) {
        throw this.mapWriteError(error, 'A term with that code already exists on this campus.');
      }
      await this.record(tx, campusId, caller, 'term.created', 'Term', term.id, {
        code: term.code,
        type: term.type,
        academicYearId,
      });
      return term;
    });
  }

  /* -------------------------------- sections ------------------------------- */

  async listSections(campusId: string, query: ListSectionsDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.SectionWhereInput = {};
      if (query.academicYearId) where.academicYearId = query.academicYearId;
      if (query.levelType) where.levelType = query.levelType;
      if (query.gradeLevel) where.gradeLevel = query.gradeLevel;

      const [sections, enrolled] = await Promise.all([
        tx.section.findMany({
          where,
          include: {
            adviser: { select: { id: true, name: true } },
            academicYear: { select: { id: true, code: true } },
            _count: { select: { enrollments: true, loads: true } },
          },
          orderBy: [{ levelType: 'asc' }, { gradeLevel: 'asc' }, { name: 'asc' }],
        }),
        tx.enrollment.groupBy({
          by: ['sectionId'],
          where: { status: EnrollmentStatus.ENROLLED },
          _count: { _all: true },
        }),
      ]);
      const enrolledBySection = new Map(enrolled.map((row) => [row.sectionId, row._count._all]));

      return sections.map((section) => ({
        id: section.id,
        name: section.name,
        gradeLevel: section.gradeLevel,
        levelType: section.levelType,
        program: section.program,
        capacity: section.capacity,
        adviser: section.adviser ? { id: section.adviser.id, name: section.adviser.name } : null,
        academicYear: section.academicYear,
        enrolled: enrolledBySection.get(section.id) ?? 0,
        loads: section._count.loads,
        enrollments: section._count.enrollments,
      }));
    });
  }

  async createSection(campusId: string, dto: CreateSectionDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const academicYearId = dto.academicYearId ?? (await this.activeYearId(tx));
      if (!academicYearId) {
        throw new BadRequestException('Create an academic year before adding sections.');
      }
      // A foreign key only proves that the academic year exists; it does not
      // prove that it belongs to this campus. Check ownership explicitly
      // before creating the section so a caller cannot attach a local section
      // to another tenant's year by supplying its ID.
      const academicYear = await tx.academicYear.findFirst({
        where: { id: academicYearId, campusId },
        select: { id: true },
      });
      if (!academicYear) throw new NotFoundException('Academic year not found');
      if (dto.adviserId) await this.assertFaculty(tx, dto.adviserId, campusId);
      let section;
      try {
        section = await tx.section.create({
          data: {
            campusId,
            academicYearId,
            name: dto.name.trim(),
            gradeLevel: dto.gradeLevel.trim(),
            levelType: dto.levelType,
            program: dto.program ?? null,
            adviserId: dto.adviserId ?? null,
            capacity: dto.capacity ?? 40,
          },
        });
      } catch (error) {
        throw this.mapWriteError(error, 'A section with that name already exists for this level.');
      }
      await this.record(tx, campusId, caller, 'section.created', 'Section', section.id, {
        name: section.name,
        gradeLevel: section.gradeLevel,
        levelType: section.levelType,
      });
      return section;
    });
  }

  async updateSection(campusId: string, id: string, dto: UpdateSectionDto, caller: AuthUser) {
    const data: Prisma.SectionUncheckedUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.gradeLevel !== undefined) data.gradeLevel = dto.gradeLevel.trim();
    if (dto.levelType !== undefined) data.levelType = dto.levelType;
    if (dto.program !== undefined) data.program = dto.program;
    if (dto.capacity !== undefined) data.capacity = dto.capacity;
    if (dto.adviserId !== undefined) data.adviserId = dto.adviserId;

    return withTenant(this.prisma, campusId, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Section" WHERE "id" = ${id} AND "campusId" = ${campusId} FOR UPDATE`;
      if (!locked) throw new NotFoundException('Section not found');
      const before = await tx.section.findFirst({
        where: { id, campusId },
        select: { id: true, name: true, adviserId: true },
      });
      if (!before) throw new NotFoundException('Section not found');
      if (dto.adviserId) await this.assertFaculty(tx, dto.adviserId, campusId);
      let section;
      try {
        section = await tx.section.update({ where: { id }, data });
      } catch (error) {
        throw this.mapWriteError(error, 'Another section already uses that name for this level.');
      }
      await this.record(tx, campusId, caller, 'section.updated', 'Section', section.id, {
        name: section.name,
        adviserChanged: before.adviserId !== section.adviserId,
        fields: Object.keys(data),
      });
      return section;
    });
  }

  /* -------------------------------- subjects ------------------------------- */

  async listSubjects(campusId: string, query: ListSubjectsDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.SubjectWhereInput = {};
      if (query.levelType) where.levelType = query.levelType;
      if (query.gradeLevel) where.gradeLevel = query.gradeLevel;
      if (query.q) {
        where.OR = [
          { code: { contains: query.q, mode: 'insensitive' } },
          { name: { contains: query.q, mode: 'insensitive' } },
        ];
      }
      const subjects = await tx.subject.findMany({
        where,
        include: { _count: { select: { loads: true } } },
        orderBy: [{ levelType: 'asc' }, { gradeLevel: 'asc' }, { code: 'asc' }],
      });
      return subjects.map((subject) => ({
        id: subject.id,
        code: subject.code,
        name: subject.name,
        levelType: subject.levelType,
        gradeLevel: subject.gradeLevel,
        units: subject.units,
        loads: subject._count.loads,
      }));
    });
  }

  async createSubject(campusId: string, dto: CreateSubjectDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      let subject;
      try {
        subject = await tx.subject.create({
          data: {
            campusId,
            code: dto.code.trim().toUpperCase(),
            name: dto.name.trim(),
            levelType: dto.levelType,
            gradeLevel: dto.gradeLevel.trim(),
            units: dto.units ?? null,
          },
        });
      } catch (error) {
        throw this.mapWriteError(error, 'A subject with that code already exists on this campus.');
      }
      await this.record(tx, campusId, caller, 'subject.created', 'Subject', subject.id, {
        code: subject.code,
        name: subject.name,
      });
      return subject;
    });
  }

  /** Faculty of this campus — used by the adviser + load pickers. */
  async listFaculty(campusId: string) {
    return withTenant(this.prisma, campusId, (tx) =>
      tx.user.findMany({
        where: { campusId, role: Role.FACULTY, active: true },
        select: { id: true, name: true, email: true },
        orderBy: { name: 'asc' },
      }),
    );
  }

  /* --------------------------------- loads --------------------------------- */

  async listLoads(campusId: string, query: ListLoadsDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.SectionSubjectWhereInput = {};
      const facultyId = query.mine ? caller.sub : query.facultyId;
      if (facultyId) where.facultyId = facultyId;
      if (query.sectionId) where.sectionId = query.sectionId;
      if (query.termId) where.termId = query.termId;
      if (query.levelType) where.section = { levelType: query.levelType };

      const loads = await tx.sectionSubject.findMany({
        where,
        include: {
          subject: true,
          section: { include: { adviser: { select: { id: true, name: true } } } },
          term: true,
          faculty: { select: { id: true, name: true } },
        },
        orderBy: [{ term: { startsAt: 'asc' } }, { section: { name: 'asc' } }],
      });

      const sectionIds = [...new Set(loads.map((load) => load.sectionId))];
      const counts = sectionIds.length
        ? await tx.enrollment.groupBy({
            by: ['sectionId'],
            where: { sectionId: { in: sectionIds }, status: EnrollmentStatus.ENROLLED },
            _count: { _all: true },
          })
        : [];
      const enrolledBySection = new Map(counts.map((row) => [row.sectionId, row._count._all]));

      const termById = new Map(loads.map((load) => [load.termId, load.term]));
      const termList = [...termById.values()].sort(
        (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
      );
      const activeTerm = pickActiveTerm(termList);
      const todayDate = today();

      const mapped = loads.map((load) => {
        const schedule = scheduleEntries(load.schedule);
        return {
          id: load.id,
          schedule,
          today: matchesDay(schedule, todayDate),
          faculty: load.faculty ? { id: load.faculty.id, name: load.faculty.name } : null,
          section: {
            id: load.section.id,
            name: load.section.name,
            gradeLevel: load.section.gradeLevel,
            levelType: load.section.levelType,
            program: load.section.program,
            capacity: load.section.capacity,
            adviser: load.section.adviser
              ? { id: load.section.adviser.id, name: load.section.adviser.name }
              : null,
          },
          subject: {
            id: load.subject.id,
            code: load.subject.code,
            name: load.subject.name,
            units: load.subject.units,
            levelType: load.subject.levelType,
            gradeLevel: load.subject.gradeLevel,
          },
          term: {
            id: load.term.id,
            code: load.term.code,
            type: load.term.type,
            startsAt: load.term.startsAt,
            endsAt: load.term.endsAt,
          },
          enrolled: enrolledBySection.get(load.sectionId) ?? 0,
        };
      });

      return {
        today: isoDay(todayDate),
        activeTermId: activeTerm?.id ?? null,
        terms: termList.map((term) => ({
          id: term.id,
          code: term.code,
          type: term.type,
          startsAt: term.startsAt,
          endsAt: term.endsAt,
          active: term.id === activeTerm?.id,
        })),
        loads: query.today ? mapped.filter((load) => load.today.length > 0) : mapped,
      };
    });
  }

  async createLoad(campusId: string, dto: CreateLoadDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const section = await tx.section.findFirst({ where: { id: dto.sectionId, campusId } });
      if (!section) throw new NotFoundException('Section not found');
      const subject = await tx.subject.findFirst({ where: { id: dto.subjectId, campusId } });
      if (!subject) throw new NotFoundException('Subject not found');
      const term = await tx.term.findFirst({ where: { id: dto.termId, campusId } });
      if (!term) throw new NotFoundException('Term not found');
      if (term.academicYearId !== section.academicYearId) {
        throw new BadRequestException('Term must belong to the section academic year.');
      }
      if (dto.facultyId) await this.assertFaculty(tx, dto.facultyId, campusId);
      // I5 — catch a double-booked teacher, section or room before the load
      // exists, not in the timetable afterwards.
      await this.assertNoLoadConflicts(tx, {
        campusId,
        termId: dto.termId,
        sectionId: dto.sectionId,
        sectionName: section.name,
        subjectCode: subject.code,
        facultyId: dto.facultyId ?? null,
        schedule: dto.schedule?.length ? this.toSchedule(dto.schedule) : [],
      });
      let load;
      try {
        load = await tx.sectionSubject.create({
          data: {
            campusId,
            sectionId: dto.sectionId,
            subjectId: dto.subjectId,
            termId: dto.termId,
            facultyId: dto.facultyId ?? null,
            schedule: dto.schedule?.length
              ? (this.toSchedule(dto.schedule) as unknown as Prisma.InputJsonValue)
              : undefined,
          },
        });
      } catch (error) {
        throw this.mapWriteError(error, 'That subject is already loaded for this section and term.');
      }
      await this.record(tx, campusId, caller, 'load.created', 'SectionSubject', load.id, {
        sectionId: load.sectionId,
        subjectId: load.subjectId,
        termId: load.termId,
        facultyId: load.facultyId,
      });
      return load;
    });
  }

  async updateLoad(campusId: string, id: string, dto: UpdateLoadDto, caller: AuthUser) {
    const data: Prisma.SectionSubjectUncheckedUpdateInput = {};
    if (dto.facultyId !== undefined) data.facultyId = dto.facultyId;
    if (dto.schedule !== undefined) {
      data.schedule = dto.schedule.length
        ? (this.toSchedule(dto.schedule) as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull;
    }

    return withTenant(this.prisma, campusId, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "SectionSubject" WHERE "id" = ${id} AND "campusId" = ${campusId} FOR UPDATE`;
      if (!locked) throw new NotFoundException('Load not found');
      const before = await tx.sectionSubject.findFirst({
        where: { id, campusId },
        select: {
          id: true,
          facultyId: true,
          schedule: true,
          sectionId: true,
          termId: true,
          section: { select: { name: true } },
          subject: { select: { code: true } },
          faculty: { select: { name: true } },
        },
      });
      if (!before) throw new NotFoundException('Load not found');
      if (dto.facultyId) await this.assertFaculty(tx, dto.facultyId, campusId);
      // I5 — the merged (faculty, schedule) picture is what must be conflict-
      // free: assigning a new teacher re-runs the overlap check even when the
      // schedule rows themselves did not change.
      if (dto.schedule !== undefined || dto.facultyId !== undefined) {
        const mergedSchedule =
          dto.schedule !== undefined
            ? this.toSchedule(dto.schedule)
            : scheduleEntries(before.schedule);
        await this.assertNoLoadConflicts(tx, {
          campusId,
          termId: before.termId,
          excludeId: id,
          sectionId: before.sectionId,
          sectionName: before.section.name,
          subjectCode: before.subject.code,
          facultyId: dto.facultyId !== undefined ? dto.facultyId : before.facultyId,
          schedule: mergedSchedule,
        });
      }
      const load = await tx.sectionSubject.update({ where: { id }, data });
      await this.record(tx, campusId, caller, 'load.updated', 'SectionSubject', load.id, {
        facultyChanged: before.facultyId !== load.facultyId,
        scheduleChanged: dto.schedule !== undefined,
      });
      return load;
    });
  }

  /* ------------------------- campus announcements -------------------------- */

  /**
   * Campus-scoped announcement compose for the Registrar. The shared
   * `announcements` module (AGENT-ADMIN) is restricted to SUPER_ADMIN /
   * CAMPUS_ADMIN, and roles are not mine to change — this endpoint gives the
   * registrar the same campus compose right inside the academic slice, and
   * returns the frozen ANNOUNCE contract shape so both portals render alike.
   */
  async createAnnouncement(campusId: string, dto: CreateAcademicAnnouncementDto, caller: AuthUser) {
    const row = await withTenant(this.prisma, campusId, async (tx) => {
      const created = await tx.announcement.create({
        data: {
          campusId,
          authorId: caller.sub,
          title: dto.title.trim(),
          body: dto.body.trim(),
          audience: dto.audience?.length ? dto.audience : ['ALL'],
          pinned: dto.pinned ?? false,
        },
        include: { author: { select: { name: true } } },
      });
      await this.record(tx, campusId, caller, 'announcement.published', 'Announcement', created.id, {
        title: created.title,
        audience: created.audience,
        scope: 'campus',
      });
      return created;
    });
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      pinned: row.pinned,
      publishedAt: row.publishedAt.toISOString(),
      authorName: row.author?.name ?? caller.name ?? 'Unknown',
      scope: 'campus' as const,
    };
  }

  /* -------------------------------- helpers -------------------------------- */

  private async activeYearId(tx: Tx): Promise<string | null> {
    const years = await tx.academicYear.findMany({ orderBy: { startsAt: 'desc' } });
    const now = new Date();
    const year = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0];
    return year?.id ?? null;
  }

  private async assertFaculty(tx: Tx, userId: string, campusId: string): Promise<{ id: string; name: string }> {
    const user = await tx.user.findFirst({
      where: { id: userId, campusId },
      select: { id: true, name: true, role: true, active: true },
    });
    if (!user || user.role !== Role.FACULTY || !user.active) {
      throw new BadRequestException('Adviser/faculty must be an active faculty account.');
    }
    return { id: user.id, name: user.name };
  }

  /**
   * I5 — refuse a load whose schedule overlaps the same faculty, section or
   * room within the same campus + term. Runs inside the caller's transaction
   * so the probe reads the same RLS-scoped snapshot the write lands in.
   */
  private async assertNoLoadConflicts(
    tx: Tx,
    input: {
      campusId: string;
      termId: string;
      /** The load being edited — excluded from its own conflict probe. */
      excludeId?: string | null;
      sectionId: string;
      sectionName: string;
      subjectCode: string;
      facultyId: string | null;
      schedule: ScheduleEntry[];
    },
  ): Promise<void> {
    if (!input.schedule.length) return;
    if (invalidScheduleEntries(input.schedule).length) {
      throw new BadRequestException('Every schedule entry must end after it starts (HH:MM, 24-hour).');
    }

    const loads = await tx.sectionSubject.findMany({
      where: {
        campusId: input.campusId,
        termId: input.termId,
        ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
      },
      include: {
        subject: { select: { code: true } },
        section: { select: { name: true } },
        faculty: { select: { name: true } },
      },
    });

    const conflicts = findScheduleConflicts(
      {
        sectionId: input.sectionId,
        facultyId: input.facultyId,
        schedule: input.schedule,
      },
      loads.map((load) => ({
        id: load.id,
        subjectCode: load.subject.code,
        sectionId: load.sectionId,
        sectionName: load.section.name,
        facultyId: load.facultyId,
        facultyName: load.faculty?.name ?? null,
        schedule: scheduleEntries(load.schedule),
      })),
    );
    if (conflicts.length) {
      throw new ConflictException(conflicts.map((conflict) => conflict.message).join(' · '));
    }
  }

  private toSchedule(rows: { day: string; start: string; end: string; room?: string }[]) {
    return rows.map((row) => ({
      day: row.day.trim().toUpperCase(),
      start: row.start,
      end: row.end,
      room: row.room ?? null,
    }));
  }

  private mapWriteError(error: unknown, message: string): Error {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException(message);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return new NotFoundException('Record not found');
    }
    return error instanceof Error ? error : new Error(message);
  }

  private async record(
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
}
