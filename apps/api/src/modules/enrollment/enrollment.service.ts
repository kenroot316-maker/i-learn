import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EnrollmentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { isoDay } from '../academic/academic.util';
import {
  buildAttendancePayload,
  buildFinancePayload,
  buildGradesPayload,
} from '../portal/portal-data';
import {
  BatchEnrollDto,
  CandidatesDto,
  EnrollStudentDto,
  ListDirectoryDto,
  ListEnrollmentsDto,
  UpdateEnrollmentDto,
} from './enrollment.dto';

type Tx = Prisma.TransactionClient;

interface SectionRow {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
  capacity: number;
  academicYearId: string;
}

/**
 * M3/M6 enrollment slice: assigning learners to sections, batch enrollment,
 * status movement, the registrar student directory, the 360° learner profile
 * and the DepEd SF1 (School Register) roster.
 *
 * Tenant scoping: every statement runs inside withTenant() so RLS applies.
 * The 360° payload reuses the self-service payload builders in
 * modules/portal/portal-data.ts so the registrar and the student/parent
 * portals can never report different numbers for the same learner.
 */
@Injectable()
export class EnrollmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* --------------------------------- lists --------------------------------- */

  async list(campusId: string, query: ListEnrollmentsDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.EnrollmentWhereInput = {};
      if (query.academicYearId) where.academicYearId = query.academicYearId;
      if (query.sectionId) where.sectionId = query.sectionId;
      if (query.status) where.status = query.status;
      if (query.levelType) where.section = { levelType: query.levelType };
      if (query.q) {
        where.student = {
          OR: [
            { lrn: { contains: query.q, mode: 'insensitive' } },
            { person: { firstName: { contains: query.q, mode: 'insensitive' } } },
            { person: { lastName: { contains: query.q, mode: 'insensitive' } } },
          ],
        };
      }

      const rows = await tx.enrollment.findMany({
        where,
        include: {
          student: { include: { person: true } },
          section: true,
          academicYear: true,
        },
        orderBy: [{ section: { name: 'asc' } }, { student: { person: { lastName: 'asc' } } }],
        take: query.limit ?? 200,
      });
      return rows.map((row) => this.toEnrollmentDto(row));
    });
  }

  /** Registrar student directory: latest enrollment per learner. */
  async directory(campusId: string, query: ListDirectoryDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.StudentWhereInput = {};
      if (query.status) where.enrollments = { some: { status: query.status } };
      if (query.levelType || query.gradeLevel) {
        where.enrollments = {
          some: {
            ...(query.status ? { status: query.status } : {}),
            section: {
              ...(query.levelType ? { levelType: query.levelType } : {}),
              ...(query.gradeLevel ? { gradeLevel: query.gradeLevel } : {}),
            },
          },
        };
      }
      if (query.q) {
        where.OR = [
          { lrn: { contains: query.q, mode: 'insensitive' } },
          { person: { firstName: { contains: query.q, mode: 'insensitive' } } },
          { person: { lastName: { contains: query.q, mode: 'insensitive' } } },
        ];
      }

      const students = await tx.student.findMany({
        where,
        include: {
          person: true,
          enrollments: {
            include: { section: true, academicYear: { select: { id: true, code: true, startsAt: true } } },
          },
        },
        orderBy: [{ person: { lastName: 'asc' } }, { person: { firstName: 'asc' } }],
        take: query.limit ?? 200,
      });

      return students.map((student) => {
        const latest = [...student.enrollments].sort(
          (a, b) => b.academicYear.startsAt.getTime() - a.academicYear.startsAt.getTime(),
        )[0];
        return {
          id: student.id,
          lrn: student.lrn,
          status: student.status,
          firstName: student.person.firstName,
          lastName: student.person.lastName,
          middleName: student.person.middleName,
          sex: student.person.sex,
          enrollmentId: latest?.id ?? null,
          enrollmentStatus: latest?.status ?? null,
          levelType: latest?.section.levelType ?? null,
          gradeLevel: latest?.section.gradeLevel ?? null,
          sectionName: latest?.section.name ?? null,
          program: latest?.section.program ?? null,
          academicYearCode: latest?.academicYear.code ?? null,
        };
      });
    });
  }

  /** Learners with no enrollment yet for the target school year. */
  async candidates(campusId: string, query: CandidatesDto) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const academicYearId = query.academicYearId ?? (await this.activeYearId(tx));
      if (!academicYearId) return { academicYearId: null, candidates: [] };

      // A caller-supplied year must belong to this campus. Without this
      // check, a foreign year ID makes every local learner appear unenrolled.
      if (query.academicYearId) {
        const year = await tx.academicYear.findFirst({
          where: { id: academicYearId, campusId },
          select: { id: true },
        });
        if (!year) throw new NotFoundException('Academic year not found');
      }
      const where: Prisma.StudentWhereInput = {
        enrollments: { none: { academicYearId } },
      };
      if (query.q) {
        where.OR = [
          { lrn: { contains: query.q, mode: 'insensitive' } },
          { person: { firstName: { contains: query.q, mode: 'insensitive' } } },
          { person: { lastName: { contains: query.q, mode: 'insensitive' } } },
        ];
      }
      const students = await tx.student.findMany({
        where,
        include: { person: true },
        orderBy: [{ person: { lastName: 'asc' } }, { person: { firstName: 'asc' } }],
        take: query.limit ?? 100,
      });
      return {
        academicYearId,
        candidates: students.map((student) => ({
          id: student.id,
          lrn: student.lrn,
          firstName: student.person.firstName,
          lastName: student.person.lastName,
          middleName: student.person.middleName,
          sex: student.person.sex,
        })),
      };
    });
  }

  /* ------------------------------- enrollment ------------------------------ */

  async create(campusId: string, dto: EnrollStudentDto, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      // Serialize capacity-consuming writes so concurrent requests cannot both
      // observe the final seat as available.
      await this.lockSectionCapacity(tx, dto.sectionId);
      const section = await this.loadSection(tx, dto.sectionId);
      const student = await tx.student.findUnique({
        where: { id: dto.studentId },
        select: { id: true },
      });
      if (!student) throw new NotFoundException('Student not found');
      const academicYearId = dto.academicYearId ?? section.academicYearId;
      if (academicYearId !== section.academicYearId) {
        throw new BadRequestException('That section belongs to another school year.');
      }
      await this.lockStudentEnrollment(tx, dto.studentId, academicYearId);
      const duplicate = await tx.enrollment.findFirst({
        where: { studentId: dto.studentId, academicYearId },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('This learner already has an enrollment for that school year.');
      }
      await this.assertCapacity(tx, section, 1);
      const row = await tx.enrollment.create({
        data: { campusId, studentId: dto.studentId, sectionId: section.id, academicYearId },
        include: { student: { include: { person: true } }, section: true, academicYear: true },
      });
      await this.record(tx, campusId, caller, 'enrollment.created', 'Enrollment', row.id, {
        studentId: row.student.id,
        sectionId: row.section.id,
        sectionName: row.section.name,
        academicYearCode: row.academicYear.code,
      });
      return this.toEnrollmentDto(row);
    });
  }

  async batch(campusId: string, dto: BatchEnrollDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      // Batch and single enrollment share this lock until the batch commits.
      await this.lockSectionCapacity(tx, dto.sectionId);
      const section = await this.loadSection(tx, dto.sectionId);
      const academicYearId = dto.academicYearId ?? section.academicYearId;
      if (academicYearId !== section.academicYearId) {
        throw new BadRequestException('That section belongs to another school year.');
      }
      const created: Array<{ studentId: string; enrollmentId: string }> = [];
      const skipped: Array<{ studentId: string; reason: string }> = [];
      let enrolled = await tx.enrollment.count({
        where: { sectionId: section.id, status: EnrollmentStatus.ENROLLED },
      });

      // A learner can be targeted by concurrent batches into different
      // sections. Acquire the same learner/year lock used by single enrollment
      // creation, in a stable order, before checking the unique enrollment key.
      for (const studentId of [...new Set(dto.studentIds)].sort()) {
        const student = await tx.student.findUnique({
          where: { id: studentId },
          include: { person: { select: { firstName: true, lastName: true } } },
        });
        if (!student) {
          skipped.push({ studentId, reason: 'Learner not found on this campus' });
          continue;
        }
        await this.lockStudentEnrollment(tx, studentId, academicYearId);
        const duplicate = await tx.enrollment.findFirst({
          where: { studentId, academicYearId },
          select: { id: true },
        });
        if (duplicate) {
          skipped.push({
            studentId,
            reason: `Already enrolled in ${section.name} for this school year`,
          });
          continue;
        }
        if (!dto.overrideCapacity && enrolled >= section.capacity) {
          skipped.push({
            studentId,
            reason: `Section is full (${enrolled}/${section.capacity})`,
          });
          continue;
        }
        const row = await tx.enrollment.create({
          data: { campusId, studentId, sectionId: section.id, academicYearId },
          select: { id: true },
        });
        enrolled += 1;
        created.push({ studentId, enrollmentId: row.id });
      }
      await this.record(tx, campusId, caller, 'enrollment.created', 'Enrollment', null, {
        batch: true,
        sectionId: section.id,
        sectionName: section.name,
        created: created.length,
        skipped: skipped.length,
        studentIds: created.map((row) => row.studentId),
      });
      return { section, created, skipped };
    });

    return {
      section: { id: result.section.id, name: result.section.name },
      created: result.created,
      skipped: result.skipped,
    };
  }

  async update(campusId: string, id: string, dto: UpdateEnrollmentDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      // Serialize reassignment/status requests against a fresh enrollment row.
      const lockedRows = await tx.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "Enrollment" WHERE "id" = $1 AND "campusId" = $2 FOR UPDATE', id, campusId);
      if (!lockedRows.length) throw new NotFoundException('Enrollment not found');
      const enrollment = await tx.enrollment.findUnique({
        where: { id },
        include: { section: true, academicYear: true },
      });
      if (!enrollment) throw new NotFoundException('Enrollment not found');

      const data: Prisma.EnrollmentUncheckedUpdateInput = {};
      let movedTo: SectionRow | null = null;
      const nextStatus = dto.status ?? enrollment.status;
      const sectionChanged = Boolean(dto.sectionId && dto.sectionId !== enrollment.sectionId);

      if (sectionChanged) {
        await this.lockSectionCapacity(tx, dto.sectionId!);
        const section = await this.loadSection(tx, dto.sectionId!);
        if (section.academicYearId !== enrollment.academicYearId) {
          throw new BadRequestException(
            'A learner can only move between sections of the same school year.',
          );
        }
        // Only an enrollment that will occupy a seat consumes capacity.
        // Moving a dropped/transferred/graduated record must not reserve one.
        if (nextStatus === EnrollmentStatus.ENROLLED) {
          await this.assertCapacity(tx, section, 1);
        }
        data.sectionId = section.id;
        movedTo = section;
      } else if (
        nextStatus === EnrollmentStatus.ENROLLED &&
        enrollment.status !== EnrollmentStatus.ENROLLED
      ) {
        // Re-activating a previously inactive enrollment consumes a seat too.
        // Lock the section before counting so this path serializes with create,
        // batch enrollment, and other status transitions.
        await this.lockSectionCapacity(tx, enrollment.sectionId);
        const section = await this.loadSection(tx, enrollment.sectionId);
        await this.assertCapacity(tx, section, 1);
      }

      if (dto.status) data.status = dto.status;

      const updated = await tx.enrollment.update({
        where: { id },
        data,
        include: { student: { include: { person: true } }, section: true, academicYear: true },
      });
      const statusChanged = dto.status !== undefined && dto.status !== enrollment.status;
      await this.record(
        tx,
        campusId,
        caller,
        statusChanged ? 'enrollment.status_changed' : 'enrollment.reassigned',
        'Enrollment',
        updated.id,
        {
          studentId: updated.studentId,
          statusFrom: enrollment.status,
          statusTo: updated.status,
          sectionFrom: enrollment.section.name,
          sectionTo: updated.section.name,
          note: dto.note,
        },
      );
      return { before: enrollment, movedTo, updated: this.toEnrollmentDto(updated) };
    });

    return result.updated;
  }

  /* ------------------------------ 360° profile ----------------------------- */

  async profile(campusId: string, studentId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      // Stabilize the learner's campus identity before any profile data is read.
      const identity = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT s."id"
        FROM "Student" s
        WHERE s."id" = ${studentId}
          AND s."campusId" = ${campusId}
        FOR KEY SHARE OF s
      `;
      if (!identity.length) throw new NotFoundException('Student not found');

      // GuardianStudent is not independently tenant-RLS protected. Lock only
      // links whose Guardian and Student both belong to this campus.
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT gs."id"
        FROM "GuardianStudent" gs
        INNER JOIN "Guardian" g ON g."id" = gs."guardianId"
        INNER JOIN "Student" s ON s."id" = gs."studentId"
        WHERE gs."studentId" = ${studentId}
          AND g."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
        FOR KEY SHARE OF gs, g, s
      `;

      const student = await tx.student.findFirst({
        where: { id: studentId, campusId },
        include: { person: true, campus: { select: { id: true, name: true } } },
      });
      if (!student) throw new NotFoundException('Student not found');

      const [enrollments, guardianLinks, attendance, grades, finance] = await Promise.all([
        tx.enrollment.findMany({
          where: { studentId },
          include: {
            section: { include: { adviser: { select: { id: true, name: true } } } },
            academicYear: true,
          },
          orderBy: { academicYear: { startsAt: 'desc' } },
        }),
        tx.guardianStudent.findMany({
          where: { studentId, guardian: { campusId } },
          include: { guardian: { include: { person: true } } },
        }),
        buildAttendancePayload(tx, studentId, campusId),
        buildGradesPayload(tx, studentId, campusId),
        buildFinancePayload(tx, studentId, campusId),
      ]);

      const current = enrollments[0] ?? null;
      return {
        student: {
          id: student.id,
          lrn: student.lrn,
          status: student.status,
          firstName: student.person.firstName,
          lastName: student.person.lastName,
          middleName: student.person.middleName,
          sex: student.person.sex,
          birthDate: student.person.birthDate ? isoDay(student.person.birthDate) : null,
          email: student.person.email,
          phone: student.person.phone,
          address: student.person.address,
          campus: student.campus,
        },
        current: current
          ? {
              enrollmentId: current.id,
              status: current.status,
              sectionName: current.section.name,
              gradeLevel: current.section.gradeLevel,
              levelType: current.section.levelType,
              program: current.section.program,
              adviserName: current.section.adviser?.name ?? null,
              academicYearCode: current.academicYear.code,
            }
          : null,
        guardians: guardianLinks.map((link) => ({
          name: [link.guardian.person.firstName, link.guardian.person.lastName]
            .filter(Boolean)
            .join(' '),
          relationship: link.relationship,
          phone: link.guardian.person.phone,
          email: link.guardian.person.email,
          occupation: link.guardian.occupation,
        })),
        enrollments: enrollments.map((enrollment) => ({
          id: enrollment.id,
          status: enrollment.status,
          createdAt: enrollment.createdAt,
          academicYear: {
            id: enrollment.academicYear.id,
            code: enrollment.academicYear.code,
            startsAt: enrollment.academicYear.startsAt,
            endsAt: enrollment.academicYear.endsAt,
          },
          section: {
            id: enrollment.section.id,
            name: enrollment.section.name,
            gradeLevel: enrollment.section.gradeLevel,
            levelType: enrollment.section.levelType,
            program: enrollment.section.program,
            adviserName: enrollment.section.adviser?.name ?? null,
          },
        })),
        attendance,
        grades,
        finance,
      };
    });
  }

  /* --------------------------------- SF1 ----------------------------------- */

  /** DepEd School Form 1 — School Register roster for one section. */
  async sf1(campusId: string, sectionId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const section = await tx.section.findUnique({
        where: { id: sectionId },
        include: { adviser: { select: { name: true } }, academicYear: true, campus: true },
      });
      if (!section) throw new NotFoundException('Section not found');

      // GuardianStudent has no standalone tenant policy; lock the roster's
      // valid campus-local guardian links before the nested relation is read.
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT gs."id"
        FROM "GuardianStudent" gs
        INNER JOIN "Guardian" g ON g."id" = gs."guardianId"
        INNER JOIN "Student" s ON s."id" = gs."studentId"
        INNER JOIN "Enrollment" e ON e."studentId" = s."id"
        INNER JOIN "Section" sec ON sec."id" = e."sectionId"
        WHERE e."sectionId" = ${sectionId}
          AND e."status" = ${EnrollmentStatus.ENROLLED}::"EnrollmentStatus"
          AND e."campusId" = ${campusId}
          AND sec."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
          AND g."campusId" = ${campusId}
        FOR KEY SHARE OF gs, g, s
      `;

      const enrollments = await tx.enrollment.findMany({
        where: { sectionId, campusId, status: EnrollmentStatus.ENROLLED },
        include: {
          student: {
            include: {
              person: true,
              guardians: { where: { guardian: { campusId } }, include: { guardian: { include: { person: true } } } },
            },
          },
        },
      });

      const rows = enrollments
        .map((enrollment) => enrollment.student)
        .sort((a, b) =>
          `${a.person.lastName} ${a.person.firstName}`.localeCompare(
            `${b.person.lastName} ${b.person.firstName}`,
          ),
        )
        .map((student, index) => {
          const link = student.guardians[0] ?? null;
          const guardianName = link
            ? [link.guardian.person.firstName, link.guardian.person.lastName]
                .filter(Boolean)
                .join(' ')
            : null;
          return {
            no: index + 1,
            studentId: student.id,
            lrn: student.lrn,
            lastName: student.person.lastName,
            firstName: student.person.firstName,
            middleName: student.person.middleName,
            name: [student.person.lastName, student.person.firstName, student.person.middleName]
              .filter(Boolean)
              .join(', '),
            sex: student.person.sex,
            birthDate: student.person.birthDate ? isoDay(student.person.birthDate) : null,
            age: ageOf(student.person.birthDate),
            address: student.person.address,
            guardian: guardianName,
            guardianRelationship: link?.relationship ?? null,
            guardianContact: link?.guardian.person.phone ?? null,
            status: student.status,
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
          track: section.program,
          adviserName: section.adviser?.name ?? null,
          capacity: section.capacity,
        },
        academicYear: {
          code: section.academicYear.code,
          startsAt: section.academicYear.startsAt,
          endsAt: section.academicYear.endsAt,
        },
        rows,
        summary: {
          male: rows.filter((row) => row.sex?.toUpperCase().startsWith('M')).length,
          female: rows.filter((row) => row.sex?.toUpperCase().startsWith('F')).length,
          total: rows.length,
        },
      };
    });
  }

  /* -------------------------------- helpers -------------------------------- */

  /** Serialize enrollment creation across different sections for one learner/year. */
  private async lockStudentEnrollment(
    tx: Tx,
    studentId: string,
    academicYearId: string,
  ): Promise<void> {
    const lockKey = `enrollment:${studentId}:${academicYearId}`;
    await tx.$queryRawUnsafe(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      lockKey,
    );
  }

  /** Lock the parent section row before counting or inserting enrollments. */
  private async lockSectionCapacity(tx: Tx, sectionId: string): Promise<void> {
    const rows = await tx.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "Section" WHERE "id" = $1 FOR UPDATE', sectionId);
    if (!rows.length) throw new NotFoundException('Section not found');
  }

  private async loadSection(tx: Tx, sectionId: string): Promise<SectionRow> {
    const section = await tx.section.findUnique({
      where: { id: sectionId },
      select: {
        id: true,
        name: true,
        gradeLevel: true,
        levelType: true,
        program: true,
        capacity: true,
        academicYearId: true,
      },
    });
    if (!section) throw new NotFoundException('Section not found');
    return section;
  }

  private async assertCapacity(tx: Tx, section: SectionRow, incoming: number): Promise<void> {
    const enrolled = await tx.enrollment.count({
      where: { sectionId: section.id, status: EnrollmentStatus.ENROLLED },
    });
    if (enrolled + incoming > section.capacity) {
      throw new ConflictException(
        `Section ${section.name} is full (${enrolled}/${section.capacity}). Raise the capacity or pick another section.`,
      );
    }
  }

  private async activeYearId(tx: Tx): Promise<string | null> {
    const years = await tx.academicYear.findMany({ orderBy: { startsAt: 'desc' } });
    const now = new Date();
    const year = years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0];
    return year?.id ?? null;
  }

  private toEnrollmentDto(row: {
    id: string;
    status: EnrollmentStatus;
    createdAt: Date;
    student: { id: string; lrn: string | null; person: { firstName: string; lastName: string; middleName: string | null } };
    section: { id: string; name: string; gradeLevel: string; levelType: string; program: string | null };
    academicYear: { id: string; code: string };
  }) {
    return {
      id: row.id,
      status: row.status,
      createdAt: row.createdAt,
      student: {
        id: row.student.id,
        lrn: row.student.lrn,
        firstName: row.student.person.firstName,
        lastName: row.student.person.lastName,
        middleName: row.student.person.middleName,
        name: [row.student.person.lastName, row.student.person.firstName]
          .filter(Boolean)
          .join(', '),
      },
      section: {
        id: row.section.id,
        name: row.section.name,
        gradeLevel: row.section.gradeLevel,
        levelType: row.section.levelType,
        program: row.section.program,
      },
      academicYear: { id: row.academicYear.id, code: row.academicYear.code },
    };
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

function ageOf(birthDate: Date | null): number | null {
  if (!birthDate) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - birthDate.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < birthDate.getUTCDate())) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}
