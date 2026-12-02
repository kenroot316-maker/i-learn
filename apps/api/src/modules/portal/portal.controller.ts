import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Payment, PaymentStatus, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsNotEmpty, IsNumber, IsString, Max, Min } from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { assertFaithEnabled } from '../faith/faith-gate';
import {
  buildAttendancePayload,
  buildChildDetail,
  buildChildrenPayload,
  buildFaithPayload,
  buildFinancePayload,
  buildGradesPayload,
  buildSchedulePayload,
  buildStudentProfile,
  resolveStudent,
} from './portal-data';
import {
  assertMockGatewayEnabled,
  audit,
  lockOrSeries,
  lockStudentLedger,
  MONEY_EPSILON,
  mockReference,
  nextOrNumber,
  outstandingBalance,
} from './tenant-helpers';
import { allocateConfirmedPayment } from '../finance/finance.allocations';

export class CreatePortalPaymentDto {
  @IsString()
  @IsNotEmpty()
  assessmentId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  @Max(1_000_000)
  amount!: number;

  @IsIn(['GCASH', 'MAYA'])
  method!: 'GCASH' | 'MAYA';
}

/**
 * Identity of a portal caller resolved inside the tenant transaction:
 * STUDENT via Student.userId, PARENT via Guardian.userId (+ linked children).
 */
interface PortalIdentity {
  role: 'STUDENT' | 'PARENT';
  studentId?: string;
  guardianId?: string;
  childIds: string[];
}

const METHOD_LABELS: Record<'GCASH' | 'MAYA', string> = {
  GCASH: 'GCash',
  MAYA: 'Maya',
};

/**
 * M9 Student/Parent self-service portal. Every handler runs inside
 * withTenant() so RLS scopes reads and writes to the caller's campus
 * (x-tenant-id header). Identity resolution per the agent log: Student and
 * Guardian both link to User via userId = JWT sub.
 */
@Controller('portal')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PortalController {
  constructor(private readonly prisma: PrismaService) {}

  /* ------------------------------- /me (STUDENT) ------------------------------ */

  @Get('me')
  @Roles(Role.STUDENT)
  me(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      const student = await this.studentOrThrow(tx, identity);
      return buildStudentProfile(tx, student);
    });
  }

  @Get('me/schedule')
  @Roles(Role.STUDENT)
  schedule(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      const student = await this.studentOrThrow(tx, identity);
      return buildSchedulePayload(tx, student);
    });
  }

  @Get('me/grades')
  @Roles(Role.STUDENT)
  grades(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      return buildGradesPayload(tx, identity.studentId!);
    });
  }

  @Get('me/attendance')
  @Roles(Role.STUDENT)
  attendance(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      return buildAttendancePayload(tx, identity.studentId!);
    });
  }

  @Get('me/finance')
  @Roles(Role.STUDENT)
  finance(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      return buildFinancePayload(tx, identity.studentId!);
    });
  }

  /** M11 gate runs FIRST — 403 when the campus has Faith Formation off. */
  @Get('me/faith')
  @Roles(Role.STUDENT)
  async faith(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    await assertFaithEnabled(this.prisma, campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      return buildFaithPayload(tx, identity.studentId!);
    });
  }

  /* ----------------------- Mock GCash/Maya pay (STUDENT+PARENT) ---------------- */

  /**
   * Mock gateway: creates a PENDING payment against one of the caller's own
   * assessments (a parent may pay a linked child's assessment). The follow-up
   * confirm call flips it to CONFIRMED — the UI labels this clearly as a demo.
   *
   * Refuses to run where no gateway is configured (see assertMockGatewayEnabled)
   * so a real deployment cannot settle balances with a fake payment.
   */
  @Post('me/payments')
  @Roles(Role.STUDENT, Role.PARENT)
  createPayment(@Body() dto: CreatePortalPaymentDto, @Req() req: { user: AuthUser }) {
    assertMockGatewayEnabled();
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      const assessment = await tx.assessment.findFirst({
        where: { id: dto.assessmentId },
        select: { id: true, studentId: true },
      });
      if (!assessment || !identity.childIds.includes(assessment.studentId)) {
        throw new NotFoundException('Assessment not found');
      }

      // Serialise money movement per student BEFORE reading the balance, the
      // same way the finance module does — two payers (a student and their
      // parent) must not both pass the outstanding check.
      await lockStudentLedger(tx, assessment.studentId);
      await lockOrSeries(tx, campusId);

      // A payer has no business creating credit, and the amount is theirs to
      // type — so this one never exceeds what is owed.
      const outstanding = await outstandingBalance(tx, assessment.studentId, assessment.id);
      if (dto.amount > outstanding + MONEY_EPSILON) {
        throw new BadRequestException(
          `Amount exceeds the outstanding balance of ${outstanding.toFixed(2)}.`,
        );
      }

      const payment = await tx.payment.create({
        data: {
          campusId,
          studentId: assessment.studentId,
          assessmentId: assessment.id,
          amount: dto.amount,
          method: dto.method,
          reference: mockReference(),
          orNumber: await nextOrNumber(tx, campusId),
          status: PaymentStatus.PENDING,
          note: `Mock ${METHOD_LABELS[dto.method]} payment — demo gateway`,
        },
      });
      await audit(tx, campusId, req.user, 'payment.initiated', 'Payment', payment.id, {
        amount: dto.amount,
        method: dto.method,
        studentId: assessment.studentId,
        mock: true,
      });
      return toPaymentDto(payment);
    });
  }

  /** Confirms one of the caller's own (or their child's) PENDING mock payments. */
  @Post('me/payments/:id/confirm')
  @Roles(Role.STUDENT, Role.PARENT)
  confirmPayment(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    assertMockGatewayEnabled();
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      const payment = await tx.payment.findFirst({
        where: { id, status: PaymentStatus.PENDING },
      });
      if (!payment || !identity.childIds.includes(payment.studentId)) {
        throw new NotFoundException('Pending payment not found');
      }

      // Same per-student serialisation as the finance module: several pending
      // rows can exist, and confirming two in flight would each read the same
      // outstanding before either commits.
      await lockStudentLedger(tx, payment.studentId);

      // Settling is where the balance actually moves, so re-check it here: a
      // pending row was never counted, and several could have been opened.
      const outstanding = await outstandingBalance(tx, payment.studentId, payment.assessmentId);
      if (payment.amount > outstanding + MONEY_EPSILON) {
        throw new BadRequestException(
          `Confirming this payment would exceed the outstanding balance of ${outstanding.toFixed(2)}.`,
        );
      }

      const confirmed = await tx.payment.update({
        where: { id: payment.id },
        data: { status: PaymentStatus.CONFIRMED },
      });
      // Auto-allocation (v2.1) — same rule as the finance desk's confirm: the
      // moment money settles it is applied FIFO across the student's
      // outstanding fee lines, inside this same transaction. (Finance-owned
      // helper; this call keeps the demo-gateway flow's statement consistent.)
      await allocateConfirmedPayment(tx, campusId, confirmed);
      await audit(tx, campusId, req.user, 'payment.confirmed', 'Payment', payment.id, {
        orNumber: confirmed.orNumber,
        amount: confirmed.amount,
        method: confirmed.method,
        mock: true,
      });
      return toPaymentDto(confirmed);
    });
  }


  /* ----------------------------- /campuses (PARENT) --------------------------- */

  /**
   * Returns only the parent's home campus and campuses with an active
   * GuardianCampusAccess membership. Each membership lookup is executed
   * inside that campus's tenant transaction.
   */
  @Get('campuses')
  @Roles(Role.PARENT)
  async parentCampuses(@Req() req: { user: AuthUser }) {
    const campuses = await this.prisma.campus.findMany({
      where: req.user.campusId
        ? { OR: [{ status: 'ACTIVE' }, { id: req.user.campusId }] }
        : { status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        levelTypes: true,
        faithFormationEnabled: true,
        featureFlags: true,
      },
      orderBy: { name: 'asc' },
    });
    const visible = await Promise.all(
      campuses.map(async (campus) => {
        if (campus.id === req.user.campusId) return campus;
        const membership = await withTenant(this.prisma, campus.id, (tx) =>
          tx.guardianCampusAccess.findFirst({
            where: {
              userId: req.user.sub,
              campusId: campus.id,
              revokedAt: null,
              guardian: { is: { userId: req.user.sub } },
            },
            select: { id: true },
          }),
        );
        return membership ? campus : null;
      }),
    );
    return visible.filter((campus) => campus !== null);
  }

  /* ----------------------------- /children (PARENT) --------------------------- */

  @Get('children')
  @Roles(Role.PARENT)
  children(@Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      return buildChildrenPayload(tx, identity.guardianId!, campusId);
    });
  }

  @Get('children/:id')
  @Roles(Role.PARENT)
  child(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const identity = await this.resolveIdentity(tx, req.user);
      // GuardianStudent has no RLS policy — verify the link explicitly.
      const link = await tx.guardianStudent.findFirst({
        where: { guardianId: identity.guardianId!, studentId: id },
        select: { studentId: true },
      });
      if (!link) throw new NotFoundException('Child not found');
      const detail = await buildChildDetail(tx, id);
      if (!detail) throw new NotFoundException('Child not found');
      return detail;
    });
  }

  /* --------------------------------- helpers --------------------------------- */

  /** Resolves Student/Guardian identity from userId = JWT sub (per agent log). */
  private async resolveIdentity(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    caller: AuthUser,
  ): Promise<PortalIdentity> {
    if (caller.role === Role.STUDENT) {
      const student = await resolveStudent(tx, caller.sub);
      if (!student) {
        throw new NotFoundException('No student record is linked to this account');
      }
      return { role: Role.STUDENT, studentId: student.id, childIds: [student.id] };
    }
    if (caller.role === Role.PARENT) {
      const guardian = await tx.guardian.findFirst({
        where: { userId: caller.sub },
        select: { id: true },
      });
      if (!guardian) {
        throw new NotFoundException('No guardian record is linked to this account');
      }
      const links = await tx.guardianStudent.findMany({
        where: { guardianId: guardian.id },
        select: { studentId: true },
      });
      return { role: Role.PARENT, guardianId: guardian.id, childIds: links.map((l) => l.studentId) };
    }
    throw new ForbiddenException('Portal access requires a student or parent account');
  }

  /** The student record behind a STUDENT caller (identity already resolved). */
  private async studentOrThrow(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    identity: PortalIdentity,
  ) {
    if (!identity.studentId) {
      throw new NotFoundException('No student record is linked to this account');
    }
    const student = await tx.student.findFirst({
      where: { id: identity.studentId },
      select: {
        id: true,
        lrn: true,
        campusId: true,
        person: { select: { firstName: true, lastName: true } },
      },
    });
    if (!student) throw new NotFoundException('Student record not found');
    return student;
  }
}

function toPaymentDto(p: Payment) {
  return {
    id: p.id,
    orNumber: p.orNumber,
    amount: p.amount,
    method: p.method,
    status: p.status,
    reference: p.reference,
    note: p.note,
    paidAt: p.paidAt.toISOString(),
  };
}
