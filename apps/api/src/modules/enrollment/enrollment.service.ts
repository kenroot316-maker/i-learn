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
  ImportStudentsDto,
  ListDirectoryDto,
  ListEnrollmentsDto,
  SaveTransfereeEvaluationDto,
  UpdateEnrollmentDto,
} from './enrollment.dto';
import { splitPersonName } from './enrollment.promote';
import {
  chunkImportRows,
  describeImportStudent,
  importDuplicateKey,
  isImportRowError,
  matchSectionByName,
  MAX_IMPORT_ROWS,
  parseStudentImportCsv,
  validateStudentImportRow,
  type ValidatedImportStudent,
} from './enrollment.import-parser';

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

/** One import row as the report (and the wizard preview) sees it. */
interface ImportReportRow {
  row: number;
  name: string;
  ok: boolean;
  error: string | null;
  sectionName: string | null;
}

interface ImportCommitRow {
  row: number;
  student: ValidatedImportStudent;
  section: { id: string; name: string };
}

/**
 * M3/M6 enrollment slice: assigning learners to sections, batch enrollment,
 * status movement, the registrar student directory, the 360° learner profile,
 * the DepEd SF1 (School Register) roster, bulk import (C13) and the
 * transferee credit evaluation (C12).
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
    const created = await withTenant(this.prisma, campusId, async (tx) => {
      const section = await this.lockSectionCapacity(
        tx,
        campusId,
        dto.sectionId,
      );
      const student = await tx.student.findUnique({
        where: { id: dto.studentId },
        select: { id: true },
      });
      if (!student) throw new NotFoundException('Student not found');
      const academicYearId = dto.academicYearId ?? section.academicYearId;
      if (academicYearId !== section.academicYearId) {
        throw new BadRequestException('That section belongs to another school year.');
      }
      await this.lockEnrollmentIdentity(tx, campusId, dto.studentId, academicYearId);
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
      // The movement ledger (Wave 6 parity): every new enrollment opens with
      // ENROLLED — the learner's history starts at their first seat.
      await tx.enrollmentEvent.create({
        data: {
          campusId,
          enrollmentId: row.id,
          studentId: dto.studentId,
          kind: 'ENROLLED',
          actorId: caller.sub,
          actorName: caller.name ?? caller.email,
          meta: { sectionId: section.id, academicYearId, source: 'REGISTRAR' },
        },
      });
      return this.toEnrollmentDto(row);
    });

    await this.record(campusId, caller, 'enrollment.created', 'Enrollment', created.id, {
      studentId: created.student.id,
      sectionId: created.section.id,
      sectionName: created.section.name,
      academicYearCode: created.academicYear.code,
    });
    return created;
  }

  async batch(campusId: string, dto: BatchEnrollDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const section = await this.lockSectionCapacity(
        tx,
        campusId,
        dto.sectionId,
      );
      const academicYearId = dto.academicYearId ?? section.academicYearId;
      if (academicYearId !== section.academicYearId) {
        throw new BadRequestException('That section belongs to another school year.');
      }
      const created: Array<{ studentId: string; enrollmentId: string }> = [];
      const skipped: Array<{ studentId: string; reason: string }> = [];
      const uniqueStudentIds = [...new Set(dto.studentIds)];
      // Batch requests can overlap. Lock each student/year identity in stable
      // order before any uniqueness reads so concurrent batches cannot race the
      // same learner into two sections or deadlock while claiming shared IDs.
      for (const studentId of [...uniqueStudentIds].sort()) {
        await this.lockEnrollmentIdentity(tx, campusId, studentId, academicYearId);
      }
      let enrolled = await tx.enrollment.count({
        where: { sectionId: section.id, status: EnrollmentStatus.ENROLLED },
      });

      for (const studentId of uniqueStudentIds) {
        const student = await tx.student.findUnique({
          where: { id: studentId },
          include: { person: { select: { firstName: true, lastName: true } } },
        });
        if (!student) {
          skipped.push({ studentId, reason: 'Learner not found on this campus' });
          continue;
        }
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
        await tx.enrollmentEvent.create({
          data: {
            campusId,
            enrollmentId: row.id,
            studentId,
            kind: 'ENROLLED',
            actorId: caller.sub,
            actorName: caller.name ?? caller.email,
            meta: { sectionId: section.id, academicYearId, batch: true, source: 'REGISTRAR' },
          },
        });
        enrolled += 1;
        created.push({ studentId, enrollmentId: row.id });
      }
      return { section, created, skipped };
    });

    await this.record(campusId, caller, 'enrollment.created', 'Enrollment', null, {
      batch: true,
      sectionId: result.section.id,
      sectionName: result.section.name,
      created: result.created.length,
      skipped: result.skipped.length,
      studentIds: result.created.map((row) => row.studentId),
    });
    return {
      section: { id: result.section.id, name: result.section.name },
      created: result.created,
      skipped: result.skipped,
    };
  }

  /* ---------------------------- WP-E: bulk import --------------------------- */

  /**
   * Bulk student import (WP-E, item #14 C13) — parse → validate → resolve
   * sections + duplicate guards → chunked commit. The grammar and the report
   * shape are the legacy ones, verbatim; the two adaptations are named:
   *
   *  1. The movement ledger row now carries `enrollmentId` (this repo's
   *     EnrollmentEvent has the column; the legacy one predates it).
   *  2. Seat capacity is not checked per import row — the legacy behavior.
   *     Bulk import is an onboarding act that fills a NEW year's sections;
   *     the console's per-seat flows (create/batch/update) enforce capacity,
   *     and registrar overrides exist there.
   */
  async importStudents(campusId: string, dto: ImportStudentsDto, caller: AuthUser) {
    const parsed = parseStudentImportCsv(dto.csv);
    if (parsed.missingColumns.length > 0) {
      throw new BadRequestException(
        `CSV header is missing required column(s): ${parsed.missingColumns.join(', ')}.`,
      );
    }
    if (parsed.rows.length === 0) {
      throw new BadRequestException(
        'No data rows found — paste one learner per line (last_name, first_name, sex, birthdate, grade_level).',
      );
    }
    if (parsed.rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `Import is capped at ${MAX_IMPORT_ROWS} rows per run (got ${parsed.rows.length}). Split the file.`,
      );
    }

    // Pass 1 — field-level validation (pure, no DB).
    const outcomes = parsed.rows.map((row) => validateStudentImportRow(row));
    const fieldValid = outcomes.filter(
      (outcome): outcome is Extract<(typeof outcomes)[number], { ok: true }> => outcome.ok,
    );

    // Prep — academic year, its sections, and the identities already on the
    // campus register that any row could collide with (same last+first+birthdate).
    const prep = await withTenant(this.prisma, campusId, async (tx) => {
      const year = await tx.academicYear.findFirst({
        where: { id: dto.academicYearId, campusId },
        select: { id: true, code: true },
      });
      if (!year) throw new NotFoundException('Academic year not found on this campus.');

      const sections = await tx.section.findMany({
        where: { academicYearId: year.id },
        select: { id: true, name: true, gradeLevel: true },
      });

      if (dto.defaultSectionId && !sections.some((section) => section.id === dto.defaultSectionId)) {
        throw new BadRequestException(
          'The default section does not belong to the selected academic year.',
        );
      }

      // Surnames narrow the query; the exact last+first+birthdate triple is
      // matched in JS because Person.birthDate is nullable.
      const surnames = [...new Set(fieldValid.map((o) => o.student.lastName.trim()))];
      const existing = fieldValid.length
        ? await tx.student.findMany({
            where: {
              campusId,
              person: { OR: surnames.map((lastName) => ({ lastName })) },
            },
            select: {
              person: { select: { lastName: true, firstName: true, birthDate: true } },
            },
          })
        : [];
      const existingKeys = new Set(
        existing
          .filter((row) => row.person.birthDate)
          .map((row) =>
            importDuplicateKey(
              row.person.lastName,
              row.person.firstName,
              isoDay(row.person.birthDate as Date),
            ),
          ),
      );
      return { year, sections, existingKeys };
    });

    // Pass 2 — section resolution + duplicate guards, in memory.
    const report: ImportReportRow[] = [];
    const validRows: ImportCommitRow[] = [];
    const seenKeys = new Set<string>();

    for (const outcome of outcomes) {
      if (isImportRowError(outcome)) {
        // Best-effort label from the raw cells — the row never validated.
        const raw = parsed.rows[outcome.row - 1]?.values;
        const name =
          [(raw?.last_name ?? '').trim(), (raw?.first_name ?? '').trim()]
            .filter(Boolean)
            .join(', ') || `Row ${outcome.row}`;
        report.push({ row: outcome.row, name, ok: false, error: outcome.error, sectionName: null });
        continue;
      }
      const student = outcome.student;
      const name = describeImportStudent(student);

      const matched = student.sectionName
        ? matchSectionByName(student.sectionName, prep.sections)
        : null;
      const section =
        matched ??
        (dto.defaultSectionId
          ? prep.sections.find((s) => s.id === dto.defaultSectionId) ?? null
          : null);
      if (!section) {
        report.push({
          row: outcome.row,
          name,
          ok: false,
          error: student.sectionName
            ? `Section "${student.sectionName}" not found in SY ${prep.year.code} and no default section is set.`
            : 'No section_name given and no default section is set.',
          sectionName: student.sectionName,
        });
        continue;
      }

      const key = importDuplicateKey(student.lastName, student.firstName, student.birthdateIso);
      if (prep.existingKeys.has(key)) {
        report.push({
          row: outcome.row,
          name,
          ok: false,
          error: 'A learner with the same name and birthdate is already on this campus register.',
          sectionName: section.name,
        });
        continue;
      }
      if (seenKeys.has(key)) {
        report.push({
          row: outcome.row,
          name,
          ok: false,
          error: 'Duplicate line — the same learner appears earlier in this file.',
          sectionName: section.name,
        });
        continue;
      }
      seenKeys.add(key);
      validRows.push({ row: outcome.row, student, section });
      report.push({ row: outcome.row, name, ok: true, error: null, sectionName: section.name });
    }

    const summary = {
      total: parsed.rows.length,
      valid: validRows.length,
      invalid: report.length - validRows.length,
    };
    const failed = report
      .filter((row) => !row.ok)
      .map((row) => ({ row: row.row, error: row.error ?? '' }));

    if (dto.dryRun) {
      return {
        dryRun: true,
        academicYear: { id: prep.year.id, code: prep.year.code },
        created: 0,
        rows: report,
        failed,
        summary,
      };
    }

    // Commit — one transaction per chunk (see chunkImportRows for why chunks,
    // not one big transaction). A chunk that throws at the DB level is retried
    // row-by-row so one culprit is reported instead of poisoning its 99
    // neighbours; the chunk's failed attempt rolls back cleanly first.
    let created = 0;
    const commitFailed: Array<{ row: number; error: string }> = [];
    const createOne = async (
      tx: Tx,
      item: ImportCommitRow,
    ): Promise<void> => {
      const person = await tx.person.create({
        data: {
          lastName: item.student.lastName,
          firstName: item.student.firstName,
          middleName: item.student.middleName,
          sex: item.student.sex,
          birthDate: item.student.birthDate,
        },
        select: { id: true },
      });
      // Student-number convention: Student carries no separate number column —
      // the cuid id is the learner identifier and lrn stays null until DepEd
      // assigns one (same as POST /students and the seed).
      const studentRow = await tx.student.create({
        data: { personId: person.id, campusId },
        select: { id: true },
      });
      const enrollment = await tx.enrollment.create({
        data: {
          campusId,
          studentId: studentRow.id,
          sectionId: item.section.id,
          academicYearId: prep.year.id,
          status: EnrollmentStatus.ENROLLED,
          source: 'IMPORT',
        },
        select: { id: true },
      });
      // Adaptation (named): this repo's EnrollmentEvent carries enrollmentId.
      await tx.enrollmentEvent.create({
        data: {
          campusId,
          enrollmentId: enrollment.id,
          studentId: studentRow.id,
          kind: 'IMPORTED',
          actorId: caller.sub,
          actorName: caller.name ?? caller.email,
          meta: { sectionId: item.section.id, academicYearId: prep.year.id, row: item.row },
        },
      });
      // Wave 6.2 (P0-2): a row that names a guardian leaves with a family —
      // Guardian Person + GuardianStudent link created in the SAME transaction
      // as the learner, so a June CSV import no longer produces a roster of
      // unreachable parents. Deliberately NO User/login here: logins are an
      // explicit, per-guardian act (POST /students/:id/guardians/:linkId/login),
      // never a side effect of pasting a spreadsheet.
      if (item.student.guardianName) {
        await this.ensureImportGuardian(tx, campusId, person.id, studentRow.id, {
          name: item.student.guardianName,
          phone: item.student.guardianPhone,
          relationship: item.student.guardianRelationship,
        });
      }
    };

    for (const chunk of chunkImportRows(validRows)) {
      try {
        await withTenant(this.prisma, campusId, async (tx) => {
          for (const item of chunk) await createOne(tx, item);
        });
        created += chunk.length;
      } catch {
        for (const item of chunk) {
          try {
            await withTenant(this.prisma, campusId, (tx) => createOne(tx, item));
            created += 1;
          } catch (e) {
            commitFailed.push({ row: item.row, error: (e as Error).message });
          }
        }
      }
    }

    const allFailed = [...failed, ...commitFailed];
    await this.record(campusId, caller, 'enrollment.import', 'Enrollment', null, {
      academicYearCode: prep.year.code,
      total: summary.total,
      created,
      failed: allFailed.length,
      defaultSectionId: dto.defaultSectionId ?? null,
    });

    return {
      dryRun: false,
      academicYear: { id: prep.year.id, code: prep.year.code },
      created,
      rows: report.map((row) =>
        commitFailed.some((failure) => failure.row === row.row)
          ? {
              ...row,
              ok: false,
              error:
                commitFailed.find((failure) => failure.row === row.row)?.error ??
                'Database write failed.',
            }
          : row,
      ),
      failed: allFailed,
      summary,
    };
  }

  /**
   * The import's family half (Wave 6.2): find-or-create the guardian Person
   * (matched case-insensitively on name, narrowed by phone when given), then
   * the campus Guardian, then the GuardianStudent link. Relationship falls
   * back to GUARDIAN — the import columns are optional, not graded.
   */
  private async ensureImportGuardian(
    tx: Tx,
    campusId: string,
    studentPersonId: string,
    studentId: string,
    guardian: { name: string; phone: string | null; relationship: string | null },
  ): Promise<void> {
    const { firstName, lastName } = splitPersonName(guardian.name);
    const phone = guardian.phone;

    // Person is a shared identity table (production-readiness.md §3); the
    // attached Guardian is always resolved/created with { personId, campusId }
    // so no access path widens.
    const matches = await tx.person.findMany({
      where: {
        id: { not: studentPersonId },
        lastName: { equals: lastName, mode: 'insensitive' },
        firstName: { equals: firstName, mode: 'insensitive' },
        ...(phone ? { phone } : {}),
      },
      select: { id: true },
      take: 2,
    });
    const person =
      matches[0] ??
      (await tx.person.create({
        data: { firstName, lastName, phone },
        select: { id: true },
      }));

    let guardianRow = await tx.guardian.findFirst({
      where: { personId: person.id, campusId },
      select: { id: true },
    });
    if (!guardianRow) {
      guardianRow = await tx.guardian.create({
        data: { personId: person.id, campusId },
        select: { id: true },
      });
    }

    const relationship = guardian.relationship?.trim() || 'GUARDIAN';
    const link = await tx.guardianStudent.findUnique({
      where: { guardianId_studentId: { guardianId: guardianRow.id, studentId } },
      select: { guardianId: true },
    });
    if (!link) {
      await tx.guardianStudent.create({
        data: { guardianId: guardianRow.id, studentId, relationship },
      });
    }
  }

  /* --------------------- C12: transferee credit evaluation ------------------- */

  /**
   * GET /enrollment/students/:id/transferee-evaluation — the registrar's
   * credit-evaluation sheet for one transferee, with its subject lines.
   * NET-NEW (item #14, C12): the legacy repo noted the feature absent and
   * this repo had no code either; the design is the honest minimum — one
   * sheet per learner (edited in place, not stacked), credit lines replaced
   * wholesale per save, and the COMPLETED signature stamped server-side.
   */
  async transfereeEvaluation(campusId: string, studentId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        select: { id: true, person: { select: { firstName: true, lastName: true } } },
      });
      if (!student) throw new NotFoundException('Student not found');

      const evaluation = await tx.transfereeEvaluation.findUnique({
        where: { campusId_studentId: { campusId, studentId } },
        include: {
          evaluatedBy: { select: { name: true } },
          credits: { orderBy: { createdAt: 'asc' } },
        },
      });
      if (!evaluation) return { evaluation: null };

      return {
        evaluation: {
          id: evaluation.id,
          previousSchool: evaluation.previousSchool,
          status: evaluation.status,
          notes: evaluation.notes,
          evaluatedByName: evaluation.evaluatedBy?.name ?? null,
          evaluatedAt: evaluation.evaluatedAt,
          updatedAt: evaluation.updatedAt,
          credits: evaluation.credits.map((credit) => ({
            id: credit.id,
            subjectName: credit.subjectName,
            gradeLevel: credit.gradeLevel,
            grade: credit.grade,
            units: credit.units,
            credited: credit.credited,
            note: credit.note,
          })),
        },
      };
    });
  }

  /**
   * POST /enrollment/students/:id/transferee-evaluation — save (upsert) the
   * whole sheet. The registrar submits the evaluation as one document; credit
   * lines are replaced wholesale inside the same tenant transaction so a
   * partial save can never half-exist. COMPLETED stamps the signature
   * (evaluatedBy/evaluatedAt); PENDING clears it — a sheet back in draft is
   * not a signed sheet, and the record must not claim otherwise.
   */
  async saveTransfereeEvaluation(
    campusId: string,
    studentId: string,
    dto: SaveTransfereeEvaluationDto,
    caller: AuthUser,
  ) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        select: { id: true },
      });
      if (!student) throw new NotFoundException('Student not found');

      const completed = dto.status === 'COMPLETED';
      const evaluation = await tx.transfereeEvaluation.upsert({
        where: { campusId_studentId: { campusId, studentId } },
        create: {
          campusId,
          studentId,
          previousSchool: dto.previousSchool,
          status: dto.status,
          notes: dto.notes ?? null,
          evaluatedById: completed ? caller.sub : null,
          evaluatedAt: completed ? new Date() : null,
        },
        update: {
          previousSchool: dto.previousSchool,
          status: dto.status,
          notes: dto.notes ?? null,
          evaluatedById: completed ? caller.sub : null,
          evaluatedAt: completed ? new Date() : null,
        },
        select: { id: true, status: true },
      });

      // The sheet is one document: replace its lines wholesale. Any partial
      // save would otherwise read as an evaluation the registrar never signed.
      await tx.transfereeCredit.deleteMany({ where: { evaluationId: evaluation.id } });
      if (dto.credits.length > 0) {
        await tx.transfereeCredit.createMany({
          data: dto.credits.map((credit) => ({
            campusId,
            evaluationId: evaluation.id,
            subjectName: credit.subjectName,
            gradeLevel: credit.gradeLevel ?? null,
            grade: credit.grade ?? null,
            units: credit.units ?? null,
            credited: credit.credited ?? false,
            note: credit.note ?? null,
          })),
        });
      }

      return { id: evaluation.id, status: evaluation.status };
    });

    await this.record(
      campusId,
      caller,
      'enrollment.transferee_evaluation_saved',
      'TransfereeEvaluation',
      result.id,
      {
        studentId,
        status: result.status,
        previousSchool: dto.previousSchool,
        creditLines: dto.credits.length,
        creditedLines: dto.credits.filter((credit) => credit.credited).length,
      },
    );
    return result;
  }

  async update(campusId: string, id: string, dto: UpdateEnrollmentDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Enrollment"
        WHERE "id" = ${id} AND "campusId" = ${campusId}
        FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundException('Enrollment not found');

      const enrollment = await tx.enrollment.findUnique({
        where: { id },
        include: { section: true, academicYear: true },
      });
      if (!enrollment) throw new NotFoundException('Enrollment not found');

      const data: Prisma.EnrollmentUncheckedUpdateInput = {};
      let movedTo: SectionRow | null = null;
      if (dto.sectionId && dto.sectionId !== enrollment.sectionId) {
        const initialSection = await this.loadSection(tx, dto.sectionId);
        if (initialSection.academicYearId !== enrollment.academicYearId) {
          throw new BadRequestException(
            'A learner can only move between sections of the same school year.',
          );
        }
        if (
          initialSection.levelType !== enrollment.section.levelType ||
          initialSection.gradeLevel !== enrollment.section.gradeLevel
        ) {
          throw new BadRequestException(
            'Section reassignment must stay within the learner’s current academic level and grade. Use the promotion workflow to move to another grade.',
          );
        }
        const targetStatus = dto.status ?? enrollment.status;
        const section = targetStatus === EnrollmentStatus.ENROLLED
          ? await this.lockSectionCapacity(tx, campusId, initialSection.id)
          : initialSection;
        if (targetStatus === EnrollmentStatus.ENROLLED) {
          await this.assertCapacity(tx, section, 1);
        }
        data.sectionId = section.id;
        movedTo = section;
      } else if (
        dto.status === EnrollmentStatus.ENROLLED &&
        enrollment.status !== EnrollmentStatus.ENROLLED
      ) {
        // Reactivating a dropped/transferred record consumes a seat just like
        // creating a new enrollment; it must not bypass section capacity.
        const section = await this.lockSectionCapacity(tx, campusId, enrollment.sectionId);
        await this.assertCapacity(tx, section, 1);
      }
      if (dto.status) data.status = dto.status;

      const updated = await tx.enrollment.update({
        where: { id },
        data,
        include: { student: { include: { person: true } }, section: true, academicYear: true },
      });
      // The movement ledger (Wave 6 parity): re-assignment and status movement
      // are separate kinds so the learner's history reads like the registrar's
      // desk, not like a diff.
      if (movedTo) {
        await tx.enrollmentEvent.create({
          data: {
            campusId,
            enrollmentId: id,
            studentId: enrollment.studentId,
            kind: 'SECTION_ASSIGNED',
            actorId: caller.sub,
            actorName: caller.name ?? caller.email,
            note: dto.note ?? null,
            meta: {
              fromSectionId: enrollment.sectionId,
              toSectionId: movedTo.id,
              fromSectionName: enrollment.section.name,
              toSectionName: movedTo.name,
            },
          },
        });
      }
      if (dto.status && dto.status !== enrollment.status) {
        await tx.enrollmentEvent.create({
          data: {
            campusId,
            enrollmentId: id,
            studentId: enrollment.studentId,
            kind: 'STATUS_CHANGED',
            actorId: caller.sub,
            actorName: caller.name ?? caller.email,
            note: dto.note ?? null,
            meta: {
              fromStatus: enrollment.status,
              toStatus: dto.status,
              sectionName: updated.section.name,
            },
          },
        });
      }
      return { before: enrollment, movedTo, updated: this.toEnrollmentDto(updated) };
    });

    const statusChanged = dto.status !== undefined && dto.status !== result.before.status;
    await this.record(
      campusId,
      caller,
      statusChanged ? 'enrollment.status_changed' : 'enrollment.reassigned',
      'Enrollment',
      result.updated.id,
      {
        studentId: result.updated.student.id,
        statusFrom: result.before.status,
        statusTo: result.updated.status,
        sectionFrom: result.before.section.name,
        sectionTo: result.updated.section.name,
        note: dto.note,
      },
    );
    return result.updated;
  }

  /* ------------------------------ 360° profile ----------------------------- */

  async profile(campusId: string, studentId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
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
          where: { studentId },
          include: { guardian: { include: { person: true } } },
        }),
        buildAttendancePayload(tx, studentId),
        buildGradesPayload(tx, studentId),
        buildFinancePayload(tx, studentId),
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

      const enrollments = await tx.enrollment.findMany({
        where: { sectionId, status: EnrollmentStatus.ENROLLED },
        include: {
          student: {
            include: {
              person: true,
              guardians: { include: { guardian: { include: { person: true } } } },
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

  private async lockEnrollmentIdentity(
    tx: Tx,
    campusId: string,
    studentId: string,
    academicYearId: string,
  ): Promise<void> {
    const key = `aass:enrollment:${campusId}:${studentId}:${academicYearId}`;
    await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT (pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NOT NULL) AS locked
    `;
  }

  private async lockSectionCapacity(
    tx: Tx,
    campusId: string,
    sectionId: string,
  ): Promise<SectionRow> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "Section"
      WHERE "id" = ${sectionId} AND "campusId" = ${campusId}
      FOR UPDATE
    `;
    if (!rows.length) throw new NotFoundException('Section not found');
    // Reload after the lock so a concurrent capacity update cannot leave this
    // transaction checking against a stale SectionRow read from before lock.
    return this.loadSection(tx, sectionId);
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

function ageOf(birthDate: Date | null): number | null {
  if (!birthDate) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - birthDate.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < birthDate.getUTCDate())) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}
