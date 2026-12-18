import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  DiscountAppliesTo,
  DiscountKind,
  EnrollmentStatus,
  FeeCategory,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../../common/prisma.service';
import type { Response } from 'express';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  dayOf,
  isoDay,
  manilaDayOf,
  manilaDayWindow,
  manilaMonthWindow,
} from '../academic/academic.util';
import {
  audit,
  lockOrSeries,
  lockStudentLedger,
  MONEY_EPSILON,
  nextOrNumber,
  outstandingBalance,
  parseDay,
} from '../portal/tenant-helpers';
import {
  assertBulkCap,
  assertBulkScopeFields,
  assertDiscountValue,
  assertVoidable,
  pickBulkTargets,
  round2,
  settledTotal,
} from './finance.rules';
import {
  allocateConfirmedPayment,
  assertStatementAccess,
  buildStudentStatement,
} from './finance.allocations';
import {
  applyDiscounts,
  computeInstallmentStatuses,
  confirmedPaidTotal,
  fullPaymentInstallment,
  generatePlanInstallments,
} from './finance.installments';

const FINANCE_ROLES = [Role.ACCOUNTING, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN] as const;
const CATEGORIES = Object.values(FeeCategory);
const METHODS = Object.values(PaymentMethod);
const STATUSES = Object.values(PaymentStatus);

export class ListPaymentsDto {
  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;

  @IsOptional()
  @IsIn(METHODS as unknown as string[])
  method?: PaymentMethod;

  @IsOptional()
  @IsIn(STATUSES as unknown as string[])
  status?: PaymentStatus;
}

export class CreateFeeItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000_000)
  amount!: number;

  @IsOptional()
  @IsIn(CATEGORIES as unknown as string[])
  category?: FeeCategory;

  /** Null = applies to every grade level on campus. */
  @IsOptional()
  @IsString()
  gradeLevel?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateFeeItemDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;

  @IsOptional()
  @IsIn(CATEGORIES as unknown as string[])
  category?: FeeCategory;

  @IsOptional()
  @IsString()
  gradeLevel?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreateAssessmentDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  feeItemIds!: string[];

  /** Optional — the installment scheme the family picked. Absent = full payment. */
  @IsOptional()
  @IsString()
  paymentPlanId?: string;

  /** Track B §3 (G3) — discount definitions to snapshot onto the assessment. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  discountIds?: string[];
}

/* --------------- Track B §3 — payment plans (G2 slice) --------------- */

export class CreatePaymentPlanDto {
  /** Stable machine key — ANNUAL / SEMESTRAL / QUARTERLY / MONTHLY by convention. */
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9_-]{2,40}$/, {
    message: 'Code must be 2–40 letters, digits, dashes or underscores.',
  })
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  installmentCount!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  gapMonths!: number;

  /** Capped at 28 so no month can overflow the due day (February). */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  dueDay!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdatePaymentPlanDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  installmentCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  gapMonths?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  dueDay?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

/* --------------- Track B §3 — discounts (G3 slice) --------------- */

const DISCOUNT_KINDS = Object.values(DiscountKind);
const DISCOUNT_SCOPES = Object.values(DiscountAppliesTo);

export class CreateDiscountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsIn(DISCOUNT_KINDS as unknown as string[])
  kind!: DiscountKind;

  /** PERCENT: 0–100 (guarded again in the handler). FIXED: pesos. */
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000_000)
  value!: number;

  @IsIn(DISCOUNT_SCOPES as unknown as string[])
  appliesTo!: DiscountAppliesTo;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateDiscountDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000_000)
  value?: number;

  @IsOptional()
  @IsIn(DISCOUNT_SCOPES as unknown as string[])
  appliesTo?: DiscountAppliesTo;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

/** POST /finance/assessments/:id/regenerate-plan — re-cut the schedule under a (new) plan. */
export class RegeneratePlanDto {
  @IsString()
  @IsNotEmpty()
  paymentPlanId!: string;
}

/** 'YYYY-NNNN' — the campus OR series shape minted by nextOrNumber(). */
const OR_PATTERN = /^\d{4}-\d{4,6}$/;

export class CreatePaymentDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsOptional()
  @IsString()
  assessmentId?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  @Max(10_000_000)
  amount!: number;

  @IsIn(METHODS as unknown as string[])
  method!: PaymentMethod;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  /**
   * Record an advance/credit payment that exceeds the outstanding balance.
   * Off by default: an amount above what is owed is far more often a typo than
   * an intent, and it drives the balance negative.
   */
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true' ? true : value === false || value === 'false' ? false : value,
  )
  @IsBoolean()
  allowOverpayment?: boolean;

  /**
   * Reissue (H5): the VOIDED payment this receipt replaces. The original keeps
   * its OR number for audit; the replacement mints a fresh one.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  reissueOfId?: string;
}

export class VoidPaymentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class RefundPaymentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  note!: string;
}

/** Daily collection report — a Manila day, optionally narrowed to an OR range. */
export class CollectionsReportQueryDto {
  @IsOptional()
  @IsString()
  day?: string;

  /** Inclusive: the first OR number of the range (e.g. 2026-0007). */
  @IsOptional()
  @Matches(OR_PATTERN, { message: 'orFrom must look like 2026-0001' })
  orFrom?: string;

  /** Inclusive: the last OR number of the range. */
  @IsOptional()
  @Matches(OR_PATTERN, { message: 'orTo must look like 2026-0500' })
  orTo?: string;
}

/** H6 — one fee charge swept across a section or a whole grade level. */
export class BulkAssessmentDto {
  @IsIn(['SECTION', 'GRADE_LEVEL'])
  scope!: 'SECTION' | 'GRADE_LEVEL';

  /** Required when scope = SECTION (validated again in assertBulkScopeFields). */
  @IsOptional()
  @IsString()
  sectionId?: string;

  /** Required when scope = GRADE_LEVEL — e.g. "G7". */
  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsString()
  @IsNotEmpty()
  academicYearId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  feeItemIds!: string[];

  /** Track B §3 — one plan applied to every assessment the sweep creates. */
  @IsOptional()
  @IsString()
  paymentPlanId?: string;

  /** Track B §3 (G3) — one discount set applied to every assessment. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  discountIds?: string[];
}

export class BulkPreviewQueryDto {
  @IsIn(['SECTION', 'GRADE_LEVEL'])
  scope!: 'SECTION' | 'GRADE_LEVEL';

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsString()
  @IsNotEmpty()
  academicYearId!: string;
}

export class ListFinanceSectionsDto {
  /** Sections belong to an academic year — the bulk picker filters by it. */
  @IsOptional()
  @IsString()
  academicYearId?: string;
}

export class ListFeeItemsDto {
  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  active?: boolean;
}

/**
 * M9 Finance & Billing slice — fee structure, assessments, payment recording
 * with the per-campus OR series, confirmation/refund. Every tenant statement
 * runs inside withTenant() (RLS) and every mutation writes one audit entry.
 */
@Controller('finance')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * In-app notification (PO wave 2.1): the student's family learns a payment
   * settled without refreshing the portal. Best-effort — notifications never
   * fail (or delay) a receipt that already committed.
   */
  private async emitPaymentSettled(
    campusId: string,
    payment: { studentId: string; orNumber: string; amount: number; method: PaymentMethod },
  ): Promise<void> {
    try {
      const recipients = await this.notifications.familyUserIds(campusId, payment.studentId);
      await this.notifications.emit(campusId, recipients, {
        type: 'PAYMENT_RECORDED',
        title: `Payment received — OR ${payment.orNumber}`,
        body: `₱${payment.amount.toFixed(2)} via ${payment.method} is now on your account.`,
        link: '/student/fees',
      });
    } catch {
      // Notifications are best-effort.
    }
  }

  /* --------------------------------- overview -------------------------------- */

  @Get('overview')
  @Roles(...FINANCE_ROLES)
  overview(@Query('day') day?: string) {
    const campusId = requireTenantCampusId();
    // Day/month buckets follow the Manila calendar (see manilaDayOf) — never
    // the server clock, which on a UTC host lags Manila by 8 hours until 08:00.
    const ref = day ? dayOf(day) : manilaDayOf(new Date());
    const { start: dayStart, end: dayEnd } = manilaDayWindow(ref);
    const { start: monthStart, end: monthEnd } = manilaMonthWindow(ref);
    return withTenant(this.prisma, campusId, async (tx) => {
      const [dayRows, monthRows, assessments, pending] = await Promise.all([
        tx.payment.findMany({
          where: { status: PaymentStatus.CONFIRMED, paidAt: { gte: dayStart, lt: dayEnd } },
          select: { amount: true },
        }),
        tx.payment.findMany({
          where: {
            status: PaymentStatus.CONFIRMED,
            paidAt: { gte: monthStart, lt: monthEnd },
          },
          select: { amount: true, method: true },
        }),
        tx.assessment.findMany({ select: { total: true } }),
        tx.payment.count({ where: { status: PaymentStatus.PENDING } }),
      ]);
      const confirmedAll = await tx.payment.aggregate({
        where: { status: PaymentStatus.CONFIRMED },
        _sum: { amount: true },
      });
      const sum = (rows: Array<{ amount: number }>) =>
        Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
      const byMethod: Record<string, number> = {};
      for (const row of monthRows) {
        byMethod[row.method] = Math.round(((byMethod[row.method] ?? 0) + row.amount) * 100) / 100;
      }
      return {
        day: {
          date: isoDay(ref),
          collected: sum(dayRows),
          count: dayRows.length,
        },
        month: {
          label: `${ref.getUTCFullYear()}-${String(ref.getUTCMonth() + 1).padStart(2, '0')}`,
          collected: sum(monthRows),
          byMethod,
        },
        receivables:
          Math.round(
            (assessments.reduce((s, a) => s + a.total, 0) -
              (confirmedAll._sum.amount ?? 0)) *
              100,
          ) / 100,
        pendingConfirmations: pending,
      };
    });
  }

  /* -------------------------------- fee items -------------------------------- */

  @Get('fee-items')
  @Roles(...FINANCE_ROLES)
  listFeeItems(@Query() query: ListFeeItemsDto) {
    const campusId = requireTenantCampusId();
    const where: Prisma.FeeItemWhereInput = {};
    if (query.gradeLevel) where.gradeLevel = query.gradeLevel;
    if (typeof query.active === 'boolean') where.active = query.active;
    return withTenant(this.prisma, campusId, (tx) =>
      tx.feeItem.findMany({
        where,
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      }),
    );
  }

  @Post('fee-items')
  @Roles(...FINANCE_ROLES)
  createFeeItem(@Body() dto: CreateFeeItemDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const item = await tx.feeItem.create({
        data: {
          campusId,
          name: dto.name,
          amount: dto.amount,
          category: dto.category ?? FeeCategory.MISC,
          gradeLevel: dto.gradeLevel ?? null,
          active: dto.active ?? true,
        },
      });
      await audit(tx, campusId, req.user, 'feeItem.created', 'FeeItem', item.id, {
        name: item.name,
        amount: item.amount,
      });
      return item;
    });
  }

  @Patch('fee-items/:id')
  @Roles(...FINANCE_ROLES)
  updateFeeItem(
    @Param('id') id: string,
    @Body() dto: UpdateFeeItemDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.feeItem.findFirst({ where: { id } });
      if (!existing) throw new NotFoundException('Fee item not found');
      const item = await tx.feeItem.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.gradeLevel !== undefined ? { gradeLevel: dto.gradeLevel } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      await audit(tx, campusId, req.user, 'feeItem.updated', 'FeeItem', id, {
        name: item.name,
      });
      return item;
    });
  }

  /* ------------------------------- assessments ------------------------------- */

  @Get('assessments')
  @Roles(...FINANCE_ROLES)
  async listAssessments(
    @Query('studentId') studentId?: string,
    @Query('ayId') ayId?: string,
  ) {
    const campusId = requireTenantCampusId();
    const where: Prisma.AssessmentWhereInput = {};
    if (studentId) where.studentId = studentId;
    if (ayId) where.academicYearId = ayId;
    return withTenant(this.prisma, campusId, async (tx) => {
      const rows = await tx.assessment.findMany({
        where,
        include: {
          items: { orderBy: { name: 'asc' } },
          student: {
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
          payments: { select: { id: true, amount: true, status: true, orNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      // Assessment carries only academicYearId (no relation in the schema) — join
      // the codes in code, exactly as the aging report does, so the finance UI
      // can say "AY 2026-2027" instead of a raw uuid (found on the 10-c walk).
      const ayIds = [...new Set(rows.map((a) => a.academicYearId))];
      const ayCode = new Map(
        ayIds.length
          ? (
              await tx.academicYear.findMany({
                where: { id: { in: ayIds } },
                select: { id: true, code: true },
              })
            ).map((y) => [y.id, y.code])
          : [],
      );
      return rows.map((row) => ({
        ...row,
        academicYearCode: ayCode.get(row.academicYearId) ?? null,
      }));
    });
  }

  /** Builds an assessment for the active AY from the given fee items. */
  @Post('assessments')
  @Roles(...FINANCE_ROLES)
  createAssessment(@Body() dto: CreateAssessmentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findFirst({ where: { id: dto.studentId } });
      if (!student) throw new NotFoundException('Student not found');

      const year = await tx.academicYear.findFirst({ orderBy: { startsAt: 'desc' } });
      if (!year) throw new ConflictException('No academic year is configured for this campus');

      const existing = await tx.assessment.findFirst({
        where: { studentId: dto.studentId, academicYearId: year.id },
      });
      if (existing) {
        throw new ConflictException(
          `An assessment already exists for this student in ${year.code}.`,
        );
      }

      const items = await tx.feeItem.findMany({
        where: { id: { in: dto.feeItemIds } },
        orderBy: { name: 'asc' },
      });
      if (items.length !== dto.feeItemIds.length) {
        throw new NotFoundException('One or more fee items were not found');
      }

      const assessment = await this.createAssessmentWithItems(
        tx,
        campusId,
        dto.studentId,
        year.id,
        items,
        {
          paymentPlanId: dto.paymentPlanId,
          discountIds: dto.discountIds,
        },
      );
      await audit(tx, campusId, req.user, 'assessment.created', 'Assessment', assessment.id, {
        studentId: dto.studentId,
        total: assessment.total,
        items: items.length,
        discounts: (assessment.discounts ?? []).length,
      });
      return assessment;
    });
  }

  /* ------------------------- bulk assessments (H6) -------------------------- */

  /**
   * Dry preview for the bulk sweep — the "12 students will be charged · 3
   * already have one" line under the scope pickers. Same resolution the real
   * run uses, minus the writes, so the numbers the UI previews are the numbers
   * the run produces.
   */
  @Get('assessments/bulk-preview')
  @Roles(...FINANCE_ROLES)
  bulkPreview(@Query() query: BulkPreviewQueryDto) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const { enrolledIds, existingIds } = await this.resolveBulkScope(tx, query);
      const { targets, skipped } = pickBulkTargets(enrolledIds, existingIds);
      return { targets: targets.length, skipped };
    });
  }

  /**
   * One fee charge for every active enrollment in a section (or a whole grade
   * level) for the given academic year. Students who already carry an
   * assessment for that year are skipped — never duplicated. The whole sweep
   * (resolutions, creates, audit) is ONE withTenant transaction: either every
   * student gets charged or none does. An optional paymentPlanId applies one
   * plan to every assessment the sweep creates (Track B §3); without one, the
   * full-payment schedule is frozen. Optional discountIds apply one discount
   * set to every assessment the same way (Track B §3, G3).
   */
  @Post('assessments/bulk')
  @Roles(...FINANCE_ROLES)
  bulkCreateAssessments(@Body() dto: BulkAssessmentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    assertBulkScopeFields(dto.scope, dto.sectionId, dto.gradeLevel);
    return withTenant(this.prisma, campusId, async (tx) => {
      const { enrolledIds, existingIds } = await this.resolveBulkScope(tx, dto);
      const { targets, skipped } = pickBulkTargets(enrolledIds, existingIds);
      assertBulkCap(targets.length);
      if (targets.length) {
        const items = await tx.feeItem.findMany({
          where: { id: { in: dto.feeItemIds } },
          orderBy: { name: 'asc' },
        });
        if (items.length !== dto.feeItemIds.length) {
          throw new NotFoundException('One or more fee items were not found');
        }
        for (const studentId of targets) {
          await this.createAssessmentWithItems(tx, campusId, studentId, dto.academicYearId, items, {
            paymentPlanId: dto.paymentPlanId,
            discountIds: dto.discountIds,
          });
        }
      }
      const total = targets.length + skipped;
      await audit(tx, campusId, req.user, 'finance.assessment_bulk', 'Assessment', undefined, {
        scope: dto.scope,
        ...(dto.scope === 'SECTION' ? { sectionId: dto.sectionId } : { gradeLevel: dto.gradeLevel }),
        academicYearId: dto.academicYearId,
        feeItems: dto.feeItemIds.length,
        discounts: dto.discountIds?.length ?? 0,
        created: targets.length,
        skipped,
        total,
      });
      return { created: targets.length, skipped };
    });
  }

  /* --------------------- payment plans (Track B §3, G2) --------------------- */

  /**
   * The campus's installment scheme menu — what the assessment composer's
   * plan picker lists and what regenerate-plan re-cuts a schedule from.
   * Same guard pattern as fee-items: any finance role reads, any finance role
   * writes, RLS scopes the campus.
   */
  @Get('payment-plans')
  @Roles(...FINANCE_ROLES)
  listPaymentPlans(@Query() query: ListFeeItemsDto) {
    const campusId = requireTenantCampusId();
    const where: Prisma.PaymentPlanWhereInput = {};
    if (typeof query.active === 'boolean') where.active = query.active;
    return withTenant(this.prisma, campusId, (tx) =>
      tx.paymentPlan.findMany({
        where,
        orderBy: [{ installmentCount: 'asc' }, { code: 'asc' }],
      }),
    );
  }

  @Post('payment-plans')
  @Roles(...FINANCE_ROLES)
  async createPaymentPlan(@Body() dto: CreatePaymentPlanDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const plan = await tx.paymentPlan
        .create({
          data: {
            campusId,
            code: dto.code.toUpperCase(),
            name: dto.name,
            installmentCount: dto.installmentCount,
            gapMonths: dto.gapMonths,
            dueDay: dto.dueDay,
            description: dto.description ?? null,
            active: dto.active ?? true,
          },
        })
        .catch(this.mapUniqueViolation('A payment plan with this code already exists.'));
      await audit(tx, campusId, req.user, 'paymentPlan.created', 'PaymentPlan', plan.id, {
        code: plan.code,
        installmentCount: plan.installmentCount,
        gapMonths: plan.gapMonths,
        dueDay: plan.dueDay,
      });
      return plan;
    });
  }

  @Patch('payment-plans/:id')
  @Roles(...FINANCE_ROLES)
  async updatePaymentPlan(
    @Param('id') id: string,
    @Body() dto: UpdatePaymentPlanDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.paymentPlan.findFirst({ where: { id } });
      if (!existing) throw new NotFoundException('Payment plan not found');
      const plan = await tx.paymentPlan.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.installmentCount !== undefined ? { installmentCount: dto.installmentCount } : {}),
          ...(dto.gapMonths !== undefined ? { gapMonths: dto.gapMonths } : {}),
          ...(dto.dueDay !== undefined ? { dueDay: dto.dueDay } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      // Editing a plan NEVER rewrites existing schedules — assessments carry
      // their own installment snapshot; only new assessments (or an explicit
      // regenerate-plan) pick the change up.
      await audit(tx, campusId, req.user, 'paymentPlan.updated', 'PaymentPlan', id, {
        code: plan.code,
        changed: Object.keys(dto),
      });
      return plan;
    });
  }

  /* ---------------------- discounts (Track B §3, G3) ---------------------- */

  /**
   * The campus discount menu (Track B §3, G3) — sibling/academic/employee
   * concessions and DepEd subsidies (an ESC grant or SHS voucher enters as a
   * FIXED peso amount). Assessments snapshot name + amount at issue time, so
   * these definitions feed NEW assessments only. Same guard pattern as
   * fee-items and payment-plans: any finance role reads/writes, RLS scopes
   * the campus.
   */
  @Get('discounts')
  @Roles(...FINANCE_ROLES)
  listDiscounts(@Query() query: ListFeeItemsDto) {
    const campusId = requireTenantCampusId();
    const where: Prisma.DiscountWhereInput = {};
    if (typeof query.active === 'boolean') where.active = query.active;
    return withTenant(this.prisma, campusId, (tx) =>
      tx.discount.findMany({ where, orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    );
  }

  @Post('discounts')
  @Roles(...FINANCE_ROLES)
  async createDiscount(@Body() dto: CreateDiscountDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    assertDiscountValue(dto.kind, dto.value);
    return withTenant(this.prisma, campusId, async (tx) => {
      const discount = await tx.discount
        .create({
          data: {
            campusId,
            name: dto.name,
            kind: dto.kind,
            value: dto.value,
            appliesTo: dto.appliesTo,
            active: dto.active ?? true,
          },
        })
        .catch(this.mapUniqueViolation('A discount with this name already exists.'));
      await audit(tx, campusId, req.user, 'discount.created', 'Discount', discount.id, {
        name: discount.name,
        kind: discount.kind,
        value: discount.value,
        appliesTo: discount.appliesTo,
      });
      return discount;
    });
  }

  @Patch('discounts/:id')
  @Roles(...FINANCE_ROLES)
  async updateDiscount(
    @Param('id') id: string,
    @Body() dto: UpdateDiscountDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await tx.discount.findFirst({ where: { id } });
      if (!existing) throw new NotFoundException('Discount not found');
      if (dto.value !== undefined) assertDiscountValue(existing.kind, dto.value);
      const discount = await tx.discount.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.value !== undefined ? { value: dto.value } : {}),
          ...(dto.appliesTo !== undefined ? { appliesTo: dto.appliesTo } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      // Same snapshot rule as plans: issued assessments keep their frozen
      // AssessmentDiscount rows; only future applications see the change.
      await audit(tx, campusId, req.user, 'discount.updated', 'Discount', id, {
        name: discount.name,
        changed: Object.keys(dto),
      });
      return discount;
    });
  }

  /* ---------------- assessment detail + schedule (Track B §3) ---------------- */

  /**
   * One assessment with everything the finance desk's view needs: the fee
   * lines, the plan the family picked, the discount snapshots taken at issue
   * time, the payment receipts and the installment schedule with its
   * waterfall-derived status (computed, never stored — see
   * finance.installments.ts). Tolerates an assessment with NO installments
   * (pre-wave rows): the schedule is [] and the balance still comes from the
   * CONFIRMED payment totals.
   */
  @Get('assessments/:id')
  @Roles(...FINANCE_ROLES)
  async assessmentDetail(@Param('id') id: string) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const assessment = await tx.assessment.findFirst({
        where: { id },
        include: {
          items: { orderBy: { name: 'asc' } },
          installments: { orderBy: { seq: 'asc' } },
          paymentPlan: true,
          discounts: { orderBy: { createdAt: 'asc' } },
          payments: {
            select: { id: true, orNumber: true, amount: true, method: true, status: true, paidAt: true },
            orderBy: { paidAt: 'asc' },
          },
          student: {
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
        },
      });
      if (!assessment) throw new NotFoundException('Assessment not found');

      const ay = await tx.academicYear.findFirst({
        where: { id: assessment.academicYearId },
        select: { code: true },
      });
      const paid = settledTotal(assessment.payments);
      const today = manilaDayOf(new Date());
      return {
        ...assessment,
        academicYearCode: ay?.code ?? null,
        // Waterfall status per installment: money fills the schedule in seq
        // order; OVERDUE = past due and not fully covered by it.
        installments: computeInstallmentStatuses(
          assessment.installments,
          confirmedPaidTotal(assessment.payments),
          today,
        ),
        totals: {
          assessed: assessment.total,
          paid,
          balance: Math.max(0, round2(assessment.total - paid)),
        },
      };
    });
  }

  /**
   * Re-cut an assessment's installment schedule under a (new) plan — the
   * family changed their minds at the desk, or a plan was never chosen.
   *
   * Safety contract (Track B §3): the PAID history is never touched. The
   * waterfall status is derived per read from the CONFIRMED payment totals,
   * so re-cutting rows cannot lose or reduce a peso already settled — the new
   * schedule simply recomputes against the same money. The assessment total
   * is unchanged (only the SCHEDULE splits it differently).
   */
  @Post('assessments/:id/regenerate-plan')
  @Roles(...FINANCE_ROLES)
  async regeneratePlan(
    @Param('id') id: string,
    @Body() dto: RegeneratePlanDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const assessment = await tx.assessment.findFirst({ where: { id } });
      if (!assessment) throw new NotFoundException('Assessment not found');
      const plan = await this.requirePlan(tx, dto.paymentPlanId);

      // Installment 1 of the re-cut schedule keeps the original assessment
      // date as its anchor (regenerating must not push a due date around).
      const firstDue = manilaDayOf(assessment.createdAt);
      const schedule = generatePlanInstallments(plan, assessment.total, firstDue);

      await tx.assessmentInstallment.deleteMany({ where: { assessmentId: id } });
      await tx.assessmentInstallment.createMany({
        data: schedule.map((row) => ({
          campusId,
          assessmentId: id,
          seq: row.seq,
          label: row.label,
          amount: row.amount,
          dueDate: row.dueDate,
        })),
      });
      const updated = await tx.assessment.update({
        where: { id },
        data: { paymentPlanId: plan.id },
      });

      const paid = settledTotal(
        await tx.payment.findMany({ where: { assessmentId: id }, select: { amount: true, status: true } }),
      );
      const today = manilaDayOf(new Date());
      await audit(tx, campusId, req.user, 'finance.assessment_plan_regenerated', 'Assessment', id, {
        paymentPlanId: plan.id,
        planCode: plan.code,
        installments: schedule.length,
        paidUnchanged: paid,
      });
      return {
        assessment: updated,
        plan: { id: plan.id, code: plan.code, name: plan.name },
        installments: computeInstallmentStatuses(schedule, paid, today),
        totals: {
          assessed: assessment.total,
          paid,
          balance: Math.max(0, round2(assessment.total - paid)),
        },
      };
    });
  }

  /* ------------------------- finance-scoped lookups ------------------------- */

  /**
   * Academic years for the bulk picker. The registrar's /academic/years is not
   * readable by ACCOUNTING, so the finance module carries this thin projection
   * (id/code/isActive only — setup stays a registrar concern).
   */
  @Get('academic-years')
  @Roles(...FINANCE_ROLES)
  listAcademicYears() {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const years = await tx.academicYear.findMany({
        orderBy: { startsAt: 'desc' },
        select: { id: true, code: true, startsAt: true, endsAt: true },
      });
      const now = new Date();
      const activeId =
        (years.find((y) => now >= y.startsAt && now <= y.endsAt) ?? years[0] ?? null)?.id ?? null;
      return {
        activeYearId: activeId,
        years: years.map((y) => ({ id: y.id, code: y.code, isActive: y.id === activeId })),
      };
    });
  }

  /**
   * Sections (with their active-enrollment counts) for the bulk scope picker —
   * same ACCOUNTING-readable projection rationale as academic-years above.
   */
  @Get('sections')
  @Roles(...FINANCE_ROLES)
  listFinanceSections(@Query() query: ListFinanceSectionsDto) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const sections = await tx.section.findMany({
        where: query.academicYearId ? { academicYearId: query.academicYearId } : undefined,
        select: { id: true, name: true, gradeLevel: true, levelType: true },
        orderBy: [{ levelType: 'asc' }, { gradeLevel: 'asc' }, { name: 'asc' }],
      });
      const enrolled = await tx.enrollment.groupBy({
        by: ['sectionId'],
        where: { status: EnrollmentStatus.ENROLLED },
        _count: { _all: true },
      });
      const countBySection = new Map(enrolled.map((row) => [row.sectionId, row._count._all]));
      return sections.map((s) => ({ ...s, enrolled: countBySection.get(s.id) ?? 0 }));
    });
  }

  /* --------------------------------- payments -------------------------------- */

  @Get('payments')
  @Roles(...FINANCE_ROLES)
  listPayments(@Query() query: ListPaymentsDto) {
    const campusId = requireTenantCampusId();
    const where: Prisma.PaymentWhereInput = {};
    if (query.method) where.method = query.method;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.paidAt = {};
      if (query.from) where.paidAt.gte = parseDay(query.from);
      if (query.to) where.paidAt.lt = parseDay(query.to, true);
    }
    return withTenant(this.prisma, campusId, (tx) =>
      tx.payment.findMany({
        where,
        include: {
          student: {
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
          // Items ride along so the receipt modal can print the line items
          // without a second round-trip per receipt.
          assessment: {
            select: { id: true, academicYearId: true, items: { select: { name: true, amount: true } } },
          },
          receivedBy: { select: { name: true } },
          // Auto-allocation breakdown (v2.1) — how this receipt was applied
          // across fee lines. Kept for VOIDED/REFUNDED rows too (audit trail);
          // effective balances simply ignore them by payment status.
          allocations: {
            orderBy: { createdAt: 'asc' },
            select: {
              assessmentItemId: true,
              amount: true,
              assessmentItem: { select: { name: true } },
            },
          },
        },
        orderBy: { paidAt: 'desc' },
        take: 500,
      }),
    ).then((rows) =>
      rows.map((row) => ({
        ...row,
        allocations: row.allocations.map((a) => ({
          assessmentItemId: a.assessmentItemId,
          itemName: a.assessmentItem.name,
          amount: a.amount,
        })),
      })),
    );
  }

  @Post('payments')
  @Roles(...FINANCE_ROLES)
  async recordPayment(@Body() dto: CreatePaymentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findFirst({ where: { id: dto.studentId } });
      if (!student) throw new NotFoundException('Student not found');

      // Serialise money movement per student BEFORE reading the balance: two
      // concurrent payments must not both pass the outstanding check (both
      // would read the same settled total before either commits).
      await lockStudentLedger(tx, dto.studentId);

      // Serialise OR minting per campus: nextOrNumber is a read-then-mint and
      // Payment.orNumber is @unique — without the lock a concurrent payment
      // mints the same number and the loser dies with a raw P2002 500.
      await lockOrSeries(tx, campusId);

      if (dto.assessmentId) {
        const assessment = await tx.assessment.findFirst({
          where: { id: dto.assessmentId, studentId: dto.studentId },
        });
        if (!assessment) throw new NotFoundException('Assessment not found for this student');
      }

      // Reissue (H5): the new receipt must point at a payment that is actually
      // VOIDED — re-cutting a live or already-replaced OR would double-charge
      // the same money. The original keeps its OR number; the replacement mints
      // the next one below.
      let reissueOf: { id: string; orNumber: string } | null = null;
      if (dto.reissueOfId) {
        const original = await tx.payment.findFirst({
          where: { id: dto.reissueOfId, status: PaymentStatus.VOIDED },
          select: { id: true, orNumber: true, studentId: true },
        });
        if (!original) {
          throw new NotFoundException(
            'The original payment to reissue was not found or is not voided.',
          );
        }
        if (original.studentId !== dto.studentId) {
          throw new BadRequestException('A replacement receipt must belong to the same learner.');
        }

        // A voided receipt may only have one direct replacement. Otherwise,
        // two active receipts can be cut from one cancelled OR. Replacements
        // form a chain: if this replacement is later voided, reissue that
        // latest receipt instead of issuing another child from this original.
        const existingReplacement = await tx.payment.findFirst({
          where: { reissueOfId: original.id },
          select: { id: true, orNumber: true },
        });
        if (existingReplacement) {
          throw new ConflictException(
            `This receipt was already replaced by ${existingReplacement.orNumber}. Void that replacement before reissuing it.`,
          );
        }
        reissueOf = { id: original.id, orNumber: original.orNumber };
      }

      // This records money as settled immediately, so the balance has to hold:
      // paying more than is owed drives it negative, which is nearly always a
      // mistyped amount. An intentional advance opts in explicitly.
      const outstanding = await outstandingBalance(tx, dto.studentId, dto.assessmentId ?? null);
      if (dto.amount > outstanding + MONEY_EPSILON && !dto.allowOverpayment) {
        throw new BadRequestException(
          `Amount exceeds the outstanding balance of ${outstanding.toFixed(2)}. ` +
            'Re-send with allowOverpayment to record it as an advance.',
        );
      }

      const payment = await tx.payment.create({
        data: {
          campusId,
          studentId: dto.studentId,
          assessmentId: dto.assessmentId ?? null,
          amount: dto.amount,
          method: dto.method,
          reference: dto.reference ?? null,
          orNumber: await nextOrNumber(tx, campusId),
          status: PaymentStatus.CONFIRMED,
          receivedById: req.user.sub,
          note: dto.note ?? null,
          reissueOfId: reissueOf?.id ?? null,
        },
      });
      // Auto-allocation (v2.1): the receipt is CONFIRMED the moment it is cut,
      // so its money is applied FIFO across the student's outstanding fee
      // lines in this same transaction — the statement can never show a
      // confirmed payment floating unapplied. Overpay remainder stays
      // unallocated and surfaces as credit/advance.
      const allocation = await allocateConfirmedPayment(tx, campusId, payment);
      await audit(tx, campusId, req.user, 'payment.recorded', 'Payment', payment.id, {
        orNumber: payment.orNumber,
        amount: payment.amount,
        method: payment.method,
        studentId: dto.studentId,
        allocated: round2(allocation.allocations.reduce((s, a) => s + a.amount, 0)),
        credit: allocation.unallocated,
      });
      if (reissueOf) {
        await audit(tx, campusId, req.user, 'finance.payment_reissued', 'Payment', payment.id, {
          originalPaymentId: reissueOf.id,
          originalOrNumber: reissueOf.orNumber,
          newOrNumber: payment.orNumber,
          amount: payment.amount,
          studentId: dto.studentId,
        });
      }
      // Additive fields (v2.1) — the raw payment shape the web already reads,
      // plus where the money went. The receipt modal renders the breakdown.
      return {
        ...payment,
        allocations: allocation.allocations,
        unallocated: allocation.unallocated,
      };
    });
    await this.emitPaymentSettled(campusId, result);
    return result;
  }

  @Post('payments/:id/confirm')
  @Roles(...FINANCE_ROLES)
  async confirmPayment(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { id, status: PaymentStatus.PENDING },
      });
      if (!payment) throw new NotFoundException('Pending payment not found');

      // Same serialisation as recordPayment — confirming is the second place
      // money settles, and two confirms in flight would both read the same
      // outstanding before either commits.
      await lockStudentLedger(tx, payment.studentId);

      // A concurrent confirmation may have completed while this request
      // waited for the student ledger lock. Only the still-PENDING receipt
      // may settle and create allocations.
      const current = await tx.payment.findFirst({
        where: { id, status: PaymentStatus.PENDING },
      });
      if (!current) throw new ConflictException('This payment has already been processed.');

      // Confirming is the moment money settles — the second place an overpayment
      // could enter, since a pending row was never counted against the balance.
      const outstanding = await outstandingBalance(tx, current.studentId, current.assessmentId);
      if (current.amount > outstanding + MONEY_EPSILON) {
        throw new BadRequestException(
          `Confirming this payment would exceed the outstanding balance of ${outstanding.toFixed(2)}.`,
        );
      }

      const confirmed = await tx.payment.update({
        where: { id },
        data: { status: PaymentStatus.CONFIRMED, receivedById: req.user.sub },
      });
      // Confirming is the second moment money settles (portal-initiated
      // PENDING rows) — allocate here too, same transaction, same rules.
      const allocation = await allocateConfirmedPayment(tx, campusId, confirmed);
      await audit(tx, campusId, req.user, 'payment.confirmed', 'Payment', id, {
        orNumber: confirmed.orNumber,
        amount: confirmed.amount,
        allocated: round2(allocation.allocations.reduce((s, a) => s + a.amount, 0)),
        credit: allocation.unallocated,
      });
      return {
        ...confirmed,
        allocations: allocation.allocations,
        unallocated: allocation.unallocated,
      };
    });
    await this.emitPaymentSettled(campusId, result);
    return result;
  }

  @Post('payments/:id/refund')
  @Roles(...FINANCE_ROLES)
  refundPayment(
    @Param('id') id: string,
    @Body() dto: RefundPaymentDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { id, status: PaymentStatus.CONFIRMED },
      });
      if (!payment) throw new NotFoundException('Confirmed payment not found');

      // Refund removes settled money from the ledger. Serialize it with
      // payment recording, confirmation and voiding for the same student,
      // then re-read after the lock so a concurrent reversal cannot refund
      // the same receipt twice.
      await lockStudentLedger(tx, payment.studentId);
      const current = await tx.payment.findFirst({
        where: { id, status: PaymentStatus.CONFIRMED },
      });
      if (!current) throw new NotFoundException('Confirmed payment not found');

      const refunded = await tx.payment.update({
        where: { id },
        data: { status: PaymentStatus.REFUNDED, note: dto.note },
      });
      await audit(tx, campusId, req.user, 'payment.refunded', 'Payment', id, {
        orNumber: refunded.orNumber,
        amount: refunded.amount,
        note: dto.note,
      });
      return refunded;
    });
  }

  /**
   * Void a receipt (H5) — the "mis-keyed OR" cancel. Only CONFIRMED payments
   * are voidable (409 otherwise, 404 when the row does not exist in this
   * campus). The row is kept with status VOIDED and its orNumber intact —
   * cancelled but visible for audit, and the OR series never reuses numbers.
   * The voided amount stops counting as settled money immediately (every
   * balance computation only sums CONFIRMED), so the family owes it again
   * until a replacement receipt is issued. Its PaymentAllocation rows are
   * deliberately LEFT in place (audit trail) — effective coverage joins each
   * row to its payment and counts only CONFIRMED, so the statement recomputes
   * with no row surgery; a reissued payment then allocates fresh.
   */
  @Post('payments/:id/void')
  @Roles(...FINANCE_ROLES)
  voidPayment(
    @Param('id') id: string,
    @Body() dto: VoidPaymentDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const payment = await tx.payment.findFirst({ where: { id } });
      if (!payment) throw new NotFoundException('Payment not found');
      assertVoidable(payment.status);

      // Voiding reverses settled money for this student — same check-then-act
      // exposure as confirming: a concurrent payment could read a balance that
      // still includes this receipt before the void commits. Take the ledger
      // lock so the two serialise.
      await lockStudentLedger(tx, payment.studentId);

      // A refund/void may have won the same ledger lock after our initial
      // read. Re-read under the lock and validate the current state before
      // changing it; otherwise this stale update could overwrite REFUNDED.
      const current = await tx.payment.findFirst({ where: { id } });
      if (!current) throw new NotFoundException('Payment not found');
      assertVoidable(current.status);

      const voided = await tx.payment.update({
        where: { id },
        data: {
          status: PaymentStatus.VOIDED,
          voidedById: req.user.sub,
          voidedByName: req.user.name ?? req.user.sub,
          voidedAt: new Date(),
          voidReason: dto.reason,
        },
      });
      await audit(tx, campusId, req.user, 'finance.payment_voided', 'Payment', id, {
        amount: current.amount,
        orNumber: current.orNumber,
        reason: dto.reason,
        studentId: current.studentId,
      });
      return voided;
    });
  }

  /* -------------------------------- statement -------------------------------- */

  /**
   * Per-fee statement (v2.1) — every assessment item with how much CONFIRMED
   * money has been auto-allocated to it and what is still outstanding, plus
   * account totals and each payment's allocation breakdown.
   *
   * Readable by the finance desk (any campus student) AND by the family
   * itself: STUDENT may only read their own record, PARENT only linked
   * children (enforced in assertStatementAccess, inside the tenant tx). One
   * read model for desk and portal, so a balance can never disagree with
   * itself across screens.
   */
  @Get('students/:studentId/statement')
  @Roles(...FINANCE_ROLES, Role.STUDENT, Role.PARENT)
  studentStatement(
    @Param('studentId') studentId: string,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      // 404 for a record that does not exist in this campus (RLS scopes the
      // lookup), then an explicit who-may-read check before any data is built.
      const exists = await tx.student.findFirst({
        where: { id: studentId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Student not found');
      await assertStatementAccess(tx, studentId, req.user);
      return buildStudentStatement(tx, studentId);
    });
  }

  /* --------------------------------- reports --------------------------------- */

  @Get('reports/collections')
  @Roles(...FINANCE_ROLES)
  collectionsReport(@Query() query: CollectionsReportQueryDto) {
    const campusId = requireTenantCampusId();
    // Manila calendar day for the report heading and the paidAt window.
    const ref = query.day ? dayOf(query.day) : manilaDayOf(new Date());
    const { start: dayStart, end: dayEnd } = manilaDayWindow(ref);
    // OR range (H5) narrows the day's rows further — both bounds inclusive, so
    // "2026-0007 … 2026-0012" shows both endpoint receipts. OR numbers sort
    // lexicographically within a year because the numeric part is zero-padded.
    const where: Prisma.PaymentWhereInput = {
      status: PaymentStatus.CONFIRMED,
      paidAt: { gte: dayStart, lt: dayEnd },
    };
    if (query.orFrom || query.orTo) {
      where.orNumber = {
        ...(query.orFrom ? { gte: query.orFrom } : {}),
        ...(query.orTo ? { lte: query.orTo } : {}),
      };
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      const rows = await tx.payment.findMany({
        where,
        include: {
          student: { select: { person: { select: { firstName: true, lastName: true } } } },
          receivedBy: { select: { name: true } },
        },
        orderBy: { paidAt: 'asc' },
      });
      const methodTotals: Record<string, number> = {};
      for (const row of rows) {
        methodTotals[row.method] =
          Math.round(((methodTotals[row.method] ?? 0) + row.amount) * 100) / 100;
      }
      return {
        date: isoDay(ref),
        rows: rows.map((r) => ({
          id: r.id,
          orNumber: r.orNumber,
          paidAt: r.paidAt.toISOString(),
          studentName: `${r.student.person.firstName} ${r.student.person.lastName}`,
          method: r.method,
          reference: r.reference,
          amount: r.amount,
          receivedByName: r.receivedBy?.name ?? null,
          note: r.note,
        })),
        totals: {
          amount: Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100,
          count: rows.length,
          byMethod: methodTotals,
        },
      };
    });
  }

  /**
   * Receivables aging — the "who owes how much, for how long" report.
   *
   * Collections (above) answers "what came in today"; aging answers what has
   * NOT come in. One row per assessment with an outstanding balance, bucketed
   * by how long the assessment has stood unpaid (days since it was issued) —
   * the standard 0–30 / 31–60 / 61–90 / 90+ buckets the accounting office
   * follows up on. Both this route and aging.csv render one shared builder so
   * the CSV can never disagree with the JSON the on-screen report shows.
   */
  @Get('reports/aging')
  @Roles(...FINANCE_ROLES)
  async agingReport() {
    return this.agingPayload(requireTenantCampusId());
  }

  /** The same aging report as a CSV download (apiText()/downloadText() shape). */
  @Get('reports/aging.csv')
  @Roles(...FINANCE_ROLES)
  async agingCsv(@Res({ passthrough: true }) res: Response) {
    const report = await this.agingPayload(requireTenantCampusId());
    const escape = (value: unknown): string => {
      const text = value === null || value === undefined ? '' : String(value);
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = [
      [
        'Student',
        'LRN',
        'Academic Year',
        'Issued On',
        'Days Outstanding',
        'Bucket',
        'Assessed',
        'Paid',
        'Balance',
      ].join(','),
    ];
    for (const row of report.rows) {
      lines.push(
        [
          row.studentName,
          row.lrn,
          row.academicYearCode,
          row.issuedOn,
          row.daysOutstanding,
          row.bucket,
          row.assessed.toFixed(2),
          row.paid.toFixed(2),
          row.balance.toFixed(2),
        ]
          .map(escape)
          .join(','),
      );
    }
    lines.push('');
    lines.push(
      `Totals: ${report.totals.rows} unpaid assessments, ${report.totals.receivables.toFixed(2)} receivable`,
    );
    for (const bucket of report.totals.byBucket) {
      lines.push(`${bucket.bucket}: ${bucket.amount.toFixed(2)} (${bucket.rows})`);
    }

    const filename = `Aging-${report.asOf}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return lines.join('\n');
  }

  /** Shared builder for reports/aging and reports/aging.csv. */
  private async agingPayload(campusId: string) {
    return withTenant(this.prisma, campusId, async (tx) => {
      const assessments = await tx.assessment.findMany({
        include: {
          student: { select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } } },
          payments: { select: { amount: true, status: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      // Assessment carries only academicYearId (no relation in the schema) —
      // join the codes in code, exactly as the portal finance payload does.
      const ayIds = [...new Set(assessments.map((a) => a.academicYearId))];
      const ayCode = new Map(
        ayIds.length
          ? (
              await tx.academicYear.findMany({ where: { id: { in: ayIds } }, select: { id: true, code: true } })
            ).map((y) => [y.id, y.code])
          : [],
      );

      const now = new Date();
      const buckets = ['0-30', '31-60', '61-90', '90+'] as const;
      const bucketOf = (days: number): (typeof buckets)[number] =>
        days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';

      const rows: Array<{
        studentId: string;
        studentName: string;
        lrn: string | null;
        academicYearCode: string;
        issuedOn: string;
        daysOutstanding: number;
        bucket: string;
        assessed: number;
        paid: number;
        balance: number;
      }> = [];
      const totalsByBucket = new Map<string, { amount: number; rows: number }>(
        buckets.map((b) => [b, { amount: 0, rows: 0 }]),
      );
      let receivables = 0;

      for (const assessment of assessments) {
        // settledTotal() sums CONFIRMED only — PENDING is not money yet, and
        // REFUNDED / VOIDED receipts are excluded exactly like outstandingBalance()
        // excludes them, so a voided OR re-ages the balance it used to cover.
        const paid = settledTotal(assessment.payments);
        const balance = Math.round((assessment.total - paid) * 100) / 100;
        // Only what is actually owed ages — settled and overpaid assessments
        // are not follow-up work, and a refund case shows as <= 0 here too.
        if (balance <= MONEY_EPSILON) continue;

        const daysOutstanding = Math.max(
          0,
          Math.floor((now.getTime() - assessment.createdAt.getTime()) / 86_400_000),
        );
        const bucket = bucketOf(daysOutstanding);
        rows.push({
          studentId: assessment.studentId,
          studentName: `${assessment.student.person.firstName} ${assessment.student.person.lastName}`,
          lrn: assessment.student.lrn,
          academicYearCode: ayCode.get(assessment.academicYearId) ?? '—',
          issuedOn: isoDay(manilaDayOf(assessment.createdAt)),
          daysOutstanding,
          bucket,
          assessed: assessment.total,
          paid: Math.round(paid * 100) / 100,
          balance,
        });
        const bucketTotal = totalsByBucket.get(bucket)!;
        bucketTotal.amount = Math.round((bucketTotal.amount + balance) * 100) / 100;
        bucketTotal.rows += 1;
        receivables = Math.round((receivables + balance) * 100) / 100;
      }

      return {
        asOf: isoDay(manilaDayOf(now)),
        rows,
        totals: {
          rows: rows.length,
          receivables,
          byBucket: buckets.map((bucket) => ({
            bucket,
            ...(totalsByBucket.get(bucket)!),
          })),
        },
      };
    });
  }

  /* --------------------------------- helpers --------------------------------- */

  /**
   * Creates the Assessment + snapshot AssessmentItems for one student — the
   * single code path behind both the per-student endpoint and the bulk sweep,
   * so amounts are snapshotted identically whatever way the charge arrives.
   * Assumes the caller checked the (studentId, academicYearId) pair is free.
   *
   * Track B §3: when a paymentPlanId (and/or discountIds) rides along, the
   * discounts are applied FIRST (percent on tuition, then fixed, overflow
   * across items, never a negative line) and their snapshot rows persisted;
   * the schedule is generated from the plan — or the single "Full payment"
   * installment when no plan was chosen. Installment amounts always sum
   * exactly to the (post-discount) assessment total.
   */
  private async createAssessmentWithItems(
    tx: Prisma.TransactionClient,
    campusId: string,
    studentId: string,
    academicYearId: string,
    items: Array<{ id: string; name: string; amount: number; category?: FeeCategory | string }>,
    options: { paymentPlanId?: string | null; discountIds?: string[] | null } = {},
  ) {
    const plan = options.paymentPlanId
      ? await this.requirePlan(tx, options.paymentPlanId)
      : null;
    const discountDefs = options.discountIds?.length
      ? await this.requireDiscounts(tx, options.discountIds)
      : [];

    const applied = applyDiscounts(
      items.map((i) => ({
        id: i.id,
        name: i.name,
        amount: i.amount,
        category: i.category ?? FeeCategory.OTHER,
      })),
      discountDefs.map((d) => ({
        id: d.id,
        name: d.name,
        kind: d.kind,
        value: d.value,
        appliesTo: d.appliesTo,
      })),
    );

    // Installment 1 falls due at the assessment date — the Manila calendar
    // day the assessment is issued (never the UTC host clock).
    const firstDue = manilaDayOf(new Date());
    const schedule = plan
      ? generatePlanInstallments(plan, applied.total, firstDue)
      : fullPaymentInstallment(applied.total, firstDue);

    return tx.assessment.create({
      data: {
        campusId,
        studentId,
        academicYearId,
        total: applied.total,
        ...(plan ? { paymentPlanId: plan.id } : {}),
        items: {
          create: applied.items.map((i) => ({ feeItemId: i.id, name: i.name, amount: i.amount })),
        },
        installments: {
          create: schedule.map((row) => ({
            campusId,
            seq: row.seq,
            label: row.label,
            amount: row.amount,
            dueDate: row.dueDate,
          })),
        },
        discounts: {
          create: applied.discounts.map((row) => ({
            campusId,
            discountId: row.discountId,
            name: row.name,
            amount: row.amount,
          })),
        },
      },
      include: { items: true, installments: { orderBy: { seq: 'asc' } }, discounts: true, paymentPlan: true },
    });
  }

  /** RLS-scoped plan lookup for assessment generation — 404 unknown, 400 inactive. */
  private async requirePlan(tx: Prisma.TransactionClient, paymentPlanId: string) {
    const plan = await tx.paymentPlan.findFirst({ where: { id: paymentPlanId } });
    if (!plan) throw new NotFoundException('Payment plan not found');
    if (!plan.active) {
      throw new BadRequestException(`Payment plan ${plan.code} is deactivated.`);
    }
    return plan;
  }

  /** RLS-scoped discount lookup — 404 unknown, 400 inactive, duplicates collapse. */
  private async requireDiscounts(tx: Prisma.TransactionClient, discountIds: string[]) {
    const ids = [...new Set(discountIds.filter((id) => id && id.trim() !== ''))];
    if (!ids.length) return [];
    const rows = await tx.discount.findMany({ where: { id: { in: ids } } });
    if (rows.length !== ids.length) {
      throw new NotFoundException('One or more discounts were not found');
    }
    const inactive = rows.find((row) => !row.active);
    if (inactive) {
      throw new BadRequestException(`Discount "${inactive.name}" is deactivated.`);
    }
    // Preserve the caller's order — percent-before-fixed is decided by the
    // applier, but the sequence WITHIN a kind follows the payload.
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => byId.get(id)!);
  }

  /** P2002 → 409 with a human message; everything else rethrows untouched. */
  private mapUniqueViolation(message: string) {
    return (error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(message);
      }
      throw error;
    };
  }

  /**
   * Resolves a bulk scope to its candidate studentIds: active (ENROLLED)
   * enrollments for the academic year — the whole named section, or every
   * section whose gradeLevel matches (campus comes free through RLS) — paired
   * with the studentIds that already have an assessment for that year.
   */
  private async resolveBulkScope(
    tx: Prisma.TransactionClient,
    scope: {
      scope: 'SECTION' | 'GRADE_LEVEL';
      sectionId?: string;
      gradeLevel?: string;
      academicYearId: string;
    },
  ): Promise<{ enrolledIds: string[]; existingIds: string[] }> {
    assertBulkScopeFields(scope.scope, scope.sectionId, scope.gradeLevel);
    const enrollmentWhere: Prisma.EnrollmentWhereInput =
      scope.scope === 'SECTION'
        ? { academicYearId: scope.academicYearId, sectionId: scope.sectionId!, status: EnrollmentStatus.ENROLLED }
        : {
            academicYearId: scope.academicYearId,
            status: EnrollmentStatus.ENROLLED,
            section: { gradeLevel: scope.gradeLevel! },
          };
    const [enrollments, existing] = await Promise.all([
      tx.enrollment.findMany({ where: enrollmentWhere, select: { studentId: true } }),
      tx.assessment.findMany({
        where: { academicYearId: scope.academicYearId },
        select: { studentId: true },
      }),
    ]);
    return {
      enrolledIds: enrollments.map((e) => e.studentId),
      existingIds: existing.map((a) => a.studentId),
    };
  }
}
