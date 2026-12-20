import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EnrollmentStatus, Prisma, Role } from '@prisma/client';
import {
  isOfficerScope,
  isValidOfficerPosition,
} from '@aass/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import {
  CreateCourseDto,
  CreateDepartmentDto,
  ListOfficersQueryDto,
  SaveOfficersDto,
  UpdateCourseDto,
  UpdateDepartmentDto,
} from './college.dto';

/**
 * College structure (P39) — departments, courses (programs), year levels and
 * class officers. Ported from the legacy SFC-CSR CollegeService with one
 * deliberate simplification: the legacy service carried a "degrade contract"
 * (an information_schema probe with a 5-min TTL) because its three tables
 * arrived via an owner-run SQL script that could lag a code deploy. This repo
 * keeps schema and tables in lockstep (`prisma db push` + scripts/db/001-rls.sql
 * list the three tables in the standard tenant pattern), so the tables are
 * always present — the probe, the 503-on-write path and the `ready: false`
 * reads are gone. The `ready: true` field stays in every payload so the wire
 * contract the pages consume is unchanged.
 *
 * Reads and writes are tenant-scoped through withTenant(); writes record
 * `college.*` audit rows via AuditService AFTER the transaction commits —
 * the same ordering the tasks/materials modules document.
 */

/** Registrar-grade roles — full college-structure control. */
const STRUCTURE_WRITE: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.DEAN];

@Injectable()
export class CollegeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------ departments ------------------------------ */

  async listDepartments(campusId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const departments = await tx.department.findMany({
        include: {
          headUser: { select: { id: true, name: true } },
          courses: {
            orderBy: { code: 'asc' },
            include: { _count: { select: { sections: true } } },
          },
          _count: { select: { subjects: true } },
        },
        orderBy: { code: 'asc' },
      });
      const codes = departments.map((d) => d.code);
      const courseByCode = new Map(departments.flatMap((d) => d.courses).map((c) => [c.code, c.id]));
      const studentsByCourse = await this.studentsPerCourse(tx, [...courseByCode.keys()]);
      return {
        ready: true as const,
        departments: departments.map((d) => ({
          id: d.id,
          code: d.code,
          name: d.name,
          description: d.description,
          isActive: d.isActive,
          head: d.headUser ? { id: d.headUser.id, name: d.headUser.name } : null,
          subjects: d._count.subjects,
          courses: d.courses.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            years: c.years,
            isActive: c.isActive,
            sections: c._count.sections,
            students: studentsByCourse.get(c.code) ?? 0,
          })),
          students: d.courses.reduce((sum, c) => sum + (studentsByCourse.get(c.code) ?? 0), 0),
          _codes: codes,
        })),
      };
    });
  }

  /** ENROLLED students per course code — the department head's real roster size. */
  private async studentsPerCourse(
    tx: Prisma.TransactionClient,
    codes: string[],
  ): Promise<Map<string, number>> {
    if (!codes.length) return new Map();
    const rows = await tx.enrollment.groupBy({
      by: ['sectionId'],
      where: { status: EnrollmentStatus.ENROLLED, section: { program: { in: codes } } },
      _count: { _all: true },
    });
    const perSection = await tx.enrollment.groupBy({
      by: ['sectionId'],
      where: { status: EnrollmentStatus.ENROLLED, section: { courseId: { not: null } } },
      _count: { _all: true },
    });
    const sections = await tx.section.findMany({
      where: { OR: [{ program: { in: codes } }, { courseId: { not: null } }] },
      select: { id: true, program: true, courseId: true, course: { select: { code: true } } },
    });
    const sectionById = new Map(sections.map((s) => [s.id, s]));
    const byCode = new Map<string, number>();
    const add = (code: string | null | undefined, count: number) => {
      if (!code) return;
      byCode.set(code, (byCode.get(code) ?? 0) + count);
    };
    for (const row of rows) {
      const section = sectionById.get(row.sectionId);
      if (section?.courseId) continue; // counted via the courseId path below
      add(section?.program, row._count._all);
    }
    for (const row of perSection) {
      const section = sectionById.get(row.sectionId);
      if (!section?.courseId) continue;
      add(section.course?.code, row._count._all);
    }
    return byCode;
  }

  async createDepartment(campusId: string, dto: CreateDepartmentDto, caller: AuthUser) {
    const headUserId = dto.headUserId?.trim() || null;
    const department = await withTenant(
      this.prisma,
      campusId,
      async (tx) => {
        if (headUserId) await this.assertStaff(tx, headUserId);
        return tx.department
          .create({
            data: {
              campusId,
              code: dto.code.trim().toUpperCase(),
              name: dto.name.trim(),
              description: dto.description ?? null,
              headUserId,
            },
            include: { headUser: { select: { id: true, name: true } } },
          })
          .catch((e) => {
            throw this.mapWriteError(e, 'A department with that code already exists on this campus.');
          });
      },
    );
    await this.record(campusId, caller, 'college.department.created', 'Department', department.id, {
      code: department.code,
      name: department.name,
    });
    return department;
  }

  async updateDepartment(campusId: string, id: string, dto: UpdateDepartmentDto, caller: AuthUser) {
    const department = await withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.department.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Department not found');
      if (dto.headUserId) await this.assertStaff(tx, dto.headUserId);
      const data: Prisma.DepartmentUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.isActive !== undefined) data.isActive = dto.isActive;
      if (dto.headUserId !== undefined) {
        // '' must mean "clear the head", never a FK violation.
        data.headUserId = dto.headUserId?.trim() || null;
      }
      return tx.department
        .update({
          where: { id },
          data,
          include: { headUser: { select: { id: true, name: true } } },
        })
        .catch((e) => {
          throw this.mapWriteError(e, 'A department with that code already exists on this campus.');
        });
    });
    await this.record(campusId, caller, 'college.department.updated', 'Department', department.id, {
      fields: Object.keys(dto),
    });
    return department;
  }

  /* -------------------------------- courses -------------------------------- */

  async listCourses(campusId: string, departmentId?: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const courses = await tx.course.findMany({
        where: departmentId ? { departmentId } : undefined,
        include: {
          department: { select: { id: true, code: true, name: true } },
          _count: { select: { sections: true } },
        },
        orderBy: [{ department: { code: 'asc' } }, { code: 'asc' }],
      });
      const studentsByCourse = await this.studentsPerCourse(tx, courses.map((c) => c.code));
      return {
        ready: true as const,
        courses: courses.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          years: c.years,
          isActive: c.isActive,
          department: c.department,
          sections: c._count.sections,
          students: studentsByCourse.get(c.code) ?? 0,
        })),
      };
    });
  }

  async createCourse(campusId: string, dto: CreateCourseDto, caller: AuthUser) {
    const course = await withTenant(this.prisma, campusId, async (tx) => {
      const department = await tx.department.findUnique({ where: { id: dto.departmentId } });
      if (!department) throw new NotFoundException('Department not found');
      return tx.course
        .create({
          data: {
            campusId,
            departmentId: dto.departmentId,
            code: dto.code.trim().toUpperCase(),
            name: dto.name.trim(),
            years: dto.years ?? 4,
          },
          include: { department: { select: { id: true, code: true, name: true } } },
        })
        .catch((e) => {
          throw this.mapWriteError(e, 'A course with that code already exists in this department.');
        });
    });
    await this.record(campusId, caller, 'college.course.created', 'Course', course.id, {
      code: course.code,
      departmentId: dto.departmentId,
    });
    return course;
  }

  async updateCourse(campusId: string, id: string, dto: UpdateCourseDto, caller: AuthUser) {
    const course = await withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.course.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Course not found');
      const data: Prisma.CourseUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.years !== undefined) data.years = dto.years;
      if (dto.isActive !== undefined) data.isActive = dto.isActive;
      if (dto.departmentId !== undefined) {
        const department = await tx.department.findUnique({ where: { id: dto.departmentId } });
        if (!department) throw new NotFoundException('Department not found');
        data.departmentId = dto.departmentId;
      }
      return tx.course
        .update({
          where: { id },
          data,
          include: { department: { select: { id: true, code: true, name: true } } },
        })
        .catch((e) => {
          throw this.mapWriteError(e, 'A course with that code already exists in this department.');
        });
    });
    await this.record(campusId, caller, 'college.course.updated', 'Course', course.id, {
      fields: Object.keys(dto),
    });
    return course;
  }

  /**
   * One-click wiring for legacy rows: every college section whose free-form
   * `program` label matches a course code (and has no course yet) is linked to
   * that course. Idempotent by construction — linked sections never re-match.
   */
  async linkSectionsToCourses(campusId: string, caller: AuthUser) {
    const linked = await withTenant(this.prisma, campusId, async (tx) => {
      const courses = await tx.course.findMany({ select: { id: true, code: true } });
      const byCode = new Map(courses.map((c) => [c.code, c.id]));
      const sections = await tx.section.findMany({
        where: { levelType: 'COLLEGE', courseId: null, program: { in: [...byCode.keys()] } },
        select: { id: true, program: true },
      });
      for (const section of sections) {
        const courseId = byCode.get(section.program ?? '');
        if (!courseId) continue;
        await tx.section.update({ where: { id: section.id }, data: { courseId } });
      }
      return sections.length;
    });
    await this.record(campusId, caller, 'college.sections.linked', 'Section', null, { linked });
    return { linked };
  }

  /* -------------------------------- officers ------------------------------- */

  async listOfficers(campusId: string, query: ListOfficersQueryDto) {
    const where: Prisma.ClassOfficerWhereInput = { scope: query.scope };
    if (query.academicYearId) where.academicYearId = query.academicYearId;
    if (query.scope === 'SECTION') {
      if (!query.sectionId) throw new BadRequestException('sectionId is required for SECTION scope');
      where.sectionId = query.sectionId;
    } else if (query.scope === 'PROGRAM_LEVEL') {
      if (!query.courseId || !query.gradeLevel) {
        throw new BadRequestException('courseId and gradeLevel are required for PROGRAM_LEVEL scope');
      }
      where.courseId = query.courseId;
      where.gradeLevel = query.gradeLevel;
    } else {
      if (!query.departmentId) {
        throw new BadRequestException('departmentId is required for DEPARTMENT scope');
      }
      where.departmentId = query.departmentId;
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      const officers = await tx.classOfficer.findMany({
        where,
        include: {
          student: {
            include: {
              person: { select: { firstName: true, lastName: true, photoAssetId: true, sex: true } },
            },
          },
          recordedBy: { select: { id: true, name: true } },
          section: { select: { id: true, name: true, gradeLevel: true, program: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      return {
        ready: true as const,
        officers: officers.map((o) => ({
          id: o.id,
          position: o.position,
          scope: o.scope,
          student: {
            id: o.student.id,
            name: `${o.student.person.firstName} ${o.student.person.lastName}`.trim(),
            sex: o.student.person.sex,
            photoAssetId: o.student.person.photoAssetId,
          },
          section: o.section,
          recordedBy: o.recordedBy ? { id: o.recordedBy.id, name: o.recordedBy.name } : null,
          createdAt: o.createdAt,
        })),
      };
    });
  }

  /**
   * Record (replace) the officer slate of ONE unit for one school year.
   * Teachers may save their own class's slate; deans/registrar may save any.
   * The slate is replaced wholesale — a re-election overwrites cleanly.
   */
  async saveOfficers(campusId: string, dto: SaveOfficersDto, caller: AuthUser) {
    if (!isOfficerScope(dto.scope)) throw new BadRequestException('Unknown officer scope');
    const seenPositions = new Set<string>();
    const seenStudents = new Set<string>();
    for (const officer of dto.officers) {
      if (!isValidOfficerPosition(officer.position)) {
        throw new BadRequestException('Officer position must be 1–60 characters');
      }
      const position = officer.position.trim();
      if (seenPositions.has(position.toLowerCase())) {
        throw new BadRequestException(`Position "${position}" is listed twice`);
      }
      seenPositions.add(position.toLowerCase());
      if (seenStudents.has(officer.studentId)) {
        throw new BadRequestException('A student can hold only one position in this unit');
      }
      seenStudents.add(officer.studentId);
    }

    const saved = await withTenant(this.prisma, campusId, async (tx) => {
      const academicYearId = dto.academicYearId ?? (await this.activeYearId(tx));
      if (!academicYearId) throw new BadRequestException('No active academic year — create one first.');

      let sectionLabel = '';
      if (dto.scope === 'SECTION') {
        if (!dto.sectionId) throw new BadRequestException('sectionId is required');
        const section = await tx.section.findUnique({ where: { id: dto.sectionId } });
        if (!section) throw new NotFoundException('Section not found');
        await this.assertSectionAuthority(tx, section.id, section.adviserId, caller);
        sectionLabel = section.name;
        await this.assertEnrolledIn(tx, dto.officers.map((o) => o.studentId), {
          sectionIds: [section.id],
        });
      } else if (dto.scope === 'PROGRAM_LEVEL') {
        if (!dto.courseId || !dto.gradeLevel) {
          throw new BadRequestException('courseId and gradeLevel are required');
        }
        const course = await tx.course.findUnique({ where: { id: dto.courseId } });
        if (!course) throw new NotFoundException('Course not found');
        this.assertCollegeAuthority(caller);
        sectionLabel = `${course.code} · ${dto.gradeLevel}`;
        const sections = await tx.section.findMany({
          where: { courseId: course.id, gradeLevel: dto.gradeLevel },
          select: { id: true },
        });
        await this.assertEnrolledIn(tx, dto.officers.map((o) => o.studentId), {
          sectionIds: sections.map((s) => s.id),
        });
      } else {
        if (!dto.departmentId) throw new BadRequestException('departmentId is required');
        const department = await tx.department.findUnique({ where: { id: dto.departmentId } });
        if (!department) throw new NotFoundException('Department not found');
        this.assertCollegeAuthority(caller);
        sectionLabel = department.name;
        const courses = await tx.course.findMany({
          where: { departmentId: department.id },
          select: { id: true, code: true },
        });
        const codes = courses.map((c) => c.code);
        const sections = await tx.section.findMany({
          where: { OR: [{ courseId: { in: courses.map((c) => c.id) } }, { program: { in: codes } }] },
          select: { id: true },
        });
        await this.assertEnrolledIn(tx, dto.officers.map((o) => o.studentId), {
          sectionIds: sections.map((s) => s.id),
        });
      }

      const unit: Prisma.ClassOfficerWhereInput = {
        campusId,
        scope: dto.scope,
        academicYearId,
        sectionId: dto.scope === 'SECTION' ? dto.sectionId! : null,
        courseId: dto.scope === 'PROGRAM_LEVEL' ? dto.courseId! : null,
        departmentId: dto.scope === 'DEPARTMENT' ? dto.departmentId! : null,
      };
      await tx.classOfficer.deleteMany({ where: unit });
      if (dto.officers.length) {
        await tx.classOfficer.createMany({
          data: dto.officers.map((o) => ({
            campusId,
            scope: dto.scope,
            academicYearId,
            // Scope-conditioned EXACTLY like the delete filter above — a
            // DEPARTMENT slate carrying a stale sectionId must not store
            // rows the next save's replace-filter can never match.
            sectionId: dto.scope === 'SECTION' ? dto.sectionId! : null,
            courseId: dto.scope === 'PROGRAM_LEVEL' ? dto.courseId! : null,
            departmentId: dto.scope === 'DEPARTMENT' ? dto.departmentId! : null,
            gradeLevel: dto.gradeLevel ?? null,
            position: o.position.trim(),
            studentId: o.studentId,
            recordedById: caller.sub,
          })),
        });
      }
      return { count: dto.officers.length, academicYearId, unitLabel: sectionLabel };
    });

    await this.record(campusId, caller, 'college.officers.saved', 'ClassOfficer', null, {
      scope: dto.scope,
      unit: saved.unitLabel,
      count: saved.count,
    });
    return saved;
  }

  async deleteOfficer(campusId: string, id: string, caller: AuthUser) {
    await withTenant(this.prisma, campusId, async (tx) => {
      const officer = await tx.classOfficer.findUnique({ where: { id } });
      if (!officer) throw new NotFoundException('Officer record not found');
      if (officer.scope === 'SECTION' && officer.sectionId) {
        await this.assertSectionAuthority(tx, officer.sectionId, null, caller);
      } else {
        this.assertCollegeAuthority(caller);
      }
      await tx.classOfficer.delete({ where: { id } });
    });
    await this.record(campusId, caller, 'college.officer.removed', 'ClassOfficer', id, {});
    return { ok: true };
  }

  /* --------------------------- department students -------------------------- */

  /** Every ENROLLED student of one department — the department head's master list. */
  async departmentStudents(campusId: string, departmentId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const department = await tx.department.findUnique({
        where: { id: departmentId },
        include: { headUser: { select: { id: true, name: true } } },
      });
      if (!department) throw new NotFoundException('Department not found');
      const courses = await tx.course.findMany({
        where: { departmentId },
        select: { id: true, code: true, name: true },
      });
      const codes = courses.map((c) => c.code);
      const enrollments = await tx.enrollment.findMany({
        where: {
          status: EnrollmentStatus.ENROLLED,
          section: {
            OR: [{ courseId: { in: courses.map((c) => c.id) } }, { program: { in: codes } }],
          },
        },
        include: {
          student: {
            include: {
              person: { select: { firstName: true, lastName: true, sex: true, photoAssetId: true } },
            },
          },
          section: {
            select: { id: true, name: true, gradeLevel: true, program: true, levelType: true },
          },
        },
        orderBy: [{ section: { gradeLevel: 'asc' } }, { section: { name: 'asc' } }],
      });
      return {
        department: {
          id: department.id,
          code: department.code,
          name: department.name,
          head: department.headUser ? { id: department.headUser.id, name: department.headUser.name } : null,
          courses,
        },
        students: enrollments.map((e) => ({
          enrollmentId: e.id,
          studentId: e.student.id,
          name: `${e.student.person.firstName} ${e.student.person.lastName}`.trim(),
          sex: e.student.person.sex,
          photoAssetId: e.student.person.photoAssetId,
          section: e.section,
        })),
      };
    });
  }

  /* ------------------------------ section roster ----------------------------- */

  /**
   * The ENROLLED students of one section — the picker behind the class-officers
   * slate. Officers are official class records, so a plain teacher may read a
   * roster only for a class they teach or advise this term; oversight roles
   * read any roster of their campus.
   */
  async sectionRoster(campusId: string, sectionId: string, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const section = await tx.section.findUnique({
        where: { id: sectionId },
        select: { id: true, name: true, gradeLevel: true, levelType: true, program: true, adviserId: true },
      });
      if (!section) throw new NotFoundException('Section not found');
      const role = caller.role as Role;
      if (!STRUCTURE_WRITE.includes(role)) {
        if (role !== Role.FACULTY) {
          throw new ForbiddenException('You cannot view this class roster.');
        }
        await this.assertSectionAuthority(tx, section.id, section.adviserId, caller);
      }
      const enrollments = await tx.enrollment.findMany({
        where: { sectionId: section.id, status: EnrollmentStatus.ENROLLED },
        include: {
          student: {
            include: {
              person: { select: { firstName: true, lastName: true, sex: true, photoAssetId: true } },
            },
          },
        },
        orderBy: { student: { person: { lastName: 'asc' } } },
      });
      return {
        section: {
          id: section.id,
          name: section.name,
          gradeLevel: section.gradeLevel,
          levelType: section.levelType,
          program: section.program,
        },
        students: enrollments.map((e) => ({
          enrollmentId: e.id,
          studentId: e.student.id,
          name: `${e.student.person.firstName} ${e.student.person.lastName}`.trim(),
          sex: e.student.person.sex,
          photoAssetId: e.student.person.photoAssetId,
        })),
      };
    });
  }

  /* --------------------------------- helpers -------------------------------- */

  private assertCollegeAuthority(caller: AuthUser): void {
    const role = caller.role as Role;
    if (!STRUCTURE_WRITE.includes(role)) {
      throw new ForbiddenException(
        'Only the department head team (dean/registrar) can record officers beyond a single class.',
      );
    }
  }

  /** Maps unique-violation (duplicate code) and not-found to honest 4xx. */
  private mapWriteError(error: unknown, message: string): Error {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException(message);
    }
    return error instanceof Error ? error : new Error(message);
  }

  /**
   * A teacher may record the slate of a class they are trusted with: they
   * teach any load in the section THIS term, advise it, or sit above it
   * (dean/registrar/admin). Everyone else is refused — officer records are
   * official class records.
   */
  private async assertSectionAuthority(
    tx: Prisma.TransactionClient,
    sectionId: string,
    adviserId: string | null,
    caller: AuthUser,
  ): Promise<void> {
    const role = caller.role as Role;
    if (STRUCTURE_WRITE.includes(role)) return;
    if (role !== Role.FACULTY) {
      throw new BadRequestException('Only teachers, deans and the registrar can record class officers.');
    }
    if (adviserId && adviserId === caller.sub) return;
    const teaches = await tx.sectionSubject.findFirst({
      where: { sectionId, facultyId: caller.sub },
      select: { id: true },
    });
    if (teaches) return;
    throw new BadRequestException('You can record officers only for classes you teach or advise.');
  }

  /** Every picked student must be ENROLLED in one of the unit's sections. */
  private async assertEnrolledIn(
    tx: Prisma.TransactionClient,
    studentIds: string[],
    filter: { sectionIds: string[] },
  ): Promise<void> {
    if (!studentIds.length) return;
    const rows = await tx.enrollment.findMany({
      where: {
        studentId: { in: studentIds },
        sectionId: { in: filter.sectionIds },
        status: EnrollmentStatus.ENROLLED,
      },
      select: { studentId: true },
    });
    const enrolled = new Set(rows.map((r) => r.studentId));
    const missing = studentIds.filter((id) => !enrolled.has(id));
    if (missing.length) {
      throw new BadRequestException(
        'One or more picked students are not enrolled in this class — officers must come from the class roster.',
      );
    }
  }

  private async assertStaff(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!user) throw new NotFoundException('User not found');
    const staffRoles: Role[] = [
      Role.SUPER_ADMIN,
      Role.CAMPUS_ADMIN,
      Role.REGISTRAR,
      Role.PRINCIPAL,
      Role.DEAN,
      Role.FACULTY,
    ];
    if (!staffRoles.includes(user.role)) {
      throw new BadRequestException('A department head must be a staff member (teacher or leadership).');
    }
  }

  private async activeYearId(tx: Prisma.TransactionClient): Promise<string | null> {
    const now = new Date();
    const years = await tx.academicYear.findMany({
      orderBy: { startsAt: 'desc' },
      select: { id: true, startsAt: true, endsAt: true },
    });
    const year = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0] ?? null;
    return year?.id ?? null;
  }

  private async record(
    campusId: string,
    caller: AuthUser,
    action: string,
    entity: string,
    entityId: string | null,
    meta: Record<string, unknown>,
  ): Promise<void> {
    // Audit after commit — the action has already persisted; AuditService
    // surfaces its own failures rather than swallowing them, matching the
    // tasks/materials ordering this repo documents.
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
