import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdmissionStatus,
  AcademicLevelType,
  ApplicantDocumentStatus,
  EnrollmentPeriodStatus,
  EnrollmentStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { AdmissionsPublicService } from './admissions.public.service';
import { canSetDocumentStatus } from './admissions.levels';
import {
  SECTION_FULL_MESSAGE,
  sectionChoiceRejectionMessage,
  validateSectionChoice,
} from './admissions.section-choice';
import {
  CreateRequirementDto,
  DecisionDto,
  DocumentStatusDto,
  ListApplicationsDto,
  ReopenDto,
  UpdateRequirementDto,
} from './admissions.dto';

type Tx = Prisma.TransactionClient;

/** Unambiguous alphabet for a human-typed code — no I/1, O/0, L look-alikes. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** How many applications one queue page may ask for. */
const MAX_PAGE = 200;

/**
 * The registrar side of admissions: the intake windows, the application queue,
 * the review desk, and the decision that turns an applicant into a learner.
 *
 * WHERE THE POWERS MEET
 * Every statement on the five admissions tables runs inside withTenant(), so
 * RLS scopes it — same as the public half. What this half ADDS is the one
 * write the public half may never do: approval, which provisions a Person + a
 * Student (and, when the application carries an email to hang one on, a login)
 * inside the same transaction that marks the application APPROVED. Nothing
 * touches a permanent identity table before that moment (docs/08 §4.2).
 *
 * AUDIT
 * Every mutation here records an AuditLog row through AuditService — these
 * callers are authenticated, unlike the public half, whose events go to
 * AdmissionEvent instead (docs/08 §4.3).
 */
@Injectable()
export class AdmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly publicApi: AdmissionsPublicService,
  ) {}

  /* -------------------------------- windows -------------------------------- */

  /** The windows the queue banner reports against, with the campus code. */
  async windows(campusId: string) {
    const [rows, campus] = await Promise.all([
      withTenant(this.prisma, campusId, (tx) =>
        tx.admissionWindow.findMany({
          include: { academicYear: { select: { code: true } } },
          orderBy: [{ opensAt: 'desc' }],
        }),
      ),
      // Campus carries no RLS; the code is shown in clear by design (docs/08 §4.1).
      this.prisma.campus.findUnique({
        where: { id: campusId },
        select: { admissionCode: true },
      }),
    ]);

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      opensAt: row.opensAt,
      closesAt: row.closesAt,
      levelTypes: row.levelTypes,
      academicYearId: row.academicYearId,
      academicYear: row.academicYear ? { code: row.academicYear.code } : null,
      academicYearCode: row.academicYear?.code ?? null,
      blurb: row.blurb,
      submissionCap: row.submissionCap,
      submissions: row.submissions,
      privacyNoticeVersion: row.privacyNoticeVersion,
      documentsDeleteAfterDays: row.documentsDeleteAfterDays,
      bannerAssetId: row.bannerAssetId,
      // The desk's one credential to hand out.
      campusCode: campus?.admissionCode ?? null,
    }));
  }

  /* ------------------------------- the queue ------------------------------- */

  async listApplications(campusId: string, query: ListApplicationsDto) {
    const take = Math.min(Math.max(query.take ?? 50, 1), MAX_PAGE);
    const skip = Math.max(query.skip ?? 0, 0);

    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.ApplicationWhereInput = { campusId };
      if (query.status) where.status = query.status as never;
      if (query.levelType) where.levelType = query.levelType as never;
      if (query.applicantType) where.applicantType = query.applicantType as never;
      if (query.documents === 'pending') {
        // A required UPLOAD item neither uploaded nor deferred nor waived.
        where.documents = {
          some: {
            requirement: { required: true, mode: 'UPLOAD' },
            status: { notIn: [ApplicantDocumentStatus.UPLOADED, ApplicantDocumentStatus.DEFERRED, ApplicantDocumentStatus.WAIVED] },
          },
        };
      } else if (query.documents === 'complete') {
        where.documents = {
          none: {
            requirement: { required: true, mode: 'UPLOAD' },
            status: { notIn: [ApplicantDocumentStatus.UPLOADED, ApplicantDocumentStatus.DEFERRED, ApplicantDocumentStatus.WAIVED] },
          },
        };
      }
      if (query.q) {
        const q = query.q.trim();
        where.OR = [
          { applicationNo: { contains: q, mode: 'insensitive' } },
          { firstName: { contains: q, mode: 'insensitive' } },
          { lastName: { contains: q, mode: 'insensitive' } },
        ];
      }

      const [total, rows] = await Promise.all([
        tx.application.count({ where }),
        tx.application.findMany({
          where,
          select: {
            id: true,
            applicationNo: true,
            firstName: true,
            lastName: true,
            levelType: true,
            gradeLevel: true,
            program: true,
            applicantType: true,
            status: true,
            submittedAt: true,
            createdAt: true,
          },
          orderBy: [
            // Submissions first, newest first; drafts trail by creation.
            { submittedAt: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'desc' },
          ],
          take,
          skip,
        }),
      ]);

      const receivedCounts = await tx.applicationDocument.groupBy({
        by: ['applicationId'],
        where: { applicationId: { in: rows.map((row) => row.id) }, status: { in: [ApplicantDocumentStatus.UPLOADED, ApplicantDocumentStatus.WAIVED] } },
        _count: { _all: true },
      });
      const totalCounts = await tx.applicationDocument.groupBy({
        by: ['applicationId'],
        where: { applicationId: { in: rows.map((row) => row.id) } },
        _count: { _all: true },
      });
      const received = new Map(receivedCounts.map((row) => [row.applicationId, row._count._all]));
      const totalDocs = new Map(totalCounts.map((row) => [row.applicationId, row._count._all]));

      return {
        total,
        items: rows.map((row) => ({
          id: row.id,
          applicationNo: row.applicationNo,
          firstName: row.firstName,
          lastName: row.lastName,
          levelType: row.levelType,
          gradeLevel: row.gradeLevel,
          program: row.program,
          applicantType: row.applicantType,
          status: row.status,
          submittedAt: row.submittedAt ?? row.createdAt,
          docsReceived: received.get(row.id) ?? 0,
          docsTotal: totalDocs.get(row.id) ?? 0,
        })),
      };
    });
  }

  /* ---------------------------- the review desk ---------------------------- */

  /** One application whole: identity, checklist with signed URLs, event trail. */
  async detail(campusId: string, id: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const application = await tx.application.findFirst({
        where: { id, campusId },
        include: {
          window: { include: { academicYear: { select: { code: true } } } },
          reviewedBy: { select: { name: true } },
          documents: { include: { requirement: true, asset: true } },
          events: { orderBy: { createdAt: 'desc' }, take: 50 },
        },
      });
      if (!application) throw new NotFoundException('Application not found');

      const items = await this.publicApi.checklistFor(tx, campusId, application);
      // Row identity folded onto the checklist lines the desk keys on, plus the
      // overdue flag (H7): a REQUESTED document whose `deferredUntil` — the
      // deadline the REQUEST_DOCS decision promised the family — has passed is
      // the desk's follow-up list, so it is computed here where the status and
      // the deadline meet, not re-derived (differently) in three UIs.
      const now = Date.now();
      const documents = items.map((item) => ({
        ...item,
        id: item.id ?? item.requirementId,
        isOverdue:
          item.status === 'REQUESTED' &&
          !!item.deferredUntil &&
          new Date(item.deferredUntil).getTime() < now,
      }));

      return {
        id: application.id,
        applicationNo: application.applicationNo,
        status: application.status,
        applicantType: application.applicantType,

        levelType: application.levelType,
        gradeLevel: application.gradeLevel,
        program: application.program,
        track: application.track,
        alternateProgram: application.alternateProgram,
        department: application.department,
        priorStrand: application.priorStrand,
        schoolYear: application.window.academicYear?.code ?? null,

        firstName: application.firstName,
        middleName: application.middleName,
        lastName: application.lastName,
        lrn: application.lrn,
        sex: application.sex,
        birthDate: application.birthDate ? application.birthDate.toISOString() : null,
        birthPlace: application.birthPlace,
        nationality: application.nationality,
        religion: application.religion,
        addressStreet: application.addressStreet,
        addressBarangay: application.addressBarangay,
        addressCity: application.addressCity,
        addressProvince: application.addressProvince,

        guardianName: application.guardianName,
        guardianRelation: application.guardianRelation,
        guardianPhone: application.guardianPhone,
        guardianEmail: application.guardianEmail,

        previousSchool: application.previousSchool,
        previousSchoolAddress: application.previousSchoolAddress,
        lastGradeCompleted: application.lastGradeCompleted,

        consentName: application.consentName,
        consentVersion: application.consentVersion,
        consentAt: application.consentAt,

        submittedAt: application.submittedAt,
        reviewedAt: application.reviewedAt,
        decisionReason: application.decisionReason,
        decisionNote: application.decisionNote,
        reviewedByName: application.reviewedBy?.name ?? null,

        provisionedStudentId: application.provisionedStudentId,
        provisionedStudent: null,
        window: {
          id: application.window.id,
          name: application.window.name,
          academicYearCode: application.window.academicYear?.code ?? null,
        },
        documents,
        events: application.events.map((event) => {
          const meta = (event.meta ?? null) as { note?: string } | null;
          return {
            id: event.id,
            kind: event.kind,
            at: event.createdAt,
            label: event.kind,
            actorName: null,
            note: meta?.note ?? null,
          };
        }),
      };
    });
  }

  /* ------------------------------ the decision ----------------------------- */

  /**
   * The four decisions. ACCEPT marks the application APPROVED and provisions
   * the learner plus any supplied guardian/parent identity in the SAME
   * transaction. Section placement stays a separate registrar action in the
   * Enrollment workspace (docs/08 §1, decision 4) — UNLESS the registrar
   * explicitly names a section on the accept (Wave 6): an explicit choice IS
   * the placement decision, so it enrolls immediately, capacity-checked. The
   * legacy auto-pick of the first section with room is deliberately not
   * ported; nothing is placed that the registrar did not choose.
   */
  async decide(campusId: string, id: string, dto: DecisionDto, caller: AuthUser) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      // Serialise the decision on the row, the same way submit does — two
      // registrars clicking ACCEPT must not race two Students into existence.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Application" WHERE "id" = ${id} AND "campusId" = ${campusId} FOR UPDATE`;
      if (!locked) throw new NotFoundException('Application not found');

      const application = await tx.application.findFirst({
        where: { id, campusId },
        include: {
          window: { select: { documentsDeleteAfterDays: true, academicYearId: true } },
        },
      });
      if (!application) throw new NotFoundException('Application not found');
      if (application.status === AdmissionStatus.DRAFT) {
        throw new BadRequestException('This application has not been submitted yet.');
      }

      const review = {
        reviewedAt: new Date(),
        reviewedById: caller.sub,
        decisionNote: dto.note ?? null,
      };

      if (dto.action === 'ACCEPT') {
        if (application.provisionedStudentId) {
          throw new ConflictException('This application has already provisioned a student.');
        }
        const provisioned = await this.provision(tx, campusId, application, caller, {
          sectionId: dto.sectionId,
          createAssessment: dto.createAssessment ?? true,
        });
        const updated = await tx.application.update({
          where: { id },
          data: {
            status: AdmissionStatus.APPROVED,
            decisionReason: dto.reason ?? null,
            provisionedStudentId: provisioned.studentId,
            documentsDeleteAfter: this.documentsDeleteAfter(
              new Date(),
              application.window.documentsDeleteAfterDays,
            ),
            ...review,
          },
        });
        await tx.admissionEvent.create({
          data: {
            campusId,
            applicationId: id,
            kind: 'DECIDED',
            meta: {
              action: 'ACCEPT',
              provisioned: true,
              guardianLinked: Boolean(provisioned.guardianProvisioning?.linked),
              parentAccountLinked: Boolean(provisioned.guardianProvisioning?.parentAccountLinked),
              parentAccountCreated: Boolean(provisioned.guardianProvisioning?.parentAccountCreated),
              credentialSetupRequired: Boolean(provisioned.guardianProvisioning?.credentialSetupRequired),
              // Wave 6 — what acceptance did beyond the identities.
              sectionId: provisioned.sectionId,
              assessmentId: provisioned.assessmentId,
              enrollmentPeriodId: provisioned.enrollmentPeriodId,
            } as Prisma.InputJsonValue,
          },
        });
        return {
          status: updated.status,
          provisionedStudentId: updated.provisionedStudentId,
          student: provisioned.student,
          guardianProvisioning: provisioned.guardianProvisioning,
          sectionId: provisioned.sectionId,
          sectionName: provisioned.sectionName,
          assessmentId: provisioned.assessmentId,
          enrollmentPeriodId: provisioned.enrollmentPeriodId,
        };
      }

      if (dto.action === 'WAITLIST') {
        const updated = await tx.application.update({
          where: { id },
          data: { status: AdmissionStatus.WAITLISTED, decisionReason: dto.reason ?? null, ...review },
        });
        await this.decisionEvent(tx, campusId, id, 'WAITLIST');
        return { status: updated.status, provisionedStudentId: null, student: null };
      }

      if (dto.action === 'REJECT') {
        // Shown to the family verbatim — a rejection without a reason is a
        // door closed without a word, and the desk's own form requires one.
        if (!dto.reason?.trim()) {
          throw new BadRequestException('A rejection must carry a reason for the family.');
        }
        const updated = await tx.application.update({
          where: { id },
          data: { status: AdmissionStatus.REJECTED, decisionReason: dto.reason, ...review },
        });
        await this.decisionEvent(tx, campusId, id, 'REJECT');
        return { status: updated.status, provisionedStudentId: null, student: null };
      }

      // REQUEST_DOCS — back to the family with a named list. With no codes the
      // request names every still-outstanding required upload; with codes, just
      // those. The note rides on each row so the status page shows it beside
      // the document it explains, and `dueAt` becomes the family's deadline.
      const outstanding = await tx.applicationDocument.findMany({
        where: {
          applicationId: id,
          status: { notIn: [ApplicantDocumentStatus.UPLOADED, ApplicantDocumentStatus.DEFERRED, ApplicantDocumentStatus.WAIVED] },
          requirement: { required: true, mode: 'UPLOAD' },
        },
        include: { requirement: { select: { code: true } } },
      });
      const named = new Set(dto.requirementCodes ?? []);
      const targets = named.size > 0
        ? outstanding.filter((doc) => named.has(doc.requirement.code))
        : outstanding;
      if (targets.length === 0 && dto.requirementCodes && dto.requirementCodes.length > 0) {
        throw new BadRequestException('None of the named documents are still outstanding.');
      }
      for (const doc of targets) {
        await tx.applicationDocument.update({
          where: { id: doc.id },
          data: {
            status: ApplicantDocumentStatus.REQUESTED,
            reviewerNote: dto.note ?? null,
            deferredUntil: dto.dueAt ? new Date(dto.dueAt) : doc.deferredUntil,
          },
        });
      }
      const updated = await tx.application.update({
        where: { id },
        data: { status: AdmissionStatus.NEEDS_DOCUMENTS, decisionReason: dto.note ?? null, ...review },
      });
      await this.decisionEvent(tx, campusId, id, 'REQUEST_DOCS', targets.length);
      return { status: updated.status, provisionedStudentId: null, student: null };
    });

    await this.record(campusId, caller, 'admissions.decision', 'Application', id, {
      action: dto.action,
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      ...(dto.note !== undefined ? { note: dto.note } : {}),
      ...(dto.requirementCodes !== undefined ? { requirementCodes: dto.requirementCodes } : {}),
      ...(dto.dueAt !== undefined ? { dueAt: dto.dueAt } : {}),
      ...(result.provisionedStudentId ? { provisionedStudentId: result.provisionedStudentId } : {}),
    });

    return result;
  }

  /* -------------------------------- reopen --------------------------------- */

  /** Put a decided application back into the queue, erasing the decision. */
  async reopen(campusId: string, id: string, dto: ReopenDto, caller: AuthUser) {
    const status = await withTenant(this.prisma, campusId, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Application" WHERE "id" = ${id} AND "campusId" = ${campusId} FOR UPDATE`;
      if (!locked) throw new NotFoundException('Application not found');

      const application = await tx.application.findFirst({
        where: { id, campusId },
        select: { status: true, provisionedStudentId: true },
      });
      if (!application) throw new NotFoundException('Application not found');
      if (application.status === AdmissionStatus.DRAFT) {
        throw new ConflictException('A draft has no decision to reopen.');
      }
      if (application.provisionedStudentId) {
        throw new ConflictException(
          'A student record was already provisioned from this application. Withdraw or transfer the learner instead.',
        );
      }

      await tx.application.update({
        where: { id },
        data: {
          status: AdmissionStatus.UNDER_REVIEW,
          reviewedAt: null,
          reviewedById: null,
          decisionReason: null,
          decisionNote: null,
        },
      });
      await tx.admissionEvent.create({
        data: {
          campusId,
          applicationId: id,
          kind: 'REOPENED',
          meta: { reason: dto.reason } as Prisma.InputJsonValue,
        },
      });
      return AdmissionStatus.UNDER_REVIEW;
    });

    await this.record(campusId, caller, 'admissions.reopened', 'Application', id, {
      reason: dto.reason,
    });
    return { status };
  }

  /* --------------------- requirement config (Grok H7) ---------------------- */

  /**
   * The configured checklist of one window. This used to live only in the
   * seed; a checklist a registrar cannot read cannot be audited, and one they
   * cannot change cannot serve a campus that runs different documents per
   * intake. The public form is GENERATED from these rows, so an edit here
   * re-shapes the family's next application with no deploy.
   */
  async listRequirements(campusId: string, windowId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.requireWindow(tx, campusId, windowId);
      const rows = await tx.admissionRequirement.findMany({
        where: { windowId, campusId },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map(requirementPayload);
    });
  }

  async createRequirement(
    campusId: string,
    windowId: string,
    dto: CreateRequirementDto,
    caller: AuthUser,
  ) {
    // The brief's body names `kind` and `isSubmitBlocker`; the schema names
    // `mode` and `required`. Canonical fields win when both arrive.
    const mode = dto.mode ?? dto.kind;
    if (!mode) {
      throw new BadRequestException('mode is required — one of UPLOAD, DECLARE, SCHOOL_REQUESTS.');
    }
    const required = dto.required ?? dto.isSubmitBlocker ?? true;

    const created = await withTenant(this.prisma, campusId, async (tx) => {
      await this.requireWindow(tx, campusId, windowId);
      try {
        return await tx.admissionRequirement.create({
          data: {
            campusId,
            windowId,
            code: dto.code.trim(),
            label: dto.label.trim(),
            description: dto.description ?? null,
            mode: mode as never,
            required,
            levelTypes: (dto.levelTypes ?? []) as never,
            applicantTypes: (dto.applicantTypes ?? []) as never,
            guidance: dto.guidance ?? null,
            order: dto.order ?? 0,
          },
        });
      } catch (error) {
        // The code is the checklist's stable machine key — the applicant saw
        // it, REQUEST_DOCS names it. Two rows with one code would make the
        // checklist unreproducible, so the per-window unique is a 409.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException(
            `A requirement with code ${dto.code} already exists in this window.`,
          );
        }
        throw error;
      }
    });

    await this.record(campusId, caller, 'admissions.requirement_created', 'AdmissionRequirement', created.id, {
      windowId,
      code: created.code,
      label: created.label,
      mode: created.mode,
      required: created.required,
      isSubmitBlocker: created.required,
      levelTypes: created.levelTypes,
      applicantTypes: created.applicantTypes,
      order: created.order,
    });
    return requirementPayload(created);
  }

  async updateRequirement(
    campusId: string,
    id: string,
    dto: UpdateRequirementDto,
    caller: AuthUser,
  ) {
    const { before, after } = await withTenant(this.prisma, campusId, async (tx) => {
      const before = await tx.admissionRequirement.findFirst({ where: { id, campusId } });
      if (!before) throw new NotFoundException('Requirement not found');

      const after = await tx.admissionRequirement.update({
        where: { id },
        data: {
          ...(dto.label !== undefined ? { label: dto.label } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.mode !== undefined ? { mode: dto.mode as never } : {}),
          ...(dto.required !== undefined ? { required: dto.required } : {}),
          ...(dto.levelTypes !== undefined ? { levelTypes: dto.levelTypes as never } : {}),
          ...(dto.applicantTypes !== undefined
            ? { applicantTypes: dto.applicantTypes as never }
            : {}),
          ...(dto.guidance !== undefined ? { guidance: dto.guidance } : {}),
          ...(dto.order !== undefined ? { order: dto.order } : {}),
        },
      });
      return { before, after };
    });

    // The before/after pair is the C5 meta convention: the audit drawer turns
    // these two keys into a side-by-side diff instead of raw JSON.
    await this.record(campusId, caller, 'admissions.requirement_updated', 'AdmissionRequirement', id, {
      before: requirementAuditSnapshot(before),
      after: requirementAuditSnapshot(after),
    });
    return requirementPayload(after);
  }

  async deleteRequirement(campusId: string, id: string, caller: AuthUser) {
    const before = await withTenant(this.prisma, campusId, async (tx) => {
      const before = await tx.admissionRequirement.findFirst({
        where: { id, campusId },
        include: { _count: { select: { documents: true } } },
      });
      if (!before) throw new NotFoundException('Requirement not found');

      // A requirement documents already attach is part of those applications'
      // history — deleting it would silently rewrite what the family was asked
      // for and orphan the rows that point at it. Retire it instead (PATCH
      // required=false) so past applications keep their shape.
      const attached = before._count.documents;
      if (attached > 0) {
        throw new ConflictException(
          `${attached} application document${attached === 1 ? '' : 's'} already reference this requirement. Set it to not required instead of deleting it, so recorded applications keep their checklist.`,
        );
      }

      await tx.admissionRequirement.delete({ where: { id } });
      return before;
    });

    await this.record(campusId, caller, 'admissions.requirement_deleted', 'AdmissionRequirement', id, {
      before: requirementAuditSnapshot(before),
    });
    return { ok: true };
  }

  /* ------------------ document verdicts (Grok H7) -------------------------- */

  /**
   * The desk's per-document status setter — the REJECTED / WAIVED verdicts and
   * the "mark received" the applicant side can never perform. Legal
   * transitions live in `canSetDocumentStatus` (admissions.levels.ts) so the
   * rule is unit-testable; this method only resolves rows, applies the map,
   * and records who decided what.
   */
  async setDocumentStatus(
    campusId: string,
    applicationId: string,
    documentId: string,
    dto: DocumentStatusDto,
    caller: AuthUser,
  ) {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const application = await tx.application.findFirst({
        where: { id: applicationId, campusId },
        select: { id: true, windowId: true },
      });
      if (!application) throw new NotFoundException('Application not found');

      const note = dto.note?.trim() ? dto.note.trim() : null;
      if (dto.status === 'REJECTED' && !note) {
        throw new BadRequestException(
          'A note is required when rejecting a document — the family sees it verbatim on the status page.',
        );
      }

      let row = await tx.applicationDocument.findFirst({
        where: { id: documentId, applicationId, campusId },
        include: { requirement: true },
      });
      let beforeStatus: string;

      if (row) {
        beforeStatus = row.status;
        if (row.requirement.mode !== 'UPLOAD') {
          throw new BadRequestException(
            'Only uploaded documents are decided from the desk. DECLARE items are ticked on the form; SCHOOL_REQUESTS items are the school\u2019s own request.',
          );
        }
        if (!canSetDocumentStatus(beforeStatus, dto.status)) {
          throw new ConflictException(
            `A document in state ${beforeStatus} cannot move to ${dto.status}.`,
          );
        }
        await tx.applicationDocument.update({
          where: { id: row.id },
          data: {
            status: dto.status,
            reviewerNote: note,
            reviewedAt: new Date(),
            ...(dto.status === 'UPLOADED' ? { receivedAt: new Date() } : {}),
          },
        });
      } else {
        // No materialised row: the desk was handed a REQUIREMENT id (the
        // checklist folds `id: row.id ?? requirementId`), i.e. an item that was
        // never uploaded. Only "mark received" is meaningful there — a verdict
        // on a file that does not exist is not a verdict.
        if (dto.status !== 'UPLOADED') {
          throw new ConflictException(
            'This document has not been received yet, so it cannot be rejected or waived from here.',
          );
        }
        const requirement = await tx.admissionRequirement.findFirst({
          where: { id: documentId, windowId: application.windowId, campusId },
        });
        if (!requirement) throw new NotFoundException('Document not found');
        if (requirement.mode !== 'UPLOAD') {
          throw new BadRequestException(
            'Only uploaded documents are decided from the desk.',
          );
        }
        beforeStatus = 'EXPECTED';
        try {
          row = await tx.applicationDocument.create({
            data: {
              campusId,
              applicationId,
              requirementId: requirement.id,
              status: 'UPLOADED',
              receivedAt: new Date(),
              reviewedAt: new Date(),
              reviewerNote: note,
            },
            include: { requirement: true },
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new ConflictException('This document row already exists.');
          }
          throw error;
        }
      }

      // Rejections belong on the family-visible event trail too — the status
      // page reads AdmissionEvent, not the governance audit log.
      if (dto.status === 'REJECTED') {
        await tx.admissionEvent.create({
          data: {
            campusId,
            applicationId,
            kind: 'DOC_REJECTED',
            meta: {
              requirement: row.requirement.code,
              note: note ?? undefined,
            } as Prisma.InputJsonValue,
          },
        });
      }

      return { id: row.id, code: row.requirement.code, before: beforeStatus, after: dto.status };
    });

    await this.record(campusId, caller, 'admissions.document_marked', 'ApplicationDocument', result.id, {
      applicationId,
      requirementCode: result.code,
      before: { status: result.before },
      after: { status: result.after },
      ...(dto.note !== undefined ? { note: dto.note } : {}),
    });

    return {
      id: result.id,
      requirementCode: result.code,
      status: result.after,
      previousStatus: result.before,
    };
  }

  /* ---------------------------- the campus code ---------------------------- */

  /**
   * Rotate the admission code. The old code stops starting applications the
   * moment this commits; every family already holding a tracking code is
   * untouched — the code gates START, never READ (docs/08 §4.1).
   */
  async rotateCampusCode(campusId: string, caller: AuthUser) {
    const campus = await this.prisma.campus.findUnique({
      where: { id: campusId },
      select: { id: true, admissionCode: true },
    });
    if (!campus) throw new NotFoundException('Campus not found');

    const admissionCode = await this.freshCode();
    await this.prisma.campus.update({ where: { id: campusId }, data: { admissionCode } });

    await withTenant(this.prisma, campusId, (tx) =>
      tx.admissionEvent.create({
        data: {
          campusId,
          kind: 'ROTATED',
          meta: { hadCode: Boolean(campus.admissionCode) } as Prisma.InputJsonValue,
        },
      }),
    );
    await this.record(campusId, caller, 'admissions.campus_code_rotated', 'Campus', campusId, {
      hadCode: Boolean(campus.admissionCode),
    });
    return { admissionCode, campus: { id: campusId, admissionCode } };
  }

  /* -------------------------------- helpers -------------------------------- */

  /**
   * The ACCEPT provisioning, inside the decision transaction.
   *
   *   Person  — the cross-campus identity, written ONLY now (docs/08 §4.2).
   *   Student — campus-scoped, carrying the LRN when the family gave one; an
   *             LRN that already belongs to another learner is a 409, not a
   *             silent overwrite.
   *   Guardian — when a guardian name is supplied, create or reuse a PARENT
   *             account and link it to the learner. There is no email delivery
   *             yet, so a newly issued password is unguessable and the office
   *             must reset it at handoff.
   *   Enrollment — the registrar assigns a section after approval in the
   *             Enrollment workspace; ACCEPT does not create an active seat.
   *             EXCEPTION (Wave 6): when the registrar names a section ON the
   *             accept, that choice IS the placement decision and the seat is
   *             created here — validated (campus/grade/year) and capacity-
   *             checked via validateSectionChoice; a full section trips
   *             SECTION_FULL so the desk can waitlist instead.
   *   Assessment — Wave 6, on by default: the enrollment-fee assessment is
   *             copied from the campus's active fee items for the grade. No
   *             items, no assessment — an unpriced campus must not block an
   *             approval. No Payment: orNumber is finance-owned.
   */
  private async provision(
    tx: Tx,
    campusId: string,
    application: {
      firstName: string;
      lastName: string;
      middleName: string | null;
      sex: string | null;
      birthDate: Date | null;
      lrn: string | null;
      addressStreet: string | null;
      addressBarangay: string | null;
      addressCity: string | null;
      addressProvince: string | null;
      guardianEmail: string | null;
      guardianPhone: string | null;
      guardianName: string | null;
      guardianRelation: string | null;
      windowId: string;
      levelType: AcademicLevelType;
      gradeLevel: string;
    },
    _caller: AuthUser,
    opts: { sectionId?: string; createAssessment: boolean } = { createAssessment: false },
  ): Promise<{
    studentId: string;
    student: { id: string; lrn: string | null; name: string } | null;
    guardianProvisioning: {
      linked: boolean;
      parentAccountLinked: boolean;
      parentAccountCreated: boolean;
      credentialSetupRequired: boolean;
    } | null;
    /** Wave 6 — the seat created by an explicit accept-time section, if any. */
    sectionId: string | null;
    sectionName: string | null;
    /** Wave 6 — the enrollment-fee assessment, when the campus prices the grade. */
    assessmentId: string | null;
    /** Wave 6 — the OPEN enrollment season this intake rode in on (informational). */
    enrollmentPeriodId: string | null;
  }> {
    const person = await tx.person.create({
      data: {
        firstName: application.firstName,
        lastName: application.lastName,
        middleName: application.middleName,
        sex: application.sex,
        birthDate: application.birthDate,
        // These contact fields belong to the guardian, not the learner. The
        // guardian gets a distinct Person record below, linked through
        // GuardianStudent; duplicating parent contact data on the child's
        // identity would make the student profile misrepresent whose details
        // they are.
        email: null,
        phone: null,
        address:
          [application.addressStreet, application.addressBarangay, application.addressCity, application.addressProvince]
            .map((part) => part?.trim())
            .filter(Boolean)
            .join(', ') || null,
      },
    });

    const lrn = application.lrn?.trim() || null;
    let student;
    try {
      student = await tx.student.create({
        data: { personId: person.id, campusId, lrn, status: 'ACTIVE' },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'That LRN already belongs to another learner. Correct it on the application and accept again.',
        );
      }
      throw error;
    }

    // Parent portal provisioning follows the application fields' actual
    // meaning: guardianEmail belongs to a PARENT account, never the learner's
    // STUDENT login. Create/reuse a campus guardian identity and link this child.
    const guardianName = application.guardianName?.trim() ?? '';
    const guardianEmail = application.guardianEmail?.trim().toLowerCase() ?? '';
    let guardianProvisioning: {
      linked: boolean;
      parentAccountLinked: boolean;
      parentAccountCreated: boolean;
      credentialSetupRequired: boolean;
    } | null = null;
    if (guardianName) {
      let parentAccountCreated = false;
      let parentUser: { id: string; role: Role; campusId: string | null; active: boolean } | null = null;
      if (guardianEmail) {
        // Siblings can be accepted concurrently with the same guardian email.
        // Lock by normalized email (global because User.email is globally
        // unique), so the second transaction reuses the first account instead
        // of racing into a raw P2002 on User or Guardian.userId.
        const guardianKey = `aass:admission-parent:${guardianEmail}`;
        await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT (pg_advisory_xact_lock(hashtextextended(${guardianKey}, 0)) IS NOT NULL) AS locked
        `;
        parentUser = await tx.user.findUnique({
          where: { email: guardianEmail },
          select: { id: true, role: true, campusId: true, active: true },
        });
        if (parentUser && parentUser.role !== Role.PARENT) {
          throw new ConflictException(
            'The guardian email already belongs to a non-parent account. Ask the campus administrator to resolve the account before accepting this application.',
          );
        }
        if (parentUser && parentUser.campusId !== campusId) {
          throw new ConflictException(
            'The guardian email is already registered to another campus. Ask the campus administrator to resolve the account before accepting this application.',
          );
        }
        if (parentUser && !parentUser.active) {
          throw new ConflictException(
            'The guardian account is inactive. Ask the campus administrator to review it before accepting this application.',
          );
        }
        if (!parentUser) {
          // No email delivery exists yet. The account is PARENT-scoped and has
          // an unguessable temporary password for the office to reset at handoff.
          const temporary = randomBytes(32).toString('base64url');
          parentUser = await tx.user.create({
            data: {
              email: guardianEmail,
              passwordHash: bcrypt.hashSync(temporary, 10),
              name: guardianName,
              role: Role.PARENT,
              campusId,
            },
            select: { id: true, role: true, campusId: true, active: true },
          });
          parentAccountCreated = true;
        }
      }

      let guardian = parentUser
        ? await tx.guardian.findUnique({
            where: { userId: parentUser.id },
            select: { id: true, campusId: true },
          })
        : null;
      if (guardian && guardian.campusId !== campusId) {
        throw new ConflictException(
          'The existing guardian profile is assigned to another campus.',
        );
      }
      if (!guardian) {
        const nameParts = guardianName.split(/\s+/);
        const firstName = nameParts.shift() || 'Guardian';
        const lastName = nameParts.join(' ') || 'Guardian';
        const guardianPerson = await tx.person.create({
          data: {
            firstName,
            lastName,
            email: guardianEmail || null,
            phone: application.guardianPhone?.trim() || null,
          },
        });
        guardian = await tx.guardian.create({
          data: {
            personId: guardianPerson.id,
            campusId,
            userId: parentUser?.id ?? null,
          },
          select: { id: true, campusId: true },
        });
      }

      await tx.guardianStudent.upsert({
        where: {
          guardianId_studentId: { guardianId: guardian.id, studentId: student.id },
        },
        update: {
          relationship: application.guardianRelation?.trim() || 'Guardian',
        },
        create: {
          guardianId: guardian.id,
          studentId: student.id,
          relationship: application.guardianRelation?.trim() || 'Guardian',
        },
      });
      guardianProvisioning = {
        linked: true,
        parentAccountLinked: Boolean(parentUser),
        parentAccountCreated,
        credentialSetupRequired: parentAccountCreated,
      };
    }

    // Wave 6 — the seat. Only an EXPLICIT registrar choice enrolls here; the
    // validateSectionChoice walls (campus / grade / window year / capacity)
    // run before the Enrollment row is written, so an overbooked accept rolls
    // the whole decision back with SECTION_FULL — the desk's waitlist tripwire.
    let sectionId: string | null = null;
    let sectionName: string | null = null;
    // The school year the intake anchors to: the placed section's year when a
    // seat is created, else the window's year (null when it carries none).
    let placementYearId: string | null = null;
    if (opts.sectionId) {
      const chosen = await tx.section.findFirst({
        where: { id: opts.sectionId, campusId },
        select: {
          id: true,
          campusId: true,
          name: true,
          gradeLevel: true,
          academicYearId: true,
          capacity: true,
        },
      });
      if (!chosen) throw new BadRequestException('That section does not exist on this campus.');

      // The window's school year anchors the year wall (null when the window
      // carries none — then only campus/grade/capacity apply).
      const windowYearId = (
        await tx.admissionWindow.findFirst({
          where: { id: application.windowId, campusId },
          select: { academicYearId: true },
        })
      )?.academicYearId ?? null;
      const enrolled = await tx.enrollment.count({
        where: { sectionId: chosen.id, status: EnrollmentStatus.ENROLLED },
      });
      const verdict = validateSectionChoice(chosen, {
        sectionId: chosen.id,
        campusId,
        gradeLevel: application.gradeLevel,
        windowAcademicYearId: windowYearId,
        enrolledCount: enrolled,
      });
      if (!verdict.ok) {
        if (verdict.reason === 'SECTION_FULL') {
          throw new ConflictException(SECTION_FULL_MESSAGE);
        }
        throw new BadRequestException(sectionChoiceRejectionMessage(verdict));
      }
      await tx.enrollment.create({
        data: {
          campusId,
          studentId: student.id,
          sectionId: chosen.id,
          academicYearId: chosen.academicYearId,
          source: 'ADMISSION',
        },
      });
      sectionId = chosen.id;
      sectionName = chosen.name;
      placementYearId = chosen.academicYearId;
    } else {
      placementYearId =
        (
          await tx.admissionWindow.findFirst({
            where: { id: application.windowId, campusId },
            select: { academicYearId: true },
          })
        )?.academicYearId ?? null;
    }

    // Wave 6 — the enrollment-fee assessment: one Assessment per student+year
    // (the schema's own unique), items copied name/amount from the campus's
    // active fee items for the grade. The Payment is deliberately NOT created
    // here: orNumber is a finance-owned series.
    let assessmentId: string | null = null;
    if (opts.createAssessment && placementYearId) {
      assessmentId = await this.ensureAssessment(
        tx,
        campusId,
        student.id,
        placementYearId,
        application.gradeLevel,
      );
    }

    // Wave 6 — the enrollment season this intake rode in on, when one is OPEN
    // for that school year. Informational (funnel + page copy only).
    let enrollmentPeriodId: string | null = null;
    if (placementYearId) {
      const period = await tx.enrollmentPeriod.findFirst({
        where: { campusId, academicYearId: placementYearId, status: EnrollmentPeriodStatus.OPEN },
        select: { id: true },
      });
      enrollmentPeriodId = period?.id ?? null;
    }

    return {
      studentId: student.id,
      student: {
        id: student.id,
        lrn: student.lrn,
        name: [application.lastName, application.firstName].filter(Boolean).join(', '),
      },
      guardianProvisioning,
      sectionId,
      sectionName,
      assessmentId,
      enrollmentPeriodId,
    };
  }

  /**
   * Wave 6 — the enrollment-fee assessment: one Assessment per student+year
   * (the schema's own unique), items copied name/amount from the campus's
   * active fee items for the grade (gradeLevel null = all levels). Returns
   * null when the campus has no fee structure for the grade yet — an approval
   * must not block on finance setup. An existing assessment for the
   * learner+year is reused, never duplicated.
   */
  private async ensureAssessment(
    tx: Tx,
    campusId: string,
    studentId: string,
    academicYearId: string,
    gradeLevel: string,
  ): Promise<string | null> {
    const existing = await tx.assessment.findFirst({
      where: { studentId, academicYearId },
      select: { id: true },
    });
    if (existing) return existing.id;

    const feeItems = await tx.feeItem.findMany({
      where: { campusId, active: true, OR: [{ gradeLevel: null }, { gradeLevel }] },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    if (feeItems.length === 0) return null;

    const total = feeItems.reduce((sum, item) => sum + item.amount, 0);
    const assessment = await tx.assessment.create({
      data: {
        campusId,
        studentId,
        academicYearId,
        total,
        items: {
          create: feeItems.map((item) => ({
            feeItemId: item.id,
            name: item.name,
            amount: item.amount,
          })),
        },
      },
      select: { id: true },
    });
    return assessment.id;
  }

  /** `now + documentsDeleteAfterDays`, the window's own retention promise. */
  private documentsDeleteAfter(from: Date, days: number): Date {
    return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
  }

  private async decisionEvent(
    tx: Tx,
    campusId: string,
    applicationId: string,
    action: string,
    documents?: number,
  ): Promise<void> {
    await tx.admissionEvent.create({
      data: {
        campusId,
        applicationId,
        kind: 'DECIDED',
        meta: {
          action,
          ...(documents !== undefined ? { documents } : {}),
        } as Prisma.InputJsonValue,
      },
    });
  }

  /** A fresh code, unique by construction (retry on the astronomically rare clash). */
  private async freshCode(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let code = '';
      const bytes = randomBytes(8);
      for (let i = 0; i < 8; i += 1) {
        code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
      }
      const clash = await this.prisma.campus.findUnique({
        where: { admissionCode: code },
        select: { id: true },
      });
      if (!clash) return code;
    }
    throw new ConflictException('Could not allocate a fresh admission code; try again.');
  }

  /** The window a checklist is configured against — or a 404 with a name. */
  private async requireWindow(tx: Tx, campusId: string, windowId: string) {
    const window_ = await tx.admissionWindow.findFirst({
      where: { id: windowId, campusId },
      select: { id: true },
    });
    if (!window_) throw new NotFoundException('Admission window not found');
    return window_;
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

/** The requirement shape the desk's config editor reads (dates dropped). */
function requirementPayload(row: {
  id: string;
  windowId: string;
  code: string;
  label: string;
  description: string | null;
  mode: string;
  required: boolean;
  levelTypes: string[];
  applicantTypes: string[];
  guidance: string | null;
  order: number;
}) {
  return {
    id: row.id,
    windowId: row.windowId,
    code: row.code,
    label: row.label,
    description: row.description,
    mode: row.mode,
    required: row.required,
    levelTypes: row.levelTypes,
    applicantTypes: row.applicantTypes,
    guidance: row.guidance,
    order: row.order,
  };
}

/** The audit-friendly subset of a requirement row — small, JSON-safe, comparable. */
function requirementAuditSnapshot(row: {
  code: string;
  label: string;
  mode: string;
  required: boolean;
  levelTypes: string[];
  applicantTypes: string[];
  guidance: string | null;
  order: number;
}) {
  return {
    code: row.code,
    label: row.label,
    mode: row.mode,
    required: row.required,
    levelTypes: row.levelTypes,
    applicantTypes: row.applicantTypes,
    guidance: row.guidance,
    order: row.order,
  };
}
