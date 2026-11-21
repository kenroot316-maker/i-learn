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
import { escapeCsvCell } from './finance.csv';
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
  assertReissueScope,
  assertVoidable,
  filterOwnedRefunds,
  pickBulkTargets,
  round2,
  summarizeCollectionsCash,
  summarizeCollectionsByMethod,
} from './finance.rules';
import {
  allocateConfirmedPayment,
  assertStatementAccess,
  buildStudentStatement,
  computeCampusReceivablesFromItems,
  applyLegacyPaymentsToStatementItems,
  effectiveCoverageByItem,
  outstandingByAssessment,
  ownedAllocationAmounts,
  remainingPaymentCredit,
} from './finance.allocations';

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

export class StatementPaymentHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  cursorPaidAt?: string;

  @IsOptional()
  @IsString()
  cursorId?: string;
}

export /**
 * Payment-history dates are Manila calendar days. Use a half-open interval
 * [start, next-day-start) so midnight boundaries are exact and consistent
 * between the paginated JSON endpoint and the complete CSV export.
 */
function applyPaymentHistoryDateRange(
  where: Prisma.PaymentWhereInput,
  from?: string,
  to?: string,
): void {
  const parseManilaDay = (value: string): { start: Date; end: Date } => {
    const parsed = parseDay(value);
    if (parsed.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException('Dates must be valid calendar days in YYYY-MM-DD format.');
    }
    return manilaDayWindow(parsed);
  };
  if (from && to && from > to) {
    throw new BadRequestException('The start date must be on or before the end date.');
  }
  const start = from ? parseManilaDay(from).start : undefined;
  const end = to ? parseManilaDay(to).end : undefined;
  where.paidAt = {
    ...(start ? { gte: start } : {}),
    ...(end ? { lt: end } : {}),
  };
}

class PaymentHistoryQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsIn(METHODS as unknown as string[])
  method?: PaymentMethod;

  @IsOptional()
  @IsIn(STATUSES as unknown as string[])
  status?: PaymentStatus;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, {
    message: 'cursorPaidAt must be an ISO UTC timestamp with milliseconds.',
  })
  cursorPaidAt?: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @Matches(/^\\S+$/, { message: 'cursorId must not contain whitespace.' })
  @MaxLength(128)
  cursorId?: string;
}

/**
 * One canonical filter builder for both the paginated register and its full CSV
 * export. Keep tenant scope, date semantics, method/status and text search in
 * one place so the two representations cannot silently drift apart.
 */
function buildPaymentHistoryWhere(
  campusId: string,
  query: Pick<PaymentHistoryQueryDto, 'from' | 'to' | 'method' | 'status' | 'search'>,
): Prisma.PaymentWhereInput {
  const where: Prisma.PaymentWhereInput = { campusId, student: { campusId } };
  if (query.method) where.method = query.method;
  if (query.status) where.status = query.status;
  applyPaymentHistoryDateRange(where, query.from, query.to);
  const search = query.search?.trim();
  if (search) {
    where.OR = [
      { orNumber: { contains: search, mode: 'insensitive' } },
      { reference: { contains: search, mode: 'insensitive' } },
      { student: { person: { firstName: { contains: search, mode: 'insensitive' } } } },
      { student: { person: { lastName: { contains: search, mode: 'insensitive' } } } },
    ];
  }
  return where;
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
  @MaxLength(120)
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
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class RefundPaymentDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  note!: string;
}

/** Daily collection report — a Manila day, optionally narrowed to an OR range. */
export class CollectionsReportQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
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

  /**
   * Serialize assessment creation for one campus/student/academic-year tuple.
   * The unique constraint remains the final invariant; this lock lets callers
   * re-check and return a controlled conflict/skip instead of racing into P2002.
   */
  private async lockAssessmentScope(
    tx: Prisma.TransactionClient,
    campusId: string,
    studentId: string,
    academicYearId: string,
  ): Promise<void> {
    const lockKey = `finance-assessment:${campusId}:${studentId}:${academicYearId}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
  }

  /* --------------------------------- overview -------------------------------- */

  @Get('overview')
  @Roles(...FINANCE_ROLES)
  overview(@Query('day') day?: string) {
    const campusId = requireTenantCampusId();
    // Day/month buckets follow the Manila calendar (see manilaDayOf) — never
    // the server clock, which on a UTC host lags Manila by 8 hours until 08:00.
    if (day) assertFinanceCalendarDay(day);\n    const ref = day ? dayOf(day) : manilaDayOf(new Date());
    const { start: dayStart, end: dayEnd } = manilaDayWindow(ref);
    const { start: monthStart, end: monthEnd } = manilaMonthWindow(ref);
    return withTenant(this.prisma, campusId, async (tx) => {
      const [dayRows, monthRows, dayRefunds, monthRefunds, assessments, pending] = await Promise.all([
        tx.payment.findMany({
          where: { campusId, student: { campusId }, status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] }, paidAt: { gte: dayStart, lt: dayEnd } },
          select: { amount: true },
        }),
        tx.payment.findMany({
          where: {
            campusId,
            student: { campusId },
            status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] },
            paidAt: { gte: monthStart, lt: monthEnd },
          },
          select: { amount: true, method: true },
        }),
        tx.paymentRefund.findMany({
          where: { campusId, student: { campusId }, payment: { campusId, student: { campusId } }, refundedAt: { gte: dayStart, lt: dayEnd } },
          select: { amount: true, studentId: true, payment: { select: { studentId: true } } },
        }),
        tx.paymentRefund.findMany({
          where: { campusId, student: { campusId }, payment: { campusId, student: { campusId } }, refundedAt: { gte: monthStart, lt: monthEnd } },
          select: { amount: true, studentId: true, payment: { select: { studentId: true, method: true } } },
        }),
        tx.assessment.findMany({
          where: { campusId, student: { campusId } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, studentId: true, items: { where: { assessment: { campusId } }, orderBy: { id: 'asc' }, select: { id: true, name: true, amount: true } } },
        }),
        tx.payment.count({ where: { campusId, student: { campusId }, status: PaymentStatus.PENDING } }),
      ]);

      const assessmentIds = assessments.map((assessment) => assessment.id);
      const [allocationRows, legacyPayments] = assessmentIds.length
        ? await Promise.all([
            tx.paymentAllocation.findMany({
              where: {
                campusId,
                assessmentItem: { assessment: { campusId, id: { in: assessmentIds }, student: { campusId } } },
                payment: { campusId, student: { campusId }, status: PaymentStatus.CONFIRMED },
              },
              select: {
                amount: true,
                assessmentItem: {
                  select: { id: true, assessmentId: true, assessment: { select: { studentId: true } } },
                },
                payment: { select: { studentId: true, status: true } },
              },
            }),
            tx.payment.findMany({
              where: {
                campusId,
                student: { campusId },
                status: PaymentStatus.CONFIRMED,
                OR: [
                  { assessmentId: { in: assessmentIds } },
                  { assessmentId: null },
                ],
              },
              select: {
                id: true,
                assessmentId: true,
                studentId: true,
                amount: true,
                paidAt: true,
                allocations: {
                  where: { campusId, assessmentItem: { assessment: { campusId, student: { campusId } } } },
                  select: {
                    amount: true,
                    assessmentItem: { select: { assessment: { select: { studentId: true } } } },
                  },
                },
              },
            }),
          ])
        : [[], []];

      const receivables = computeCampusReceivablesFromItems(
        assessments,
        allocationRows
          .filter((allocation) =>
            allocation.assessmentItem.assessment.studentId === allocation.payment.studentId,
          )
          .map((allocation) => ({
            assessmentItemId: allocation.assessmentItem.id,
            amount: allocation.amount,
            paymentStatus: allocation.payment.status,
          })),
        legacyPayments.map((payment) => ({
          id: payment.id,
          studentId: payment.studentId,
          assessmentId: payment.assessmentId,
          amount: remainingPaymentCredit(
                payment.amount,
                ownedAllocationAmounts(payment.allocations, payment.studentId),
              ),
          paidAt: payment.paidAt,
        })),
      );
      const sum = (rows: Array<{ amount: number }>) =>
        round2(rows.reduce((s, r) => s + r.amount, 0));
      const ownedDayRefunds = filterOwnedRefunds(dayRefunds);
      const ownedMonthRefunds = filterOwnedRefunds(monthRefunds);
      const methodTotals = summarizeCollectionsByMethod(
        monthRows,
        ownedMonthRefunds.map((refund) => ({ amount: refund.amount, method: refund.payment.method })),
      );
      const dayGross = sum(dayRows);
      const dayRefunded = sum(ownedDayRefunds);
      const monthGross = sum(monthRows);
      const monthRefunded = sum(ownedMonthRefunds);
      return {
        day: {
          date: isoDay(ref),
          collected: dayGross,
          refunded: dayRefunded,
          netCollected: round2(dayGross - dayRefunded),
          count: dayRows.length,
          refundCount: ownedDayRefunds.length,
        },
        month: {
          label: `${ref.getUTCFullYear()}-${String(ref.getUTCMonth() + 1).padStart(2, '0')}`,
          collected: monthGross,
          refunded: monthRefunded,
          netCollected: round2(monthGross - monthRefunded),
          byMethod: methodTotals.grossByMethod,
          refundedByMethod: methodTotals.refundedByMethod,
          netByMethod: methodTotals.netByMethod,
        },
        receivables,
        pendingConfirmations: pending,
      };
    });
  }

  /* -------------------------------- fee items -------------------------------- */

  @Get('fee-items')
  @Roles(...FINANCE_ROLES)
  listFeeItems(@Query() query: ListFeeItemsDto) {
    const campusId = requireTenantCampusId();
    const where: Prisma.FeeItemWhereInput = { campusId };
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
      const existing = await tx.feeItem.findFirst({ where: { id, campusId } });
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
    const where: Prisma.AssessmentWhereInput = { campusId, student: { campusId } };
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
          payments: {
            where: { campusId, student: { campusId } },
            select: { id: true, studentId: true, amount: true, status: true, orNumber: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      // Payment.assessmentId is a separate relation from Payment.studentId.
      // Keep only receipts whose learner matches the parent assessment learner.
      const ownedRows = rows.map((row) => ({
        ...row,
        payments: row.payments.filter((payment) => payment.studentId === row.studentId),
      }));
      // Assessment carries only academicYearId (no relation in the schema) — join
      // the codes in code, exactly as the aging report does, so the finance UI
      // can say "AY 2026-2027" instead of a raw uuid (found on the 10-c walk).
      const ayIds = [...new Set(ownedRows.map((a) => a.academicYearId))];
      const ayCode = new Map(
        ayIds.length
          ? (
              await tx.academicYear.findMany({
                where: { id: { in: ayIds }, campusId },
                select: { id: true, code: true },
              })
            ).map((y) => [y.id, y.code])
          : [],
      );
      return ownedRows.map((row) => ({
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
      const student = await tx.student.findFirst({ where: { id: dto.studentId, campusId } });
      if (!student) throw new NotFoundException('Student not found');

      const year = await tx.academicYear.findFirst({ where: { campusId }, orderBy: { startsAt: 'desc' } });
      if (!year) throw new ConflictException('No academic year is configured for this campus');

      await this.lockAssessmentScope(tx, campusId, dto.studentId, year.id);
      const existing = await tx.assessment.findFirst({
        where: { studentId: dto.studentId, academicYearId: year.id, campusId },
      });
      if (existing) {
        throw new ConflictException(
          `An assessment already exists for this student in ${year.code}.`,
        );
      }

      const items = await tx.feeItem.findMany({
        where: { id: { in: dto.feeItemIds }, campusId, active: true },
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
      );
      await audit(tx, campusId, req.user, 'assessment.created', 'Assessment', assessment.id, {
        studentId: dto.studentId,
        total: assessment.total,
        items: items.length,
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
      const { enrolledIds, existingIds } = await this.resolveBulkScope(tx, campusId, query);
      const { targets, skipped } = pickBulkTargets(enrolledIds, existingIds);
      return { targets: targets.length, skipped };
    });
  }

  /**
   * One fee charge for every active enrollment in a section (or a whole grade
   * level) for the given academic year. Students who already carry an
   * assessment for that year are skipped — never duplicated. The whole sweep
   * (resolutions, creates, audit) is ONE withTenant transaction: either every
   * student gets charged or none does.
   */
  @Post('assessments/bulk')
  @Roles(...FINANCE_ROLES)
  bulkCreateAssessments(@Body() dto: BulkAssessmentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    assertBulkScopeFields(dto.scope, dto.sectionId, dto.gradeLevel);
    return withTenant(this.prisma, campusId, async (tx) => {
      const { enrolledIds, existingIds } = await this.resolveBulkScope(tx, campusId, dto);
      const { targets, skipped: initiallySkipped } = pickBulkTargets(enrolledIds, existingIds);
      assertBulkCap(targets.length);
      let created = 0;
      let skipped = initiallySkipped;
      if (targets.length) {
        const items = await tx.feeItem.findMany({
          where: { id: { in: dto.feeItemIds }, campusId, active: true },
          orderBy: { name: 'asc' },
        });
        if (items.length !== dto.feeItemIds.length) {
          throw new NotFoundException('One or more fee items were not found');
        }
        // Stable lock order avoids deadlocks when overlapping bulk scopes run
        // concurrently. Re-check each pair after its lock: another bulk or
        // single-student request may have created the assessment meanwhile.
        for (const studentId of [...targets].sort()) {
          await this.lockAssessmentScope(tx, campusId, studentId, dto.academicYearId);
          const existing = await tx.assessment.findFirst({
            where: { campusId, studentId, academicYearId: dto.academicYearId },
            select: { id: true },
          });
          if (existing) {
            skipped += 1;
            continue;
          }
          await this.createAssessmentWithItems(tx, campusId, studentId, dto.academicYearId, items);
          created += 1;
        }
      }
      const total = created + skipped;
      await audit(tx, campusId, req.user, 'finance.assessment_bulk', 'Assessment', undefined, {
        scope: dto.scope,
        ...(dto.scope === 'SECTION' ? { sectionId: dto.sectionId } : { gradeLevel: dto.gradeLevel }),
        academicYearId: dto.academicYearId,
        feeItems: dto.feeItemIds.length,
        created,
        skipped,
        total,
      });
      return { created, skipped };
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
        where: { campusId, ...(query.academicYearId ? { academicYearId: query.academicYearId } : {}) },
        select: { id: true, name: true, gradeLevel: true, levelType: true },
        orderBy: [{ levelType: 'asc' }, { gradeLevel: 'asc' }, { name: 'asc' }],
      });
      const enrolled = await tx.enrollment.groupBy({
        by: ['sectionId'],
        where: {
          status: EnrollmentStatus.ENROLLED,
          campusId,
          student: { campusId },
          section: {
            campusId,
            ...(query.academicYearId ? { academicYearId: query.academicYearId } : {}),
          },
          academicYear: {
            campusId,
            ...(query.academicYearId ? { id: query.academicYearId } : {}),
          },
        },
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
    const where: Prisma.PaymentWhereInput = { campusId, student: { campusId } };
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
            select: {
              id: true,
              campusId: true,
              studentId: true,
              academicYearId: true,
              items: { where: { assessment: { campusId, student: { campusId } } }, select: { name: true, amount: true } },
            },
          },
          receivedBy: { select: { name: true } },
          // Auto-allocation breakdown (v2.1) — how this receipt was applied
          // across fee lines. Kept for VOIDED/REFUNDED rows too (audit trail);
          // effective balances simply ignore them by payment status.
          allocations: {
            where: { campusId, assessmentItem: { assessment: { campusId, student: { campusId } } } },
            orderBy: { createdAt: 'asc' },
            select: {
              assessmentItemId: true,
              amount: true,
              assessmentItem: { select: { name: true, assessment: { select: { studentId: true } } } },
            },
          },
        },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
        take: 500,
      }),
    ).then((rows) =>
      rows.map((row) => ({
        ...row,
        assessment: row.assessment?.campusId === campusId && row.assessment.studentId === row.studentId
          ? row.assessment
          : null,
        allocations: row.allocations.filter((a) => a.assessmentItem.assessment.studentId === row.studentId).map((a) => ({
          assessmentItemId: a.assessmentItemId,
          itemName: a.assessmentItem.name,
          amount: a.amount,
        })),
      })),
    );
  }

  /**
   * Complete CSV export for the finance register. Deliberately ignores page
   * cursors and limits so export scope is every row matching the active filters.
   */
  @Get('payments/history.csv')
  @Roles(...FINANCE_ROLES)
  async paymentHistoryCsv(
    @Query() query: PaymentHistoryQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const campusId = requireTenantCampusId();
    const where = buildPaymentHistoryWhere(campusId, query);
    return withTenant(this.prisma, campusId, async (tx) => {
      const rows = await tx.payment.findMany({
        where,
        include: {
          student: {
            select: { lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
          assessment: { select: { id: true, campusId: true, studentId: true } },
          receivedBy: { select: { name: true } },
          refunds: {
            where: { campusId, student: { campusId } },
            orderBy: [{ refundedAt: 'asc' }, { id: 'asc' }],
            select: { amount: true, refundedAt: true, actorName: true, reason: true, studentId: true },
          },
          allocations: {
            where: { campusId, assessmentItem: { assessment: { campusId, student: { campusId } } } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              amount: true,
              assessmentItem: { select: { name: true, assessment: { select: { studentId: true } } } },
            },
          },
        },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      });
      const header = [
        'OR Number', 'Paid At', 'Student', 'LRN', 'Status', 'Method',
        'Amount', 'Reference', 'Assessment ID', 'Allocations', 'Received By', 'Note',
        'Refund Amount', 'Refunded At', 'Refund Reason', 'Refunded By',
      ];
      const lines = [header.map(escapeCsvCell).join(',')];
      for (const row of rows) {
        const allocations = row.allocations
          .filter((allocation) => allocation.assessmentItem.assessment.studentId === row.studentId)
          .map((allocation) => `${allocation.assessmentItem.name}: ${Number(allocation.amount).toFixed(2)}`)
          .join('; ');
        lines.push([
          row.orNumber,
          row.paidAt.toISOString(),
          `${row.student.person.firstName} ${row.student.person.lastName}`,
          row.student.lrn,
          row.status,
          row.method,
          Number(row.amount).toFixed(2),
          row.reference,
          row.assessment?.campusId === campusId && row.assessment.studentId === row.studentId
            ? row.assessment.id
            : null,
          allocations,
          row.receivedBy?.name,
          row.note,
          row.refunds.filter((refund) => refund.studentId === row.studentId).reduce((total, refund) => total + Number(refund.amount), 0).toFixed(2),
          row.refunds.filter((refund) => refund.studentId === row.studentId).map((refund) => refund.refundedAt.toISOString()).join('; '),
          row.refunds.filter((refund) => refund.studentId === row.studentId).map((refund) => refund.reason).join('; '),
          row.refunds.filter((refund) => refund.studentId === row.studentId).map((refund) => refund.actorName).join('; '),
        ].map(escapeCsvCell).join(','));
      }
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="payment-history.csv"',
      });
      return lines.join('\r\n');
    });
  }

  /**
   * Cursor-paginated receipt history. Kept separate from GET /payments so
   * existing clients retain the legacy array response while the register can
   * retrieve the complete filtered ledger in stable descending order.
   */
  @Get('payments/history')
  @Roles(...FINANCE_ROLES)
  async paymentHistory(@Query() query: PaymentHistoryQueryDto) {
    const campusId = requireTenantCampusId();
    const limit = query.limit ?? 50;
    if ((query.cursorPaidAt && !query.cursorId) || (!query.cursorPaidAt && query.cursorId)) {
      throw new BadRequestException('Both cursorPaidAt and cursorId are required together.');
    }
    const cursorDate = query.cursorPaidAt ? new Date(query.cursorPaidAt) : null;
    if (
      cursorDate &&
      (!Number.isFinite(cursorDate.getTime()) || cursorDate.toISOString() !== query.cursorPaidAt)
    ) {
      throw new BadRequestException(
        'cursorPaidAt must be a canonical ISO UTC timestamp with milliseconds.',
      );
    }
    const where = buildPaymentHistoryWhere(campusId, query);
    if (cursorDate && query.cursorId) {
      const existingAnd = where.AND
        ? Array.isArray(where.AND) ? where.AND : [where.AND]
        : [];
      where.AND = [...existingAnd, paymentHistoryCursorFilter(cursorDate, query.cursorId)];
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      const rows = await tx.payment.findMany({
        where,
        include: {
          student: {
            select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
          },
          assessment: {
            select: {
              id: true,
              campusId: true,
              studentId: true,
              academicYearId: true,
              items: { where: { assessment: { campusId, student: { campusId } } }, select: { name: true, amount: true } },
            },
          },
          receivedBy: { select: { name: true } },
          refunds: {
            where: { campusId, student: { campusId } },
            orderBy: [{ refundedAt: 'asc' }, { id: 'asc' }],
            select: { id: true, amount: true, refundedAt: true, actorName: true, reason: true, studentId: true },
          },
          allocations: {
            where: { campusId, assessmentItem: { assessment: { campusId, student: { campusId } } } },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              assessmentItemId: true,
              amount: true,
              assessmentItem: { select: { name: true, assessment: { select: { studentId: true } } } },
            },
          },
        },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];
      return {
        items: page.map((row) => ({
          ...row,
          assessment: row.assessment?.campusId === campusId && row.assessment.studentId === row.studentId
            ? row.assessment
            : null,
          refunds: row.refunds.filter((refund) => refund.studentId === row.studentId),
          allocations: row.allocations
            .filter((allocation) => allocation.assessmentItem.assessment.studentId === row.studentId)
            .map((allocation) => ({
              assessmentItemId: allocation.assessmentItemId,
              itemName: allocation.assessmentItem.name,
              amount: allocation.amount,
            })),
        })),
        page: {
          limit,
          hasMore,
          nextCursor: hasMore && last
            ? { paidAt: last.paidAt.toISOString(), id: last.id }
            : null,
        },
      };
    });
  }

  @Post('payments')
  @Roles(...FINANCE_ROLES)
  async recordPayment(@Body() dto: CreatePaymentDto, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findFirst({ where: { id: dto.studentId, campusId } });
      if (!student) throw new NotFoundException('Student not found');

      if (dto.assessmentId) {
        const assessment = await tx.assessment.findFirst({
          where: { id: dto.assessmentId, studentId: dto.studentId, campusId, student: { campusId } },
        });
        if (!assessment) throw new NotFoundException('Assessment not found for this student');
      }

      // Reissue (H5): the new receipt must point at a payment that is actually
      // VOIDED — re-cutting a live or already-replaced OR would double-charge
      // the same money. The original keeps its OR number; the replacement mints
      // the next one below.
      let reissueOf: { id: string; orNumber: string } | null = null;
      if (dto.reissueOfId) {
        const [originalLocked] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT p."id" FROM "Payment" p
          INNER JOIN "Student" s ON s."id" = p."studentId"
          WHERE p."id" = ${dto.reissueOfId}
            AND p."campusId" = ${campusId}
            AND s."campusId" = ${campusId}
          FOR UPDATE OF p`;
        if (!originalLocked) {
          throw new NotFoundException('The original payment to reissue was not found or is not voided.');
        }
        const original = await tx.payment.findFirst({
          where: { id: dto.reissueOfId, campusId, status: PaymentStatus.VOIDED, student: { campusId } },
          select: { id: true, orNumber: true, studentId: true, assessmentId: true },
        });
        if (!original) {
          throw new NotFoundException(
            'The original payment to reissue was not found or is not voided.',
          );
        }
        assertReissueScope(original, { studentId: dto.studentId, assessmentId: dto.assessmentId ?? null });
        // A voided OR may be replaced only once. Without this check, two
        // successive requests could create multiple live receipts for the
        // same original payment and effectively collect the same debt twice.
        const existingReplacement = await tx.payment.findFirst({
          where: { campusId, reissueOfId: original.id },
          select: { id: true, orNumber: true, status: true },
        });
        if (existingReplacement) {
          throw new ConflictException(
            `This receipt has already been reissued as OR ${existingReplacement.orNumber}.`,
          );
        }
        reissueOf = original;
      }

      // Keep the lock order consistent with void/refund: for reissues, lock
      // the original receipt first (above), then the student ledger. This
      // avoids a receipt↔ledger deadlock with a concurrent void.
      // Serialise money movement per student before reading the balance.
      await lockStudentLedger(tx, dto.studentId);

      // Serialise OR minting per campus before minting the replacement receipt.
      await lockOrSeries(tx, campusId);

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
      // Lock the receipt before checking PENDING. Without this, two confirms
      // can both pass the initial read, then serialize only on the student
      // ledger and each attempt to allocate the same receipt.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT p."id" FROM "Payment" p
        INNER JOIN "Student" s ON s."id" = p."studentId"
        WHERE p."id" = ${id}
          AND p."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
        FOR UPDATE OF p`;
      if (!locked) throw new NotFoundException('Pending payment not found');

      const payment = await tx.payment.findFirst({
        where: { id, campusId, status: PaymentStatus.PENDING, student: { campusId } },
      });
      if (!payment) throw new NotFoundException('Pending payment not found');
      if (payment.assessmentId) {
        const assessment = await tx.assessment.findFirst({
          where: { id: payment.assessmentId, campusId, studentId: payment.studentId, student: { campusId } },
          select: { id: true },
        });
        if (!assessment) throw new NotFoundException('Pending payment not found');
      }

      // Same serialisation as recordPayment — confirming is the second place
      // money settles, and two confirms in flight would both read the same
      // outstanding before either commits.
      await lockStudentLedger(tx, payment.studentId);

      // Confirming is the moment money settles — the second place an overpayment
      // could enter, since a pending row was never counted against the balance.
      const outstanding = await outstandingBalance(tx, payment.studentId, payment.assessmentId);
      if (payment.amount > outstanding + MONEY_EPSILON) {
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
      // Serialize refunds against duplicate refunds, voids, and confirms.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT p."id" FROM "Payment" p
        INNER JOIN "Student" s ON s."id" = p."studentId"
        WHERE p."id" = ${id}
          AND p."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
        FOR UPDATE OF p`;
      if (!locked) throw new NotFoundException('Confirmed payment not found');

      const payment = await tx.payment.findFirst({
        where: { id, campusId, status: PaymentStatus.CONFIRMED, student: { campusId } },
      });
      if (!payment) throw new NotFoundException('Confirmed payment not found');
      // A refund removes settled money from the student's ledger. Serialize it
      // with confirmations and voids for other receipts belonging to the same
      // learner, so concurrent balance checks cannot observe stale coverage.
      await lockStudentLedger(tx, payment.studentId);
      const refunded = await tx.payment.update({
        where: { id },
        data: { status: PaymentStatus.REFUNDED, note: dto.note },
      });
      const refundEvent = await tx.paymentRefund.create({
        data: {
          campusId,
          paymentId: payment.id,
          studentId: payment.studentId,
          amount: round2(payment.amount),
          refundedAt: new Date(),
          actorId: req.user.sub,
          actorName: req.user.name ?? req.user.sub,
          reason: dto.note,
        },
      });
      await audit(tx, campusId, req.user, 'payment.refunded', 'Payment', id, {
        refundId: refundEvent.id,
        orNumber: refunded.orNumber,
        amount: refundEvent.amount,
        refundedAt: refundEvent.refundedAt.toISOString(),
        note: dto.note,
      });
      return { ...refunded, refund: refundEvent };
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
      // Lock and then re-read the receipt state so concurrent void/refund/
      // confirm requests cannot all act on the same previously-read status.
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT p."id" FROM "Payment" p
        INNER JOIN "Student" s ON s."id" = p."studentId"
        WHERE p."id" = ${id}
          AND p."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
        FOR UPDATE OF p`;
      if (!locked) throw new NotFoundException('Payment not found');

      const payment = await tx.payment.findFirst({ where: { id, campusId, student: { campusId } } });
      if (!payment) throw new NotFoundException('Payment not found');
      assertVoidable(payment.status);

      // Voiding reverses settled money for this student — same check-then-act
      // exposure as confirming: a concurrent payment could read a balance that
      // still includes this receipt before the void commits. Take the ledger
      // lock so the two serialise.
      await lockStudentLedger(tx, payment.studentId);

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
        amount: payment.amount,
        orNumber: payment.orNumber,
        reason: dto.reason,
        studentId: payment.studentId,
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
  @Get('students/:studentId/statement/payments')
  @Roles(...FINANCE_ROLES, Role.STUDENT, Role.PARENT)
  statementPaymentHistory(
    @Param('studentId') studentId: string,
    @Query() query: StatementPaymentHistoryQueryDto,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    const limit = query.limit ?? 50;
    if ((query.cursorPaidAt && !query.cursorId) || (!query.cursorPaidAt && query.cursorId)) {
      throw new BadRequestException('Both cursorPaidAt and cursorId are required together.');
    }
    const cursorDate = query.cursorPaidAt ? new Date(query.cursorPaidAt) : null;
    if (cursorDate && !Number.isFinite(cursorDate.getTime())) {
      throw new BadRequestException('cursorPaidAt must be a valid ISO date.');
    }
    return withTenant(this.prisma, campusId, async (tx) => {
      const exists = await tx.student.findFirst({
        where: { id: studentId, campusId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Student not found');
      await assertStatementAccess(tx, studentId, campusId, req.user);
      if (cursorDate && query.cursorId) {
        const cursor = await tx.payment.findFirst({
          where: { id: query.cursorId, studentId, campusId, student: { campusId } },
          select: { paidAt: true },
        });
        if (!cursor || cursor.paidAt.getTime() !== cursorDate.getTime()) {
          throw new BadRequestException('Payment history cursor is invalid for this student.');
        }
      }
      const statement = await buildStudentStatement(tx, studentId, campusId, {
        limit,
        ...(cursorDate && query.cursorId
          ? { cursorPaidAt: cursorDate.toISOString(), cursorId: query.cursorId }
          : {}),
      });
      return { payments: statement.payments, page: statement.paymentPage };
    });
  }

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
        where: { id: studentId, campusId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Student not found');
      await assertStatementAccess(tx, studentId, campusId, req.user);
      return buildStudentStatement(tx, studentId, campusId);
    });
  }

  /* --------------------------------- reports --------------------------------- */

  @Get('reports/collections')
  @Roles(...FINANCE_ROLES)
  collectionsReport(@Query() query: CollectionsReportQueryDto) {
    const campusId = requireTenantCampusId();
    if (query.orFrom && query.orTo && query.orFrom > query.orTo) {
      throw new BadRequestException('orFrom must be on or before orTo.');
    }
    // Manila calendar day for the report heading and all cash events.
    if (query.day) assertFinanceCalendarDay(query.day);\n    const ref = query.day ? dayOf(query.day) : manilaDayOf(new Date());
    const { start: dayStart, end: dayEnd } = manilaDayWindow(ref);
    const orNumber = query.orFrom || query.orTo
      ? {
          ...(query.orFrom ? { gte: query.orFrom } : {}),
          ...(query.orTo ? { lte: query.orTo } : {}),
        }
      : undefined;
    return withTenant(this.prisma, campusId, async (tx) => {
      // Gross receipts are attributed to their original paidAt business day.
      // REFUNDED receipts remain visible here; VOIDED receipts never settled.
      const rows = await tx.payment.findMany({
        where: {
          campusId,
          student: { campusId },
          status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] },
          paidAt: { gte: dayStart, lt: dayEnd },
          ...(orNumber ? { orNumber } : {}),
        },
        include: {
          student: { select: { person: { select: { firstName: true, lastName: true } } } },
          receivedBy: { select: { name: true } },
        },
        orderBy: [{ paidAt: 'asc' }, { orNumber: 'asc' }],
      });
      // Refunds are separate negative cash events, attributed to refundedAt,
      // not the original receipt date.
      const refunds = await tx.paymentRefund.findMany({
        where: {
          campusId,
          student: { campusId },
          refundedAt: { gte: dayStart, lt: dayEnd },
          payment: { campusId, student: { campusId }, ...(orNumber ? { orNumber } : {}) },
        },
        include: {
          payment: { select: { orNumber: true, method: true, studentId: true } },
          student: { select: { person: { select: { firstName: true, lastName: true } } } },
        },
        orderBy: [{ refundedAt: 'asc' }, { id: 'asc' }],
      });
      // A refund event is only attributable to the learner on its receipt.
      // Ignore malformed legacy rows that cross student ownership boundaries.
      const ownedRefunds = refunds.filter((refund) => refund.studentId === refund.payment.studentId);
      const cash = summarizeCollectionsCash(rows, ownedRefunds);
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
          status: r.status,
          receivedByName: r.receivedBy?.name ?? null,
          note: r.note,
        })),
        refundRows: ownedRefunds.map((refund) => ({
          id: refund.id,
          paymentId: refund.paymentId,
          orNumber: refund.payment.orNumber,
          refundedAt: refund.refundedAt.toISOString(),
          studentName: `${refund.student.person.firstName} ${refund.student.person.lastName}`,
          method: refund.payment.method,
          amount: refund.amount,
          actorName: refund.actorName,
          reason: refund.reason,
        })),
        totals: {
          // Keep amount/count/byMethod as gross receipt fields for backwards
          // compatibility; the explicit net fields expose cash returned.
          amount: cash.grossAmount,
          count: cash.receiptCount,
          byMethod: cash.byMethod,
          refundedAmount: cash.refundedAmount,
          refundCount: cash.refundCount,
          netAmount: cash.netAmount,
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
          .map(escapeCsvCell)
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
        where: { campusId, student: { campusId } },
        include: {
          student: { select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } } },
          items: { where: { assessment: { campusId } }, orderBy: { id: 'asc' }, select: { id: true, name: true, amount: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      // Rebuild item-level coverage so legacy account credits can be
      // applied FIFO across each student's own oldest assessment items.
      // Grouping by student is essential: one learner's credit must never
      // reduce another learner's aging balance.
      const assessmentItemIds = assessments.flatMap((assessment) =>
        assessment.items.map((item) => item.id),
      );
      const allocationRows = assessmentItemIds.length
        ? await tx.paymentAllocation.findMany({
            where: {
              campusId,
              assessmentItemId: { in: assessmentItemIds },
              assessmentItem: { assessment: { campusId, student: { campusId } } },
              payment: { campusId, student: { campusId }, status: PaymentStatus.CONFIRMED },
            },
            select: {
              assessmentItemId: true,
              amount: true,
              assessmentItem: {
                select: {
                  assessmentId: true,
                  assessment: { select: { studentId: true } },
                },
              },
              payment: { select: { studentId: true, status: true } },
            },
          })
        : [];
      const allocatedCoverage = effectiveCoverageByItem(
        allocationRows
          .filter((allocation) =>
            allocation.payment.studentId === allocation.assessmentItem.assessment.studentId,
          )
          .map((allocation) => ({
            assessmentItemId: allocation.assessmentItemId,
            amount: allocation.amount,
            paymentStatus: allocation.payment.status,
          })),
      );

      // Reconcile every confirmed receipt's remaining amount after persisted
      // allocations. Linked credit stays in its assessment; unlinked credit is
      // student-scoped account credit applied FIFO across assessment years.
      const legacyPayments = assessments.length
        ? await tx.payment.findMany({
            where: {
              campusId,
              student: { campusId },
              status: PaymentStatus.CONFIRMED,
              OR: [
                { assessmentId: { in: assessments.map((assessment) => assessment.id) }, assessment: { campusId, student: { campusId } } },
                { assessmentId: null },
              ],
            },
            select: {
              id: true,
              assessmentId: true,
              studentId: true,
              amount: true,
              paidAt: true,
              allocations: {
                where: { campusId, assessmentItem: { assessment: { campusId, student: { campusId } } } },
                select: {
                  amount: true,
                  assessmentItem: { select: { assessment: { select: { studentId: true } } } },
                },
              },
            },
          })
        : [];

      const statementItems = assessments.flatMap((assessment) =>
        assessment.items.map((item) => ({
          id: item.id,
          assessmentId: assessment.id,
          name: item.name,
          amount: item.amount,
          studentId: assessment.studentId,
        })),
      );
      const outstandingByAssessmentId = new Map<string, number>();
      const studentIds = [...new Set(assessments.map((assessment) => assessment.studentId))];
      for (const studentId of studentIds) {
        const studentItems = statementItems
          .filter((item) => item.studentId === studentId)
          .map(({ id, assessmentId, name, amount }) => ({ id, assessmentId, name, amount }));
        const studentItemIds = new Set(studentItems.map((item) => item.id));
        const initialCoverage = new Map(
          [...allocatedCoverage].filter(([itemId]) => studentItemIds.has(itemId)),
        );
        const reconciled = applyLegacyPaymentsToStatementItems(
          studentItems,
          initialCoverage,
          legacyPayments
            .filter((payment) => payment.studentId === studentId)
            .map((payment) => ({
              id: payment.id,
              assessmentId: payment.assessmentId,
              amount: remainingPaymentCredit(
                payment.amount,
                ownedAllocationAmounts(payment.allocations, payment.studentId),
              ),
              paidAt: payment.paidAt,
            })).filter((payment) => payment.amount > 0.005),
        ).coverage;
        const studentOutstanding = outstandingByAssessment(
          studentItems,
          reconciled,
        );
        for (const assessment of assessments) {
          if (assessment.studentId !== studentId) continue;
          outstandingByAssessmentId.set(
            assessment.id,
            studentOutstanding.get(assessment.id) ?? 0,
          );
        }
      }

      // Assessment carries only academicYearId (no relation in the schema) —
      // join the codes in code, exactly as the portal finance payload does.
      const ayIds = [...new Set(assessments.map((a) => a.academicYearId))];
      const ayCode = new Map(
        ayIds.length
          ? (
              await tx.academicYear.findMany({ where: { id: { in: ayIds }, campusId }, select: { id: true, code: true } })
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
        // Only allocations from this student's CONFIRMED receipts count.
        // VOIDED / REFUNDED / PENDING rows do not cover fee items.
        const assessed = round2(
          assessment.items.reduce((sum, item) => sum + item.amount, 0),
        );
        const balance = outstandingByAssessmentId.get(assessment.id) ?? 0;
        const paid = round2(assessed - balance);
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
          assessed,
          paid,
          balance,
        });
        const bucketTotal = totalsByBucket.get(bucket)!;
        bucketTotal.amount = round2(bucketTotal.amount + balance);
        bucketTotal.rows += 1;
        receivables = round2(receivables + balance);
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
   */
  private async createAssessmentWithItems(
    tx: Prisma.TransactionClient,
    campusId: string,
    studentId: string,
    academicYearId: string,
    items: Array<{ id: string; name: string; amount: number }>,
  ) {
    const total = round2(items.reduce((s, i) => s + i.amount, 0));
    return tx.assessment.create({
      data: {
        campusId,
        studentId,
        academicYearId,
        total,
        items: {
          create: items.map((i) => ({ feeItemId: i.id, name: i.name, amount: i.amount })),
        },
      },
      include: { items: true },
    });
  }

  /**
   * Resolves a bulk scope to its candidate studentIds: active (ENROLLED)
   * enrollments for the academic year — the whole named section, or every
   * section whose gradeLevel matches (campus comes free through RLS) — paired
   * with the studentIds that already have an assessment for that year.
   */
  private async resolveBulkScope(
    tx: Prisma.TransactionClient,
    campusId: string,
    scope: {
      scope: 'SECTION' | 'GRADE_LEVEL';
      sectionId?: string;
      gradeLevel?: string;
      academicYearId: string;
    },
  ): Promise<{ enrolledIds: string[]; existingIds: string[] }> {
    assertBulkScopeFields(scope.scope, scope.sectionId, scope.gradeLevel);
    const academicYear = await tx.academicYear.findFirst({
      where: { id: scope.academicYearId, campusId },
      select: { id: true },
    });
    if (!academicYear) throw new NotFoundException('Academic year not found');
    const enrollmentWhere: Prisma.EnrollmentWhereInput =
      scope.scope === 'SECTION'
        ? {
            campusId,
            academicYearId: scope.academicYearId,
            sectionId: scope.sectionId!,
            status: EnrollmentStatus.ENROLLED,
            student: { campusId },
            section: { campusId, academicYearId: scope.academicYearId },
            academicYear: { campusId },
          }
        : {
            campusId,
            academicYearId: scope.academicYearId,
            status: EnrollmentStatus.ENROLLED,
            student: { campusId },
            section: {
              campusId,
              academicYearId: scope.academicYearId,
              gradeLevel: scope.gradeLevel!,
            },
            academicYear: { campusId },
          };
    const [enrollments, existing] = await Promise.all([
      tx.enrollment.findMany({ where: enrollmentWhere, select: { studentId: true } }),
      tx.assessment.findMany({
        where: { academicYearId: scope.academicYearId, campusId },
        select: { studentId: true },
      }),
    ]);
    return {
      enrolledIds: enrollments.map((e) => e.studentId),
      existingIds: existing.map((a) => a.studentId),
    };
  }
}
