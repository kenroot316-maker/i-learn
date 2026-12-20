import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { PaymentStatus, Prisma, Role } from '@prisma/client';
import { isoDay, manilaDayOf } from '../academic/academic.util';
import { round2 } from './finance.rules';
import {
  computeInstallmentStatuses,
  confirmedPaidTotal,
  type InstallmentStatusView,
} from './finance.installments';

/**
 * Payment auto-allocation (Rebuild v2.1) — every CONFIRMED payment is split
 * FIFO across the student's outstanding assessment items, so "how much is left
 * on tuition?" is answerable per fee line instead of only per account.
 *
 * Three layers, mirroring the module's rules/helpers split:
 *
 *  - PURE (this file, top): `effectiveCoverageByItem` + `computeFifoAllocations`
 *    — no Prisma, pinned by finance.allocation.spec.ts. What the specs prove is
 *    what production runs (same discipline as finance.rules.ts).
 *  - DB READ/WRITE: `effectiveCoverageFromDb` + `allocateConfirmedPayment` —
 *    thin adapters that run INSIDE a withTenant() transaction (RLS applies),
 *    exactly like the tenant-helpers functions the controller already calls.
 *  - READ MODEL: `buildStudentStatement` — the per-fee statement behind
 *    GET /finance/students/:studentId/statement and the portal fee views.
 *
 * Coverage arithmetic: allocation rows are NEVER deleted on void/refund (audit
 * trail). Effective coverage joins each row to its payment and counts only
 * status CONFIRMED, so a voided receipt instantly re-opens the items it used to
 * cover — the same CONFIRMED-only rule as settledTotal()/outstandingBalance().
 */

/** Slack for float noise — money comparisons never trust raw floats. */
export const ALLOCATION_EPSILON = 0.005;

export interface FifoItem {
  id: string;
  amount: number;
}

export interface FifoAllocation {
  assessmentItemId: string;
  amount: number;
}

export interface FifoResult {
  /** Rows to persist — sum(amounts) ≤ paymentAmount. */
  allocations: FifoAllocation[];
  /** What remains after the last outstanding item is filled — credit/advance. */
  unallocated: number;
}

/** A flattened allocation row joined with its payment's status. */
export interface CoverageRow {
  assessmentItemId: string;
  amount: number;
  paymentStatus: PaymentStatus;
}

/**
 * Effective coverage per assessment item: sum of allocation amounts where the
 * owning payment is CONFIRMED. VOIDED / REFUNDED / PENDING rows are kept in
 * the table for audit but never count — the status join IS the recompute after
 * a void or refund; there is no row surgery to forget.
 */
export function effectiveCoverageByItem(rows: CoverageRow[]): Map<string, number> {
  const covered = new Map<string, number>();
  for (const row of rows) {
    if (row.paymentStatus !== PaymentStatus.CONFIRMED) continue;
    covered.set(
      row.assessmentItemId,
      round2((covered.get(row.assessmentItemId) ?? 0) + row.amount),
    );
  }
  return covered;
}

/**
 * The FIFO split itself. `items` must already be in allocation order (oldest
 * charge first — see allocateConfirmedPayment for the ordering contract).
 * Each item's room = amount − already-covered; a payment fills rooms in order
 * until it runs out. Anything past the last room stays unallocated (credit).
 */
export function computeFifoAllocations(
  items: FifoItem[],
  covered: Map<string, number>,
  paymentAmount: number,
): FifoResult {
  const allocations: FifoAllocation[] = [];
  let left = round2(paymentAmount);
  for (const item of items) {
    if (left <= ALLOCATION_EPSILON) break;
    const room = round2(item.amount - (covered.get(item.id) ?? 0));
    if (room <= ALLOCATION_EPSILON) continue; // already fully covered — skip
    const take = Math.min(room, left);
    allocations.push({ assessmentItemId: item.id, amount: round2(take) });
    left = round2(left - take);
  }
  return { allocations, unallocated: Math.max(0, left) };
}

/**
 * DB read: effective coverage for the given items, inside a tenant tx.
 * `excludePaymentId` makes the allocator safe to re-run (its own rows never
 * count toward the coverage it computes against).
 */
export async function effectiveCoverageFromDb(
  tx: Prisma.TransactionClient,
  assessmentItemIds: string[],
  excludePaymentId?: string,
): Promise<Map<string, number>> {
  if (!assessmentItemIds.length) return new Map();
  const rows = await tx.paymentAllocation.findMany({
    where: {
      assessmentItemId: { in: assessmentItemIds },
      payment: {
        status: PaymentStatus.CONFIRMED,
        ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}),
      },
    },
    select: { assessmentItemId: true, amount: true, payment: { select: { status: true } } },
  });
  return effectiveCoverageByItem(
    rows.map((r) => ({
      assessmentItemId: r.assessmentItemId,
      amount: r.amount,
      paymentStatus: r.payment.status,
    })),
  );
}

/**
 * Allocate one CONFIRMED payment across the student's outstanding items.
 *
 * Scope contract ("that academic year"): a payment linked to an assessment
 * allocates ONLY within that assessment (Assessment is unique per
 * student+year, so its items are exactly that year's charges). An unlinked
 * payment sweeps the student's whole account, oldest assessment first. Within
 * an assessment, items order by AssessmentItem.id — the stable creation order.
 *
 * Must be called in the SAME transaction that made the payment CONFIRMED
 * (recordPayment / confirmPayment / portal confirm), after lockStudentLedger
 * has serialised the student's money movement. Never deletes rows: a re-run
 * just finds the room already taken.
 */
export async function allocateConfirmedPayment(
  tx: Prisma.TransactionClient,
  campusId: string,
  payment: { id: string; studentId: string; amount: number; assessmentId: string | null },
): Promise<{
  allocations: Array<{ assessmentItemId: string; itemName: string; amount: number }>;
  unallocated: number;
}> {
  // The caller normally invokes this at the exact transition to CONFIRMED.
  // Still make the adapter genuinely idempotent: retries/repair jobs must not
  // append a second set of PaymentAllocation rows for the same receipt.
  const persisted = await tx.paymentAllocation.findMany({
    where: { paymentId: payment.id },
    orderBy: { createdAt: 'asc' },
    select: {
      assessmentItemId: true,
      amount: true,
      assessmentItem: { select: { name: true } },
    },
  });
  if (persisted.length) {
    const allocations = persisted.map((row) => ({
      assessmentItemId: row.assessmentItemId,
      itemName: row.assessmentItem.name,
      amount: row.amount,
    }));
    const applied = round2(allocations.reduce((sum, row) => sum + row.amount, 0));
    return {
      allocations,
      unallocated: Math.max(0, round2(payment.amount - applied)),
    };
  }

  const assessments = await tx.assessment.findMany({
    where: {
      studentId: payment.studentId,
      ...(payment.assessmentId ? { id: payment.assessmentId } : {}),
    },
    orderBy: { createdAt: 'asc' },
    select: {
      items: { orderBy: { id: 'asc' }, select: { id: true, name: true, amount: true } },
    },
  });

  // Assessment-major, id-minor: the oldest charge's lines fill first.
  const items: FifoItem[] = assessments.flatMap((a) =>
    a.items.map((i) => ({ id: i.id, amount: i.amount })),
  );
  const nameByItem = new Map(
    assessments.flatMap((a) => a.items.map((i) => [i.id, i.name] as const)),
  );

  const covered = await effectiveCoverageFromDb(tx, items.map((i) => i.id), payment.id);
  const { allocations, unallocated } = computeFifoAllocations(items, covered, payment.amount);

  if (allocations.length) {
    await tx.paymentAllocation.createMany({
      data: allocations.map((a) => ({
        campusId,
        paymentId: payment.id,
        assessmentItemId: a.assessmentItemId,
        amount: a.amount,
      })),
    });
  }

  return {
    allocations: allocations.map((a) => ({
      assessmentItemId: a.assessmentItemId,
      itemName: nameByItem.get(a.assessmentItemId) ?? '',
      amount: a.amount,
    })),
    unallocated,
  };
}

/* ------------------------------ statement read ----------------------------- */

export interface StatementItem {
  assessmentItemId: string;
  assessmentId: string;
  academicYearId: string;
  academicYearCode: string;
  name: string;
  amount: number;
  allocatedConfirmed: number;
  outstanding: number;
}

export interface StatementPayment {
  id: string;
  orNumber: string;
  amount: number;
  method: string;
  status: PaymentStatus;
  reference: string | null;
  note: string | null;
  paidAt: string;
  allocations: Array<{ assessmentItemId: string; itemName: string; amount: number }>;
  /** amount − sum(allocations): the credit/advance part of THIS payment. */
  unallocated: number;
}

export interface StudentStatement {
  student: { id: string; lrn: string | null; firstName: string; lastName: string };
  items: StatementItem[];
  payments: StatementPayment[];
  /** Track B §3 — per-assessment schedule blocks (one per assessment, oldest first). */
  assessments: AssessmentStatement[];
  totals: {
    totalAssessed: number;
    totalPaidConfirmed: number;
    totalOutstanding: number;
    /** Confirmed money not applied to any fee line yet — the overpay remainder. */
    creditAdvance: number;
  };
}

/** One installment of an assessment's schedule, as the statement prints it. */
export interface StatementInstallment extends Omit<InstallmentStatusView, 'dueDate'> {
  /** Date-only ISO string ('YYYY-MM-DD'). */
  dueDate: string;
}

/**
 * Track B §3 — the per-assessment statement block: charges, discount
 * snapshots, the chosen plan, the installment schedule with derived status,
 * and the assessment-scoped totals. Assessments with no schedule (pre-wave
 * rows, or anything created before plans existed) simply carry an empty
 * installments array; charges are NET (post-discount) because the composer
 * applies discounts before freezing the lines — the snapshots below say what
 * was taken off, without ever re-inflating the family's owed total.
 */
export interface AssessmentStatement {
  assessmentId: string;
  academicYearId: string;
  academicYearCode: string;
  plan: { id: string; code: string; name: string } | null;
  charges: Array<{ id: string; name: string; amount: number }>;
  discounts: Array<{ id: string; discountId: string | null; name: string; amount: number }>;
  installments: StatementInstallment[];
  totals: {
    /** Post-discount assessed total (the sum of the charge lines). */
    charges: number;
    /** Sum of the discount snapshots — informational (charges are net). */
    discounts: number;
    /** CONFIRMED payments linked to THIS assessment. */
    paid: number;
    balance: number;
  };
}

/**
 * Per-fee statement for one student (account-wide — all years, oldest charge
 * first). This is the read model behind the finance desk's statement view AND
 * the read-only per-fee outstanding on the student/parent portals: one source
 * of truth, so the desk and the family can never disagree about a balance.
 *
 * Callers must already have enforced WHO may read this student (finance roles:
 * any campus student; STUDENT: self only; PARENT: linked children) — see the
 * controller. RLS scopes every query to the campus inside withTenant().
 */
export async function buildStudentStatement(
  tx: Prisma.TransactionClient,
  studentId: string,
): Promise<StudentStatement> {
  const student = await tx.student.findFirst({
    where: { id: studentId },
    select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
  });
  if (!student) throw new NotFoundException('Student not found');

  const [assessments, payments] = await Promise.all([
    tx.assessment.findMany({
      where: { studentId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        academicYearId: true,
        items: { orderBy: { id: 'asc' }, select: { id: true, name: true, amount: true } },
        installments: { orderBy: { seq: 'asc' } },
        paymentPlan: { select: { id: true, code: true, name: true } },
        discounts: { orderBy: { createdAt: 'asc' } },
      },
    }),
    tx.payment.findMany({
      where: { studentId },
      // Payment carries no createdAt — paidAt is the ledger's clock.
      // Keep the full ledger here: these rows drive both displayed history and
      // coverage/paid/credit totals. A silent cap under-reports balances after
      // a learner accumulates more than 200 receipts.
      orderBy: { paidAt: 'desc' },
      select: {
        id: true,
        orNumber: true,
        amount: true,
        method: true,
        status: true,
        reference: true,
        note: true,
        paidAt: true,
        assessmentId: true,
        allocations: {
          orderBy: { createdAt: 'asc' },
          select: {
            assessmentItemId: true,
            amount: true,
            assessmentItem: { select: { name: true } },
          },
        },
      },
    }),
  ]);

  // Assessment carries only academicYearId (no relation) — join codes in code,
  // the same way the finance list/aging/portal builders do.
  const ayIds = [...new Set(assessments.map((a) => a.academicYearId))];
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

  const covered = effectiveCoverageByItem(
    payments.flatMap((p) =>
      p.allocations.map((a) => ({
        assessmentItemId: a.assessmentItemId,
        amount: a.amount,
        paymentStatus: p.status,
      })),
    ),
  );

  const items: StatementItem[] = assessments.flatMap((a) =>
    a.items.map((i) => {
      const allocated = round2(covered.get(i.id) ?? 0);
      return {
        assessmentItemId: i.id,
        assessmentId: a.id,
        academicYearId: a.academicYearId,
        academicYearCode: ayCode.get(a.academicYearId) ?? '—',
        name: i.name,
        amount: i.amount,
        allocatedConfirmed: allocated,
        // Math.max guards both float noise and (defensively) over-covered rows.
        outstanding: Math.max(0, round2(i.amount - allocated)),
      };
    }),
  );

  const statementPayments: StatementPayment[] = payments.map((p) => {
    const applied = round2(p.allocations.reduce((s, a) => s + a.amount, 0));
    return {
      id: p.id,
      orNumber: p.orNumber,
      amount: p.amount,
      method: p.method,
      status: p.status,
      reference: p.reference,
      note: p.note,
      paidAt: p.paidAt.toISOString(),
      allocations: p.allocations.map((a) => ({
        assessmentItemId: a.assessmentItemId,
        itemName: a.assessmentItem.name,
        amount: a.amount,
      })),
      unallocated: Math.max(0, round2(p.amount - applied)),
    };
  });

  const totalAssessed = round2(items.reduce((s, i) => s + i.amount, 0));
  const totalAllocated = round2(items.reduce((s, i) => s + i.allocatedConfirmed, 0));
  const totalPaidConfirmed = round2(
    statementPayments
      .filter((p) => p.status === PaymentStatus.CONFIRMED)
      .reduce((s, p) => s + p.amount, 0),
  );
  const totalOutstanding = round2(items.reduce((s, i) => s + i.outstanding, 0));

  // Per-assessment schedule blocks (Track B §3): charges, discount snapshots,
  // plan, installments with derived waterfall status. Tolerates assessments
  // with no installments (empty array) — pre-wave rows keep working; charges
  // are NET (the composer freezes post-discount lines), so the discount sum
  // is informational, never added back.
  const today = manilaDayOf(new Date());
  const assessmentBlocks: AssessmentStatement[] = assessments.map((a) => {
    const assessmentPayments = payments.filter(
      (p) => p.assessmentId === a.id && p.status === PaymentStatus.CONFIRMED,
    );
    const paid = confirmedPaidTotal(assessmentPayments);
    const installmentViews = computeInstallmentStatuses(a.installments, paid, today);
    const chargesTotal = round2(a.items.reduce((s, i) => s + i.amount, 0));
    return {
      assessmentId: a.id,
      academicYearId: a.academicYearId,
      academicYearCode: ayCode.get(a.academicYearId) ?? '—',
      plan: a.paymentPlan
        ? { id: a.paymentPlan.id, code: a.paymentPlan.code, name: a.paymentPlan.name }
        : null,
      charges: a.items.map((i) => ({ id: i.id, name: i.name, amount: i.amount })),
      discounts: a.discounts.map((d) => ({
        id: d.id,
        discountId: d.discountId,
        name: d.name,
        amount: d.amount,
      })),
      installments: installmentViews.map((view) => ({
        ...(view.id !== undefined ? { id: view.id } : {}),
        seq: view.seq,
        label: view.label,
        amount: view.amount,
        dueDate: isoDay(view.dueDate),
        amountPaid: view.amountPaid,
        outstanding: view.outstanding,
        cumulativeDue: view.cumulativeDue,
        cumulativePaid: view.cumulativePaid,
        status: view.status,
      })),
      totals: {
        charges: chargesTotal,
        discounts: round2(a.discounts.reduce((s, d) => s + d.amount, 0)),
        paid,
        balance: Math.max(0, round2(chargesTotal - paid)),
      },
    };
  });

  return {
    student: {
      id: student.id,
      lrn: student.lrn,
      firstName: student.person.firstName,
      lastName: student.person.lastName,
    },
    items,
    payments: statementPayments,
    assessments: assessmentBlocks,
    totals: {
      totalAssessed,
      totalPaidConfirmed,
      totalOutstanding,
      creditAdvance: Math.max(0, round2(totalPaidConfirmed - totalAllocated)),
    },
  };
}

/**
 * Who may read a student's statement, enforced inside the tenant tx:
 * finance roles read any campus student (RLS scopes the campus); STUDENT only
 * their own record (Student.userId = JWT sub, the portal identity rule);
 * PARENT only linked children (GuardianStudent link, verified explicitly —
 * the link table carries no RLS policy).
 */
export async function assertStatementAccess(
  tx: Prisma.TransactionClient,
  studentId: string,
  caller: { sub: string; role: string },
): Promise<void> {
  if (caller.role === Role.STUDENT) {
    const own = await tx.student.findFirst({
      where: { id: studentId, userId: caller.sub },
      select: { id: true },
    });
    if (!own) throw new ForbiddenException('You can only view your own statement.');
    return;
  }
  if (caller.role === Role.PARENT) {
    const guardian = await tx.guardian.findFirst({
      where: { userId: caller.sub },
      select: { id: true },
    });
    const link = guardian
      ? await tx.guardianStudent.findFirst({
          where: { guardianId: guardian.id, studentId },
          select: { studentId: true },
        })
      : null;
    if (!link) throw new ForbiddenException('This student is not linked to your guardian account.');
    return;
  }
  // FINANCE_ROLES (ACCOUNTING / CAMPUS_ADMIN / SUPER_ADMIN) — campus-scoped by
  // RLS; @Roles already kept everyone else out.
}
