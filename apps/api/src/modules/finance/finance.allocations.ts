import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { PaymentStatus, Prisma, Role } from '@prisma/client';
import { round2 } from './finance.rules';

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

export interface AssessmentCoverageRow {
  assessmentId: string;
  assessmentStudentId: string;
  paymentStudentId: string;
  amount: number;
  paymentStatus: PaymentStatus;
}

/**
 * Confirmed FIFO coverage by assessment. A payment may cover several
 * assessments, but a malformed cross-student allocation must never settle
 * another learner's receivable.
 */
export function effectivePaidByAssessment(rows: AssessmentCoverageRow[]): Map<string, number> {
  const paid = new Map<string, number>();
  for (const row of rows) {
    if (
      row.paymentStatus !== PaymentStatus.CONFIRMED ||
      row.assessmentStudentId !== row.paymentStudentId
    ) continue;
    paid.set(row.assessmentId, round2((paid.get(row.assessmentId) ?? 0) + row.amount));
  }
  return paid;
}

/** Add legacy confirmed receipts that have no allocation rows but retain a
 * direct assessment link. Ownership is checked before adding the amount. */
export function includeLegacyPaidByAssessment(
  paid: Map<string, number>,
  rows: Array<{
    assessmentId: string;
    assessmentStudentId: string;
    paymentStudentId: string;
    amount: number;
  }>,
): Map<string, number> {
  const result = new Map(paid);
  for (const row of rows) {
    if (row.assessmentStudentId !== row.paymentStudentId) continue;
    result.set(row.assessmentId, round2((result.get(row.assessmentId) ?? 0) + row.amount));
  }
  return result;
}

/** Campus receivables are summed per assessment; one learner's credit can
 * never offset another learner's debt, and excess coverage cannot go negative. */
export function computeCampusReceivables(
  assessments: Array<{ id: string; total: number; studentId: string }>,
  allocatedRows: AssessmentCoverageRow[],
  legacyRows: Array<{
    assessmentId: string;
    assessmentStudentId: string;
    paymentStudentId: string;
    amount: number;
  }>,
  unlinkedLegacyCredits: Array<{ studentId: string; amount: number }> = [],
): number {
  const paid = includeLegacyPaidByAssessment(
    effectivePaidByAssessment(allocatedRows),
    legacyRows,
  );
  const receivableByStudent = new Map<string, number>();
  for (const assessment of assessments) {
    const balance = Math.max(0, round2(assessment.total - (paid.get(assessment.id) ?? 0)));
    receivableByStudent.set(
      assessment.studentId,
      round2((receivableByStudent.get(assessment.studentId) ?? 0) + balance),
    );
  }
  // An unlinked legacy receipt is account-level credit: net it only against
  // the same student's combined receivables, never against another learner.
  for (const credit of unlinkedLegacyCredits) {
    const current = receivableByStudent.get(credit.studentId) ?? 0;
    receivableByStudent.set(credit.studentId, Math.max(0, round2(current - credit.amount)));
  }
  return round2([...receivableByStudent.values()].reduce((sum, balance) => sum + balance, 0));
}

/**
 * Outstanding balance from fee-item allocations. Confirmed receipts contribute
 * their persisted allocations plus any unallocated remainder. Linked remainder
 * stays within its assessment; unlinked remainder is account-level credit and
 * is only netted for an account-wide balance.
 */
export function computeOutstandingBalance(
  assessments: Array<{
    id: string;
    items: Array<{ id: string; name: string; amount: number }>;
  }>,
  allocations: Array<{
    assessmentItemId: string;
    amount: number;
    paymentStatus: PaymentStatus;
  }>,
  legacyPayments: Array<{
    id: string;
    assessmentId: string | null;
    amount: number;
    paidAt: Date | string;
  }>,
  targetAssessmentId?: string | null,
): number {
  const selected = targetAssessmentId
    ? assessments.filter((assessment) => assessment.id === targetAssessmentId)
    : assessments;
  const selectedIds = new Set(selected.map((assessment) => assessment.id));
  const items = selected.flatMap((assessment) =>
    assessment.items.map((item) => ({ ...item, assessmentId: assessment.id })),
  );
  const initialCoverage = effectiveCoverageByItem(allocations);
  const eligibleLegacyPayments = legacyPayments.filter(
    (payment) =>
      (payment.assessmentId !== null && selectedIds.has(payment.assessmentId)) ||
      (!targetAssessmentId && payment.assessmentId === null),
  );
  const reconciled = applyLegacyPaymentsToStatementItems(
    items,
    initialCoverage,
    eligibleLegacyPayments,
  );
  return round2(
    items.reduce(
      (sum, item) =>
        sum + Math.max(0, round2(item.amount - (reconciled.coverage.get(item.id) ?? 0))),
      0,
    ),
  );
}

/** Count only allocations whose assessment belongs to the same student as the receipt. */
export function ownedAllocationAmounts<
  T extends { amount: number; assessmentItem: { assessment: { studentId: string } } },
>(allocations: T[], paymentStudentId: string): number[] {
  return allocations
    .filter((allocation) => allocation.assessmentItem.assessment.studentId === paymentStudentId)
    .map((allocation) => allocation.amount);
}

/** Remaining confirmed receipt credit after its persisted allocation rows. */
export function remainingPaymentCredit(paymentAmount: number, allocatedAmounts: number[]): number {
  const allocated = round2(allocatedAmounts.reduce((sum, amount) => sum + amount, 0));
  return Math.max(0, round2(paymentAmount - allocated));
}

/**
 * Reconstruct a receipt's already-persisted coverage before retrying FIFO.
 * This keeps retries idempotent without deleting or rewriting ledger rows.
 */
export function existingAllocationCoverage(
  rows: Array<{ assessmentItemId: string; amount: number }>,
  paymentAmount: number,
  allAllocatedAmounts: number[] = rows.map((row) => row.amount),
): { coverage: Map<string, number>; remainingAmount: number } {
  const coverage = new Map<string, number>();
  for (const row of rows) {
    coverage.set(
      row.assessmentItemId,
      round2((coverage.get(row.assessmentItemId) ?? 0) + row.amount),
    );
  }
  return {
    coverage,
    remainingAmount: remainingPaymentCredit(paymentAmount, allAllocatedAmounts),
  };
}

/** Only settled receipts can expose an unallocated account credit in statements. */
export function statementUnallocatedCredit(
  status: PaymentStatus,
  paymentAmount: number,
  allocatedAmounts: number[],
): number {
  if (status !== PaymentStatus.CONFIRMED) return 0;
  return remainingPaymentCredit(paymentAmount, allocatedAmounts);
}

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
 * Outstanding per assessment using the same fee-line clamping as the student
 * statement. Excess coverage on one item must never erase a different item's
 * debt when a malformed or legacy allocation exceeds that item's charge.
 */
export function outstandingByAssessment(
  items: Array<{ id: string; assessmentId: string; amount: number }>,
  covered: Map<string, number>,
): Map<string, number> {
  const outstanding = new Map<string, number>();
  for (const item of items) {
    const itemBalance = Math.max(0, round2(item.amount - (covered.get(item.id) ?? 0)));
    outstanding.set(
      item.assessmentId,
      round2((outstanding.get(item.assessmentId) ?? 0) + itemBalance),
    );
  }
  return outstanding;
}

/**
 * Campus receivables using the exact fee-line ledger used by student statements.
 * Legacy receipts (including account-level credits) are attributed FIFO before
 * each fee line is clamped, so dashboard totals cannot drift from statements.
 */
export function computeCampusReceivablesFromItems(
  assessments: Array<{
    id: string;
    studentId: string;
    items: Array<{ id: string; name: string; amount: number }>;
  }>,
  allocationRows: Array<{
    assessmentItemId: string;
    amount: number;
    paymentStatus: PaymentStatus;
  }>,
  legacyPayments: Array<{
    id: string;
    studentId: string;
    assessmentId: string | null;
    amount: number;
    paidAt: Date | string;
  }>,
): number {
  const initialCoverage = effectiveCoverageByItem(allocationRows);
  const receivableByStudent = new Map<string, number>();
  const assessmentsByStudent = new Map<string, typeof assessments>();
  for (const assessment of assessments) {
    const group = assessmentsByStudent.get(assessment.studentId) ?? [];
    group.push(assessment);
    assessmentsByStudent.set(assessment.studentId, group);
  }

  // Account-level legacy credits are strictly student-scoped. Never let one
  // student's unlinked receipt cover another student's fee items.
  for (const [studentId, studentAssessments] of assessmentsByStudent) {
    const assessmentIds = new Set(studentAssessments.map((assessment) => assessment.id));
    const items = studentAssessments.flatMap((assessment) =>
      assessment.items.map((item) => ({ ...item, assessmentId: assessment.id })),
    );
    const studentLegacyPayments = legacyPayments.filter(
      (payment) =>
        payment.studentId === studentId &&
        (payment.assessmentId === null || assessmentIds.has(payment.assessmentId)),
    );
    const reconciled = applyLegacyPaymentsToStatementItems(
      items,
      initialCoverage,
      studentLegacyPayments,
    );
    const outstanding = outstandingByAssessment(items, reconciled.coverage);
    const balance = round2([...outstanding.values()].reduce((sum, value) => sum + value, 0));
    receivableByStudent.set(studentId, balance);
  }

  return round2([...receivableByStudent.values()].reduce((sum, balance) => sum + balance, 0));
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
  campusId: string,
  studentId: string,
  excludePaymentId?: string,
): Promise<Map<string, number>> {
  if (!assessmentItemIds.length) return new Map();
  const rows = await tx.paymentAllocation.findMany({
    where: {
      campusId,
      assessmentItemId: { in: assessmentItemIds },
      payment: {
        campusId,
        studentId,
        student: { campusId },
        status: PaymentStatus.CONFIRMED,
        ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}),
      },
      assessmentItem: { assessment: { campusId, studentId, student: { campusId } } },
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
  const ownedPayment = await tx.payment.findFirst({
    where: {
      id: payment.id,
      campusId,
      studentId: payment.studentId,
      student: { campusId },
      status: PaymentStatus.CONFIRMED,
      ...(payment.assessmentId ? { assessment: { campusId, studentId: payment.studentId, student: { campusId } } } : {}),
    },
    select: { id: true },
  });
  if (!ownedPayment) throw new NotFoundException('Confirmed payment not found for this student and campus');

  const assessments = await tx.assessment.findMany({
    where: {
      campusId,
      studentId: payment.studentId,
      student: { campusId },
      ...(payment.assessmentId ? { id: payment.assessmentId } : {}),
    },
    // Match statement and aging FIFO exactly, including a stable ID tie-break.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      items: { orderBy: { id: 'asc' }, where: { assessment: { campusId, studentId: payment.studentId, student: { campusId } } }, select: { id: true, name: true, amount: true } },
    },
  });

  // Assessment-major, id-minor: the oldest charge's lines fill first.
  const statementItems = assessments.flatMap((assessment) =>
    assessment.items.map((item) => ({
      id: item.id,
      assessmentId: assessment.id,
      name: item.name,
      amount: item.amount,
    })),
  );
  const items: FifoItem[] = statementItems.map((item) => ({ id: item.id, amount: item.amount }));
  const nameByItem = new Map(
    assessments.flatMap((a) => a.items.map((i) => [i.id, i.name] as const)),
  );

  // The allocator can be called again for the same confirmed receipt (for
  // example, by a retrying reconciliation job). Exclude its rows from the
  // generic coverage query, then add them back explicitly and subtract them
  // from the receipt amount before calculating any new allocation. Otherwise
  // a second call could write duplicate rows because PaymentAllocation has no
  // unique (paymentId, assessmentItemId) constraint.
  const existingRows = await tx.paymentAllocation.findMany({
    where: { campusId, paymentId: payment.id },
    select: {
      assessmentItemId: true,
      amount: true,
      assessmentItem: {
        select: {
          name: true,
          assessment: { select: { campusId: true, studentId: true } },
        },
      },
    },
  });
  const ownedExistingRows = existingRows.filter(
    (row) =>
      row.assessmentItem.assessment.campusId === campusId &&
      row.assessmentItem.assessment.studentId === payment.studentId,
  );
  const existing = existingAllocationCoverage(
    ownedExistingRows,
    payment.amount,
    existingRows.map((row) => row.amount),
  );
  const existingCoverage = existing.coverage;
  const confirmedCoverage = await effectiveCoverageFromDb(
    tx,
    items.map((item) => item.id),
    campusId,
    payment.studentId,
    payment.id,
  );
  for (const [itemId, amount] of existingCoverage) {
    confirmedCoverage.set(itemId, round2((confirmedCoverage.get(itemId) ?? 0) + amount));
  }
  const remainingAmount = existing.remainingAmount;
  // Reconcile every earlier confirmed receipt's remaining credit before
  // splitting this payment. Persisted rows (including this payment's own
  // existing rows) are reserved first; only the receipt's remaining amount
  // is eligible for any new allocation.
  const legacyPayments = assessments.length
    ? await tx.payment.findMany({
        where: {
          campusId,
          studentId: payment.studentId,
          student: { campusId },
          status: PaymentStatus.CONFIRMED,
          id: { not: payment.id },
          OR: [
            { assessmentId: { in: assessments.map((assessment) => assessment.id) } },
            ...(payment.assessmentId ? [] : [{ assessmentId: null }]),
          ],
        },
        orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          assessmentId: true,
          amount: true,
          paidAt: true,
          allocations: {
            where: { campusId, assessmentItem: { assessment: { campusId, studentId: payment.studentId, student: { campusId } } } },
            select: { amount: true, assessmentItem: { select: { assessment: { select: { studentId: true } } } } },
          },
        },
      })
    : [];
  const covered = applyLegacyPaymentsToStatementItems(
    statementItems,
    confirmedCoverage,
    legacyPayments.map((legacy) => ({
      id: legacy.id,
      assessmentId: legacy.assessmentId,
      amount: remainingPaymentCredit(legacy.amount, ownedAllocationAmounts(legacy.allocations, payment.studentId)),
      paidAt: legacy.paidAt,
    })).filter((legacy) => legacy.amount > ALLOCATION_EPSILON),
  ).coverage;
  const { allocations, unallocated } = computeFifoAllocations(items, covered, remainingAmount);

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
    allocations: [
      ...ownedExistingRows.map((row) => ({
        assessmentItemId: row.assessmentItemId,
        itemName: row.assessmentItem.name,
        amount: row.amount,
      })),
      ...allocations.map((a) => ({
        assessmentItemId: a.assessmentItemId,
        itemName: nameByItem.get(a.assessmentItemId) ?? '',
        amount: a.amount,
      })),
    ],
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

/** Keep statement allocation details inside the current student's fee ledger. */
export function allocationsForStudentAssessmentItems<T extends { assessmentItemId: string }>(
  allocations: T[],
  studentAssessmentItemIds: ReadonlySet<string>,
): T[] {
  return allocations.filter((allocation) =>
    studentAssessmentItemIds.has(allocation.assessmentItemId),
  );
}

/**
 * Materialize confirmed receipt credit that is not already represented by
 * persisted allocation rows. Existing coverage is reserved first; linked
 * credit stays in its assessment and unlinked credit sweeps the account FIFO.
 * The returned per-payment map lets the statement show where each old receipt
 * was applied without writing synthetic rows into the audit ledger.
 */
export function applyLegacyPaymentsToStatementItems(
  items: Array<{ id: string; assessmentId: string; name: string; amount: number }>,
  initialCoverage: Map<string, number>,
  legacyPayments: Array<{
    id: string;
    assessmentId: string | null;
    amount: number;
    paidAt: Date | string;
  }>,
): { coverage: Map<string, number>; allocationsByPayment: Map<string, Array<{ assessmentItemId: string; itemName: string; amount: number }>> } {
  const coverage = new Map(initialCoverage);
  const itemsByAssessment = new Map<string, typeof items>();
  for (const item of items) {
    const group = itemsByAssessment.get(item.assessmentId) ?? [];
    group.push(item);
    itemsByAssessment.set(item.assessmentId, group);
  }

  const allocationsByPayment = new Map<string, Array<{ assessmentItemId: string; itemName: string; amount: number }>>();
  const allItemsInFifoOrder = [...itemsByAssessment.values()].flat();
  const orderedPayments = [...legacyPayments].sort(
    (a, b) => new Date(a.paidAt).getTime() - new Date(b.paidAt).getTime() || a.id.localeCompare(b.id),
  );
  for (const payment of orderedPayments) {
    let remaining = Math.max(0, round2(payment.amount));
    const allocations: Array<{ assessmentItemId: string; itemName: string; amount: number }> = [];
    // A legacy receipt without an assessment link is account-level credit.
    // The existing balance guard nets that credit against all assessments, so
    // FIFO must materialize it across the same account-wide fee lines here.
    const targetItems = payment.assessmentId
      ? (itemsByAssessment.get(payment.assessmentId) ?? [])
      : allItemsInFifoOrder;
    for (const item of targetItems) {
      if (remaining <= ALLOCATION_EPSILON) break;
      const alreadyCovered = coverage.get(item.id) ?? 0;
      const room = Math.max(0, round2(item.amount - alreadyCovered));
      const amount = round2(Math.min(room, remaining));
      if (amount <= ALLOCATION_EPSILON) continue;
      coverage.set(item.id, round2(alreadyCovered + amount));
      allocations.push({ assessmentItemId: item.id, itemName: item.name, amount });
      remaining = round2(remaining - amount);
    }
    allocationsByPayment.set(payment.id, allocations);
  }
  return { coverage, allocationsByPayment };
}

export interface StudentStatement {
  student: { id: string; lrn: string | null; firstName: string; lastName: string };
  items: StatementItem[];
  payments: StatementPayment[];
  paymentPage?: { limit: number; hasMore: boolean; nextCursor: { paidAt: string; id: string } | null };
  totals: {
    totalAssessed: number;
    totalPaidConfirmed: number;
    totalOutstanding: number;
    /** Confirmed money not applied to any fee line yet — the overpay remainder. */
    creditAdvance: number;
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
  campusId: string,
  paymentPage?: { limit: number; cursorPaidAt?: string; cursorId?: string },
): Promise<StudentStatement> {
  const student = await tx.student.findFirst({
    where: { id: studentId, campusId },
    select: { id: true, lrn: true, person: { select: { firstName: true, lastName: true } } },
  });
  if (!student) throw new NotFoundException('Student not found');

  const [assessments, payments] = await Promise.all([
    tx.assessment.findMany({
      where: { studentId, campusId, student: { campusId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        academicYearId: true,
        items: { orderBy: { id: 'asc' }, where: { assessment: { campusId, studentId, student: { campusId } } }, select: { id: true, name: true, amount: true } },
      },
    }),
    tx.payment.findMany({
      where: {
        campusId,
        studentId,
        student: { campusId },
        OR: [{ assessmentId: null }, { assessment: { campusId, studentId, student: { campusId } } }],
        ...(paymentPage?.cursorPaidAt && paymentPage.cursorId
          ? {
              AND: [{
                OR: [
                  { paidAt: { lt: new Date(paymentPage.cursorPaidAt) } },
                  { paidAt: new Date(paymentPage.cursorPaidAt), id: { lt: paymentPage.cursorId } },
                ],
              }],
            }
          : {}),
      },
      // Payment carries no createdAt — paidAt is the ledger's clock.
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      take: paymentPage ? paymentPage.limit + 1 : 200,
      select: {
        id: true,
        orNumber: true,
        assessmentId: true,
        amount: true,
        method: true,
        status: true,
        reference: true,
        note: true,
        paidAt: true,
        allocations: {
          where: { campusId, assessmentItem: { assessment: { campusId, studentId, student: { campusId } } } },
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

  const hasMorePayments = paymentPage ? payments.length > paymentPage.limit : false;
  const visiblePayments = paymentPage && hasMorePayments
    ? payments.slice(0, paymentPage.limit)
    : payments;

  // Assessment carries only academicYearId (no relation) — join codes in code,
  // the same way the finance list/aging/portal builders do.
  const ayIds = [...new Set(assessments.map((a) => a.academicYearId))];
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

  // The visible payment list is intentionally capped at 200 rows, but it
  // must never cap ledger arithmetic. Build fee coverage from ALL confirmed
  // allocations attached to this student's assessment items, and aggregate
  // confirmed receipts across the complete payment history.
  const studentAssessmentItemIds = new Set(
    assessments.flatMap((assessment) => assessment.items.map((item) => item.id)),
  );
  const assessmentItemIds = [...studentAssessmentItemIds];
  const [coverageRows, legacyPayments, confirmedPaymentTotals] = await Promise.all([
    tx.paymentAllocation.findMany({
      where: {
        campusId,
        assessmentItemId: { in: assessmentItemIds },
        payment: { campusId, studentId, student: { campusId }, status: PaymentStatus.CONFIRMED },
        assessmentItem: { assessment: { campusId, studentId, student: { campusId } } },
      },
      select: {
        assessmentItemId: true,
        amount: true,
        payment: { select: { status: true } },
      },
    }),
    tx.payment.findMany({
      where: {
        campusId,
        studentId,
        student: { campusId },
        status: PaymentStatus.CONFIRMED,
        OR: [
          { assessmentId: { in: assessments.map((assessment) => assessment.id) } },
          { assessmentId: null },
        ],
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        assessmentId: true,
        amount: true,
        paidAt: true,
        allocations: {
          where: { campusId, assessmentItem: { assessment: { campusId, studentId, student: { campusId } } } },
          select: { amount: true, assessmentItem: { select: { assessment: { select: { studentId: true } } } } },
        },
      },
    }),
    tx.payment.aggregate({
      where: {
        campusId,
        studentId,
        student: { campusId },
        status: PaymentStatus.CONFIRMED,
        OR: [{ assessmentId: null }, { assessment: { campusId, studentId, student: { campusId } } }],
      },
      _sum: { amount: true },
    }),
  ]);

  const confirmedCoverage = effectiveCoverageByItem(
    coverageRows.map((allocation) => ({
      assessmentItemId: allocation.assessmentItemId,
      amount: allocation.amount,
      paymentStatus: allocation.payment.status,
    })),
  );
  const statementItems = assessments.flatMap((assessment) =>
    assessment.items.map((item) => ({
      id: item.id,
      assessmentId: assessment.id,
      name: item.name,
      amount: item.amount,
    })),
  );
  const legacyAttribution = applyLegacyPaymentsToStatementItems(
    statementItems,
    confirmedCoverage,
    legacyPayments.map((payment) => ({
      id: payment.id,
      assessmentId: payment.assessmentId,
      amount: remainingPaymentCredit(payment.amount, ownedAllocationAmounts(payment.allocations, studentId)),
      paidAt: payment.paidAt,
    })).filter((payment) => payment.amount > ALLOCATION_EPSILON),
  );
  const covered = legacyAttribution.coverage;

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

  const statementPayments: StatementPayment[] = visiblePayments.map((p) => {
    // A malformed/legacy allocation must not leak another student's fee item
    // into this statement or reduce this student's credit/outstanding totals.
    const studentAllocations = allocationsForStudentAssessmentItems(
      p.allocations,
      studentAssessmentItemIds,
    );
    const displayedAllocations = [
      ...studentAllocations.map((allocation) => ({
        assessmentItemId: allocation.assessmentItemId,
        itemName: allocation.assessmentItem.name,
        amount: allocation.amount,
      })),
      ...(legacyAttribution.allocationsByPayment.get(p.id) ?? []),
    ];
    const applied = round2(displayedAllocations.reduce((s, a) => s + a.amount, 0));
    return {
      id: p.id,
      orNumber: p.orNumber,
      amount: p.amount,
      method: p.method,
      status: p.status,
      reference: p.reference,
      note: p.note,
      paidAt: p.paidAt.toISOString(),
      allocations: displayedAllocations.map((a) => ({
        assessmentItemId: a.assessmentItemId,
        itemName: 'assessmentItem' in a ? a.assessmentItem.name : a.itemName,
        amount: a.amount,
      })),
      unallocated: statementUnallocatedCredit(p.status, p.amount, displayedAllocations.map((allocation) => allocation.amount)),
    };
  });

  const totalAssessed = round2(items.reduce((s, i) => s + i.amount, 0));
  const totalAllocated = round2(items.reduce((s, i) => s + i.allocatedConfirmed, 0));
  // This aggregate covers the entire ledger, not only the latest 200
  // payment rows returned for display.
  const totalPaidConfirmed = round2(confirmedPaymentTotals._sum.amount ?? 0);
  const totalOutstanding = round2(items.reduce((s, i) => s + i.outstanding, 0));

  return {
    student: {
      id: student.id,
      lrn: student.lrn,
      firstName: student.person.firstName,
      lastName: student.person.lastName,
    },
    items,
    payments: statementPayments,
    ...(paymentPage
      ? {
          paymentPage: {
            limit: paymentPage.limit,
            hasMore: hasMorePayments,
            nextCursor: hasMorePayments && visiblePayments.length
              ? {
                  paidAt: visiblePayments[visiblePayments.length - 1].paidAt.toISOString(),
                  id: visiblePayments[visiblePayments.length - 1].id,
                }
              : null,
          },
        }
      : {}),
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
  campusId: string,
  caller: { sub: string; role: string },
): Promise<void> {
  if (caller.role === Role.STUDENT) {
    const [own] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT s."id"
      FROM "Student" s
      WHERE s."id" = ${studentId}
        AND s."userId" = ${caller.sub}
        AND s."campusId" = ${campusId}
      FOR KEY SHARE OF s`;
    if (!own) throw new ForbiddenException('You can only view your own statement.');
    return;
  }
  if (caller.role === Role.PARENT) {
    // GuardianStudent has no RLS policy. Join both tenant-owned records
    // explicitly and retain a KEY SHARE lock until the statement read ends,
    // preventing a concurrent unlink from racing the authorization check.
    const [link] = await tx.$queryRaw<Array<{ studentId: string }>>`
      SELECT gs."studentId"
      FROM "GuardianStudent" gs
      INNER JOIN "Guardian" g ON g."id" = gs."guardianId"
      INNER JOIN "Student" s ON s."id" = gs."studentId"
      WHERE gs."studentId" = ${studentId}
        AND g."userId" = ${caller.sub}
        AND g."campusId" = ${campusId}
        AND s."campusId" = ${campusId}
      FOR KEY SHARE OF gs, g, s`;
    if (!link) throw new ForbiddenException('This student is not linked to your guardian account.');
    return;
  }
  // FINANCE_ROLES (ACCOUNTING / CAMPUS_ADMIN / SUPER_ADMIN) — campus-scoped by
  // RLS; @Roles already kept everyone else out.
}
