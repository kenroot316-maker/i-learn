import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CampusStatus,
  EnrollmentStatus,
  Prisma,
  Role,
  StudentTransferEventType,
  StudentTransferStatus,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import {
  AcceptStudentTransferDto,
  AcknowledgeStudentTransferDto,
  CancelStudentTransferDto,
  CreateStudentTransferDto,
  ListStudentTransfersDto,
  TransferDecisionNoteDto,
} from './student-transfers.dto';

type Tx = Prisma.TransactionClient;

const OPEN_STATUSES: StudentTransferStatus[] = [
  StudentTransferStatus.REQUESTED,
  StudentTransferStatus.SOURCE_RELEASED,
  StudentTransferStatus.DESTINATION_ACCEPTED,
  StudentTransferStatus.READY_TO_FINALIZE,
];

const TRANSFER_SELECT = {
  id: true,
  organizationId: true,
  studentId: true,
  sourceCampusId: true,
  destinationCampusId: true,
  status: true,
  reason: true,
  effectiveDate: true,
  requestedById: true,
  requestedByName: true,
  requestedByRole: true,
  idempotencyKey: true,
  requestNote: true,
  studentNameSnapshot: true,
  studentLrnSnapshot: true,
  sourceCampusNameSnapshot: true,
  destinationCampusNameSnapshot: true,
  sourceSectionNameSnapshot: true,
  sourceAcademicYearCodeSnapshot: true,
  sourceLevelSnapshot: true,
  targetSectionNameSnapshot: true,
  targetAcademicYearCodeSnapshot: true,
  sourceEnrollmentId: true,
  destinationEnrollmentId: true,
  targetAcademicYearId: true,
  targetSectionId: true,
  sourceReleasedAt: true,
  sourceReleasedById: true,
  sourceReleasedByName: true,
  sourceReleasedByRole: true,
  sourceDecisionNote: true,
  destinationAcceptedAt: true,
  destinationAcceptedById: true,
  destinationAcceptedByName: true,
  destinationAcceptedByRole: true,
  destinationDecisionNote: true,
  guardianConsentRequired: true,
  guardianAcknowledgedAt: true,
  guardianAcknowledgedById: true,
  guardianAcknowledgedByName: true,
  guardianAcknowledgementNote: true,
  finalizedAt: true,
  finalizedById: true,
  finalizedByName: true,
  finalizedByRole: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.StudentTransferSelect;

type TransferRow = Prisma.StudentTransferGetPayload<{ select: typeof TRANSFER_SELECT }>;

function dateOnly(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException('effectiveDate must be a valid calendar date (YYYY-MM-DD).');
  }
  return date;
}

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Missing DOB is treated conservatively: a guardian acknowledgement is required. */
function guardianConsentRequired(birthDate: Date | null, effectiveDate: Date): boolean {
  if (!birthDate) return true;
  if (birthDate.getTime() > effectiveDate.getTime()) {
    throw new BadRequestException('The student birth date is after the transfer effective date.');
  }
  let age = effectiveDate.getUTCFullYear() - birthDate.getUTCFullYear();
  const beforeBirthday =
    effectiveDate.getUTCMonth() < birthDate.getUTCMonth() ||
    (effectiveDate.getUTCMonth() === birthDate.getUTCMonth() &&
      effectiveDate.getUTCDate() < birthDate.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age < 18;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002',
  );
}

/**
 * Same-organization student-transfer lifecycle, deliberately stopping at
 * READY_TO_FINALIZE. This service never moves Student/User/Enrollment rows and
 * never creates a transfer packet or guardian campus membership.
 *
 * Every read/write uses the caller's authenticated tenant. The aggregate and
 * its append-only events are the only cross-campus-readable records; source
 * Student/Enrollment data is read only by the source tenant, and destination
 * Section/AcademicYear data only by the destination tenant.
 */
@Injectable()
export class StudentTransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Only active destination campuses in the current campus's organization. */
  async destinations(campusId: string) {
    const source = await this.prisma.campus.findUnique({
      where: { id: campusId },
      select: { id: true, organizationId: true },
    });
    if (!source) throw new NotFoundException('Campus not found.');

    return this.prisma.campus.findMany({
      where: {
        organizationId: source.organizationId,
        id: { not: source.id },
        status: CampusStatus.ACTIVE,
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async list(campusId: string, query: ListStudentTransfersDto) {
    return withTenant(this.prisma, campusId, (tx) =>
      tx.studentTransfer.findMany({
        where: {
          OR: [{ sourceCampusId: campusId }, { destinationCampusId: campusId }],
          ...(query.status ? { status: query.status } : {}),
        },
        select: TRANSFER_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      }),
    );
  }

  async detail(campusId: string, id: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const transfer = await tx.studentTransfer.findUnique({
        where: { id },
        select: {
          ...TRANSFER_SELECT,
          events: {
            select: {
              id: true,
              sequence: true,
              eventType: true,
              fromStatus: true,
              toStatus: true,
              actorUserId: true,
              actorName: true,
              actorRole: true,
              note: true,
              createdAt: true,
            },
            orderBy: { sequence: 'asc' },
          },
        },
      });
      if (!transfer) throw new NotFoundException('Student transfer not found.');
      return transfer;
    });
  }

  async request(campusId: string, dto: CreateStudentTransferDto, caller: AuthUser) {
    const effectiveDate = dateOnly(dto.effectiveDate);
    let created = false;
    let replay = false;

    try {
      const transfer = await withTenant(this.prisma, campusId, async (tx) => {
        const source = await tx.campus.findUnique({
          where: { id: campusId },
          select: { id: true, organizationId: true, status: true, name: true },
        });
        const destination = await tx.campus.findUnique({
          where: { id: dto.destinationCampusId },
          select: { id: true, organizationId: true, status: true, name: true },
        });
        if (!source || !destination) throw new NotFoundException('Source or destination campus not found.');
        if (source.id === destination.id) {
          throw new BadRequestException('A student cannot be transferred to the same campus.');
        }
        if (
          source.status !== CampusStatus.ACTIVE ||
          destination.status !== CampusStatus.ACTIVE
        ) {
          throw new ConflictException('Both campuses must be active to request a transfer.');
        }
        if (source.organizationId !== destination.organizationId) {
          throw new BadRequestException('Transfers are limited to campuses in the same organization.');
        }

        const student = await tx.student.findUnique({
          where: { id: dto.studentId },
          select: {
            id: true,
            campusId: true,
            status: true,
            lrn: true,
            person: { select: { firstName: true, middleName: true, lastName: true, birthDate: true } },
          },
        });
        if (!student || student.campusId !== campusId) {
          throw new NotFoundException('Student not found on the source campus.');
        }
        if (student.status !== 'ACTIVE') {
          throw new ConflictException('Only active students can start a campus transfer.');
        }

        const sourceEnrollment = await tx.enrollment.findFirst({
          where: {
            id: dto.sourceEnrollmentId,
            studentId: student.id,
            campusId,
            status: EnrollmentStatus.ENROLLED,
          },
          select: {
            id: true,
            section: { select: { name: true, levelType: true, gradeLevel: true } },
            academicYear: { select: { code: true } },
          },
        });
        if (!sourceEnrollment) {
          throw new ConflictException('The selected source enrollment is not currently active for this student.');
        }

        const sameKey = await tx.studentTransfer.findFirst({
          where: {
            sourceCampusId: campusId,
            requestedById: caller.sub,
            idempotencyKey: dto.idempotencyKey,
          },
          select: TRANSFER_SELECT,
        });
        if (sameKey) {
          const samePayload =
            sameKey.studentId === dto.studentId &&
            sameKey.destinationCampusId === dto.destinationCampusId &&
            sameKey.sourceEnrollmentId === dto.sourceEnrollmentId &&
            sameKey.reason === dto.reason.trim() &&
            sameKey.requestNote === (dto.requestNote?.trim() || null) &&
            dateKey(sameKey.effectiveDate) === dto.effectiveDate;
          if (!samePayload) {
            throw new ConflictException('This idempotency key was already used for a different transfer request.');
          }
          replay = true;
          return sameKey;
        }

        const openTransfer = await tx.studentTransfer.findFirst({
          where: { studentId: student.id, status: { in: OPEN_STATUSES } },
          select: { id: true, status: true },
        });
        if (openTransfer) {
          throw new ConflictException('This student already has an open transfer request.');
        }

        const row = await tx.studentTransfer.create({
          data: {
            organizationId: source.organizationId,
            studentId: student.id,
            sourceCampusId: campusId,
            destinationCampusId: destination.id,
            status: StudentTransferStatus.REQUESTED,
            reason: dto.reason.trim(),
            effectiveDate,
            requestedById: caller.sub,
            requestedByName: caller.name ?? caller.email,
            requestedByRole: caller.role as Role,
            idempotencyKey: dto.idempotencyKey,
            requestNote: dto.requestNote?.trim() || null,
            sourceEnrollmentId: sourceEnrollment.id,
            studentNameSnapshot: [
              student.person.firstName,
              student.person.middleName,
              student.person.lastName,
            ].filter(Boolean).join(' '),
            studentLrnSnapshot: student.lrn,
            sourceCampusNameSnapshot: source.name,
            destinationCampusNameSnapshot: destination.name,
            sourceSectionNameSnapshot: sourceEnrollment.section.name,
            sourceAcademicYearCodeSnapshot: sourceEnrollment.academicYear.code,
            sourceLevelSnapshot: sourceEnrollment.section.gradeLevel
              ? `${sourceEnrollment.section.levelType} · ${sourceEnrollment.section.gradeLevel}`
              : sourceEnrollment.section.levelType,
            guardianConsentRequired: guardianConsentRequired(student.person.birthDate, effectiveDate),
          },
          select: TRANSFER_SELECT,
        });
        await this.appendEvent(
          tx,
          row.id,
          StudentTransferEventType.REQUESTED,
          null,
          StudentTransferStatus.REQUESTED,
          caller,
          dto.requestNote?.trim() || dto.reason.trim(),
        );
        created = true;
        return row;
      });

      if (created) {
        await this.writeAudit(campusId, caller, 'student_transfer.requested', transfer.id, {
          destinationCampusId: transfer.destinationCampusId,
          studentId: transfer.studentId,
          status: transfer.status,
          guardianConsentRequired: transfer.guardianConsentRequired,
        });
      }
      return { ...transfer, idempotentReplay: replay };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A transfer request already exists for this student or idempotency key.');
      }
      throw error;
    }
  }

  async sourceRelease(
    campusId: string,
    id: string,
    dto: TransferDecisionNoteDto,
    caller: AuthUser,
  ) {
    const transfer = await withTenant(this.prisma, campusId, async (tx) => {
      const current = await this.lockTransfer(tx, id);
      if (current.sourceCampusId !== campusId) {
        throw new ForbiddenException('Only the source campus can release this student.');
      }
      if (current.status !== StudentTransferStatus.REQUESTED) {
        throw new ConflictException('Only a requested transfer can be released by the source campus.');
      }

      const student = await tx.student.findUnique({
        where: { id: current.studentId },
        select: { id: true, campusId: true, status: true },
      });
      const enrollment = await tx.enrollment.findFirst({
        where: {
          id: current.sourceEnrollmentId,
          studentId: current.studentId,
          campusId,
          status: EnrollmentStatus.ENROLLED,
        },
        select: { id: true },
      });
      if (!student || student.campusId !== campusId || student.status !== 'ACTIVE' || !enrollment) {
        throw new ConflictException('The source student or enrollment changed before release.');
      }

      const updated = await tx.studentTransfer.update({
        where: { id },
        data: {
          status: StudentTransferStatus.SOURCE_RELEASED,
          sourceReleasedAt: new Date(),
          sourceReleasedById: caller.sub,
          sourceReleasedByName: caller.name ?? caller.email,
          sourceReleasedByRole: caller.role as Role,
          sourceDecisionNote: dto.decisionNote.trim(),
        },
        select: TRANSFER_SELECT,
      });
      await this.appendEvent(
        tx,
        id,
        StudentTransferEventType.SOURCE_RELEASED,
        current.status,
        updated.status,
        caller,
        dto.decisionNote.trim(),
      );
      return updated;
    });

    await this.writeAudit(campusId, caller, 'student_transfer.source_released', id, {
      destinationCampusId: transfer.destinationCampusId,
      status: transfer.status,
    });
    return transfer;
  }

  async accept(
    campusId: string,
    id: string,
    dto: AcceptStudentTransferDto,
    caller: AuthUser,
  ) {
    const transfer = await withTenant(this.prisma, campusId, async (tx) => {
      const current = await this.lockTransfer(tx, id);
      if (current.destinationCampusId !== campusId) {
        throw new ForbiddenException('Only the destination campus can accept this transfer.');
      }
      if (current.status !== StudentTransferStatus.SOURCE_RELEASED) {
        throw new ConflictException('The source campus must release the transfer before destination acceptance.');
      }

      const [destinationCampus, sourceCampus, targetYear, targetSection] = await Promise.all([
        tx.campus.findUnique({
          where: { id: campusId },
          select: { id: true, organizationId: true, status: true, name: true },
        }),
        tx.campus.findUnique({
          where: { id: current.sourceCampusId },
          select: { id: true, organizationId: true, status: true, name: true },
        }),
        tx.academicYear.findFirst({
          where: { id: dto.targetAcademicYearId, campusId },
          select: { id: true, code: true },
        }),
        tx.section.findFirst({
          where: { id: dto.targetSectionId, campusId },
          select: {
            id: true,
            academicYearId: true,
            capacity: true,
            name: true,
            levelType: true,
            gradeLevel: true,
          },
        }),
      ]);
      if (!destinationCampus || !sourceCampus) {
        throw new NotFoundException('Transfer campus not found.');
      }
      if (
        destinationCampus.status !== CampusStatus.ACTIVE ||
        sourceCampus.status !== CampusStatus.ACTIVE
      ) {
        throw new ConflictException('Both campuses must remain active to accept this transfer.');
      }
      if (destinationCampus.organizationId !== sourceCampus.organizationId) {
        throw new ConflictException('Transfer campuses no longer belong to the same organization.');
      }
      if (!targetYear || !targetSection || targetSection.academicYearId !== targetYear.id) {
        throw new BadRequestException('Choose a section and academic year belonging to the destination campus.');
      }

      const [duplicateEnrollment, sectionCount] = await Promise.all([
        tx.enrollment.findFirst({
          where: {
            studentId: current.studentId,
            academicYearId: targetYear.id,
          },
          select: { id: true },
        }),
        tx.enrollment.count({
          where: {
            sectionId: targetSection.id,
            status: EnrollmentStatus.ENROLLED,
          },
        }),
      ]);
      if (duplicateEnrollment) {
        throw new ConflictException('This student already has an enrollment for the selected destination academic year.');
      }
      if (sectionCount >= targetSection.capacity) {
        throw new ConflictException('The selected destination section has no remaining capacity.');
      }

      const accepted = await tx.studentTransfer.update({
        where: { id },
        data: {
          status: StudentTransferStatus.DESTINATION_ACCEPTED,
          targetAcademicYearId: targetYear.id,
          targetSectionId: targetSection.id,
          targetSectionNameSnapshot: targetSection.name,
          targetAcademicYearCodeSnapshot: targetYear.code,
          destinationAcceptedAt: new Date(),
          destinationAcceptedById: caller.sub,
          destinationAcceptedByName: caller.name ?? caller.email,
          destinationAcceptedByRole: caller.role as Role,
          destinationDecisionNote: dto.decisionNote.trim(),
        },
        select: TRANSFER_SELECT,
      });
      await this.appendEvent(
        tx,
        id,
        StudentTransferEventType.DESTINATION_ACCEPTED,
        current.status,
        accepted.status,
        caller,
        dto.decisionNote.trim(),
      );

      if (!accepted.guardianConsentRequired) {
        const ready = await tx.studentTransfer.update({
          where: { id },
          data: { status: StudentTransferStatus.READY_TO_FINALIZE },
          select: TRANSFER_SELECT,
        });
        await this.appendEvent(
          tx,
          id,
          StudentTransferEventType.READY_TO_FINALIZE,
          accepted.status,
          ready.status,
          caller,
          'All required office approvals are complete.',
        );
        return ready;
      }
      return accepted;
    });

    await this.writeAudit(campusId, caller, 'student_transfer.destination_accepted', id, {
      sourceCampusId: transfer.sourceCampusId,
      targetAcademicYearId: transfer.targetAcademicYearId,
      targetSectionId: transfer.targetSectionId,
      status: transfer.status,
      guardianConsentRequired: transfer.guardianConsentRequired,
    });
    return transfer;
  }

  async reject(
    campusId: string,
    id: string,
    dto: TransferDecisionNoteDto,
    caller: AuthUser,
  ) {
    const transfer = await withTenant(this.prisma, campusId, async (tx) => {
      const current = await this.lockTransfer(tx, id);
      if (current.destinationCampusId !== campusId) {
        throw new ForbiddenException('Only the destination campus can reject this transfer.');
      }
      if (
        current.status !== StudentTransferStatus.REQUESTED &&
        current.status !== StudentTransferStatus.SOURCE_RELEASED
      ) {
        throw new ConflictException('This transfer can no longer be rejected by the destination campus.');
      }

      const updated = await tx.studentTransfer.update({
        where: { id },
        data: {
          status: StudentTransferStatus.REJECTED,
          destinationDecisionNote: dto.decisionNote.trim(),
        },
        select: TRANSFER_SELECT,
      });
      await this.appendEvent(
        tx,
        id,
        StudentTransferEventType.REJECTED,
        current.status,
        updated.status,
        caller,
        dto.decisionNote.trim(),
      );
      return updated;
    });

    await this.writeAudit(campusId, caller, 'student_transfer.rejected', id, {
      sourceCampusId: transfer.sourceCampusId,
      status: transfer.status,
    });
    return transfer;
  }

  async cancel(
    campusId: string,
    id: string,
    dto: CancelStudentTransferDto,
    caller: AuthUser,
  ) {
    const transfer = await withTenant(this.prisma, campusId, async (tx) => {
      const current = await this.lockTransfer(tx, id);
      const isSource = current.sourceCampusId === campusId;
      const isDestination = current.destinationCampusId === campusId;
      if (!isSource && !isDestination) {
        throw new ForbiddenException('Only a participating campus can cancel this transfer.');
      }
      if (!OPEN_STATUSES.includes(current.status)) {
        throw new ConflictException('Only an open transfer can be cancelled.');
      }

      const updated = await tx.studentTransfer.update({
        where: { id },
        data: {
          status: StudentTransferStatus.CANCELLED,
          ...(isSource
            ? { sourceDecisionNote: dto.reason.trim() }
            : { destinationDecisionNote: dto.reason.trim() }),
        },
        select: TRANSFER_SELECT,
      });
      await this.appendEvent(
        tx,
        id,
        StudentTransferEventType.CANCELLED,
        current.status,
        updated.status,
        caller,
        dto.reason.trim(),
      );
      return updated;
    });

    await this.writeAudit(campusId, caller, 'student_transfer.cancelled', id, {
      sourceCampusId: transfer.sourceCampusId,
      destinationCampusId: transfer.destinationCampusId,
      status: transfer.status,
    });
    return transfer;
  }

  /**
   * List only transfers awaiting consent for children linked to this parent
   * at the student's home campus. The result is a consent inbox, not a general
   * transfer search endpoint.
   */
  async guardianPending(campusId: string, caller: AuthUser) {
    if (caller.campusId !== campusId) return [];

    return withTenant(this.prisma, campusId, async (tx) => {
      const guardians = await tx.guardian.findMany({
        where: { userId: caller.sub, campusId },
        select: { children: { select: { studentId: true } } },
      });
      const studentIds = [...new Set(guardians.flatMap((guardian) =>
        guardian.children.map((child) => child.studentId),
      ))];
      if (!studentIds.length) return [];

      const transfers = await tx.studentTransfer.findMany({
        where: {
          sourceCampusId: campusId,
          studentId: { in: studentIds },
          status: StudentTransferStatus.DESTINATION_ACCEPTED,
          guardianConsentRequired: true,
          guardianAcknowledgedAt: null,
        },
        select: {
          id: true,
          status: true,
          reason: true,
          effectiveDate: true,
          student: {
            select: {
              person: { select: { firstName: true, middleName: true, lastName: true } },
            },
          },
          sourceCampus: { select: { name: true } },
          destinationCampus: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      return transfers.map((transfer) => ({
        id: transfer.id,
        childName: [
          transfer.student.person.firstName,
          transfer.student.person.middleName,
          transfer.student.person.lastName,
        ].filter(Boolean).join(' '),
        sourceCampusName: transfer.sourceCampus.name,
        destinationCampusName: transfer.destinationCampus.name,
        reason: transfer.reason,
        effectiveDate: dateKey(transfer.effectiveDate),
        status: transfer.status,
        guardianConsentRequired: true,
        canAcknowledge: true,
      }));
    });
  }

  /**
   * Return only the proposal details a linked parent needs before acknowledging.
   * The parent remains scoped to the student's source/home campus; no office
   * event ledger, enrollment identifiers, or destination academic records are exposed.
   */
  async guardianView(campusId: string, id: string, caller: AuthUser) {
    return withTenant(this.prisma, campusId, async (tx) => {
      if (caller.campusId !== campusId) {
        throw new NotFoundException('Student transfer not found.');
      }

      const transfer = await tx.studentTransfer.findUnique({
        where: { id },
        select: {
          id: true,
          studentId: true,
          sourceCampusId: true,
          destinationCampusId: true,
          status: true,
          reason: true,
          effectiveDate: true,
          guardianConsentRequired: true,
          guardianAcknowledgedAt: true,
          sourceCampus: { select: { name: true } },
          destinationCampus: { select: { name: true } },
        },
      });
      if (!transfer || transfer.sourceCampusId !== campusId) {
        throw new NotFoundException('Student transfer not found.');
      }

      const guardian = await tx.guardian.findFirst({
        where: {
          userId: caller.sub,
          campusId,
          children: { some: { studentId: transfer.studentId } },
        },
        select: { id: true },
      });
      if (!guardian) {
        // Use the same response as a missing transfer so unrelated parents
        // cannot probe which children have a transfer request.
        throw new NotFoundException('Student transfer not found.');
      }

      const student = await tx.student.findUnique({
        where: { id: transfer.studentId },
        select: {
          person: { select: { firstName: true, middleName: true, lastName: true } },
        },
      });
      if (!student) throw new NotFoundException('Student transfer not found.');

      const childName = [
        student.person.firstName,
        student.person.middleName,
        student.person.lastName,
      ].filter(Boolean).join(' ');

      return {
        id: transfer.id,
        childName,
        sourceCampusName: transfer.sourceCampus.name,
        destinationCampusName: transfer.destinationCampus.name,
        reason: transfer.reason,
        effectiveDate: dateKey(transfer.effectiveDate),
        status: transfer.status,
        guardianConsentRequired: transfer.guardianConsentRequired,
        guardianAcknowledgedAt: transfer.guardianAcknowledgedAt,
        canAcknowledge:
          transfer.guardianConsentRequired &&
          transfer.status === StudentTransferStatus.DESTINATION_ACCEPTED &&
          transfer.guardianAcknowledgedAt === null,
      };
    });
  }

  async guardianAcknowledge(
    campusId: string,
    id: string,
    dto: AcknowledgeStudentTransferDto,
    caller: AuthUser,
  ) {
    const transfer = await withTenant(this.prisma, campusId, async (tx) => {
      const current = await this.lockTransfer(tx, id);
      if (current.sourceCampusId !== campusId || caller.campusId !== campusId) {
        // Do not disclose whether a transfer exists outside the guardian's
        // home-campus context.
        throw new NotFoundException('Student transfer not found.');
      }

      // Verify the guardian-to-child relationship before checking workflow
      // state. Otherwise an unrelated parent could infer transfer status from
      // different Conflict responses (for example REQUESTED vs ACCEPTED).
      const guardian = await tx.guardian.findFirst({
        where: {
          userId: caller.sub,
          campusId,
          children: { some: { studentId: current.studentId } },
        },
        select: { id: true },
      });
      if (!guardian) {
        throw new NotFoundException('Student transfer not found.');
      }

      if (!current.guardianConsentRequired) {
        throw new ConflictException('Guardian acknowledgement is not required for this transfer.');
      }
      if (current.status !== StudentTransferStatus.DESTINATION_ACCEPTED) {
        throw new ConflictException('Guardian acknowledgement is available after destination acceptance and before finalization.');
      }

      const acknowledged = await tx.studentTransfer.update({
        where: { id },
        data: {
          status: StudentTransferStatus.READY_TO_FINALIZE,
          guardianAcknowledgedAt: new Date(),
          guardianAcknowledgedById: caller.sub,
          guardianAcknowledgedByName: caller.name ?? caller.email,
          guardianAcknowledgementNote: dto.acknowledgementNote?.trim() || null,
        },
        select: TRANSFER_SELECT,
      });
      await this.appendEvent(
        tx,
        id,
        StudentTransferEventType.GUARDIAN_ACKNOWLEDGED,
        current.status,
        current.status,
        caller,
        dto.acknowledgementNote?.trim() || 'Guardian acknowledgement recorded.',
      );
      await this.appendEvent(
        tx,
        id,
        StudentTransferEventType.READY_TO_FINALIZE,
        current.status,
        acknowledged.status,
        caller,
        'Required guardian acknowledgement and campus approvals are complete.',
      );
      return acknowledged;
    });

    await this.writeAudit(campusId, caller, 'student_transfer.guardian_acknowledged', id, {
      destinationCampusId: transfer.destinationCampusId,
      status: transfer.status,
    });
    return transfer;
  }

  private async lockTransfer(tx: Tx, id: string): Promise<TransferRow> {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "StudentTransfer" WHERE "id" = ${id} FOR UPDATE
    `;
    if (!locked.length) throw new NotFoundException('Student transfer not found in this campus context.');
    const transfer = await tx.studentTransfer.findUnique({
      where: { id },
      select: TRANSFER_SELECT,
    });
    if (!transfer) throw new NotFoundException('Student transfer not found in this campus context.');
    return transfer;
  }

  private async appendEvent(
    tx: Tx,
    transferId: string,
    eventType: StudentTransferEventType,
    fromStatus: StudentTransferStatus | null,
    toStatus: StudentTransferStatus,
    caller: AuthUser,
    note: string | null,
  ) {
    const latest = await tx.studentTransferEvent.findFirst({
      where: { transferId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    return tx.studentTransferEvent.create({
      data: {
        transferId,
        sequence: (latest?.sequence ?? 0) + 1,
        eventType,
        fromStatus,
        toStatus,
        actorUserId: caller.sub,
        actorName: caller.name ?? caller.email,
        actorRole: caller.role as Role,
        note,
      },
    });
  }

  private writeAudit(
    campusId: string,
    caller: AuthUser,
    action: string,
    entityId: string,
    meta: Record<string, unknown>,
  ) {
    return this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action,
      entity: 'StudentTransfer',
      entityId,
      meta,
    });
  }
}
