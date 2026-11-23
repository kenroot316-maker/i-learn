import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';

/**
 * Pure finance rules — the void/reissue state machine (H5) and the bulk
 * assessment target resolution (H6), kept free of Prisma so the unit specs can
 * pin them without a database. The controller calls these exact functions, so
 * what the specs prove is what production runs.
 */

/** Round to centavos — money never carries float noise into a comparison. */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}


/** Ignore malformed refund events whose student differs from the original receipt owner. */
export function filterOwnedRefunds<T extends { studentId: string; payment: { studentId: string } }>(refunds: T[]): T[] {
  return refunds.filter((refund) => refund.studentId === refund.payment.studentId);
}

/** Gross receipt and refund cash events are reported on their own business dates. */
export function summarizeCollectionsCash(
  receipts: Array<{ amount: number; method: string }>,
  refunds: Array<{ amount: number }>,
): {
  grossAmount: number;
  refundedAmount: number;
  netAmount: number;
  receiptCount: number;
  refundCount: number;
  byMethod: Record<string, number>;
} {
  const byMethod: Record<string, number> = {};
  for (const receipt of receipts) {
    byMethod[receipt.method] = round2((byMethod[receipt.method] ?? 0) + receipt.amount);
  }
  const grossAmount = round2(receipts.reduce((sum, receipt) => sum + receipt.amount, 0));
  const refundedAmount = round2(refunds.reduce((sum, refund) => sum + refund.amount, 0));
  return {
    grossAmount,
    refundedAmount,
    netAmount: round2(grossAmount - refundedAmount),
    receiptCount: receipts.length,
    refundCount: refunds.length,
    byMethod,
  };
}

/** Net cash by tender method: refunds reduce the method used by the original receipt. */
export function summarizeCollectionsByMethod(
  receipts: Array<{ amount: number; method: string }>,
  refunds: Array<{ amount: number; method: string }>,
): { grossByMethod: Record<string, number>; refundedByMethod: Record<string, number>; netByMethod: Record<string, number> } {
  const grossByMethod: Record<string, number> = {};
  const refundedByMethod: Record<string, number> = {};
  for (const receipt of receipts) {
    grossByMethod[receipt.method] = round2((grossByMethod[receipt.method] ?? 0) + receipt.amount);
  }
  for (const refund of refunds) {
    refundedByMethod[refund.method] = round2((refundedByMethod[refund.method] ?? 0) + refund.amount);
  }
  const netByMethod: Record<string, number> = { ...grossByMethod };
  for (const [method, amount] of Object.entries(refundedByMethod)) {
    netByMethod[method] = round2((netByMethod[method] ?? 0) - amount);
  }
  return { grossByMethod, refundedByMethod, netByMethod };
}

/**
 * Only CONFIRMED payments can be voided: PENDING money never settled (cancel
 * by refusing it), REFUNDED already handed back, VOIDED already voided.
 * Everything else is a 409 — the receipt exists but its money is not live.
 */
export function assertVoidable(status: PaymentStatus): void {
  if (status === PaymentStatus.CONFIRMED) return;
  throw new ConflictException(
    `Only confirmed payments can be voided — this one is ${status.toLowerCase()}.`,
  );
}

/**
 * A replacement receipt is a re-cut of the same student's tender, not a
 * mechanism for transferring a voided payment to another learner's ledger.
 */
export function assertReissueScope(
  original: { studentId: string; assessmentId: string | null },
  replacement: { studentId: string; assessmentId: string | null },
): void {
  if (original.studentId !== replacement.studentId) {
    throw new ConflictException(
      'A replacement receipt must remain on the original student account.',
    );
  }
  if (original.assessmentId !== replacement.assessmentId) {
    throw new ConflictException(
      'A replacement receipt must retain the original assessment scope.',
    );
  }
}

/**
 * The settled money behind a balance: ONLY CONFIRMED counts. PENDING is not
 * money yet, REFUNDED was handed back, and VOIDED was cancelled before it ever
 * counted — the same arithmetic as outstandingBalance() in tenant-helpers, so a
 * voided OR instantly stops reducing what the student owes. This is the shared
 * sum behind the aging report's "paid" column.
 */
export function settledTotal(rows: Array<{ amount: number; status: PaymentStatus }>): number {
  return round2(
    rows.reduce((sum, row) => (row.status === PaymentStatus.CONFIRMED ? sum + row.amount : sum), 0),
  );
}

/**
 * Bulk assessment targets (H6): the enrolled students who do NOT yet have an
 * assessment for the academic year. Existing assessments are skipped — never
 * duplicated (Assessment is @@unique([studentId, academicYearId]), so a second
 * create would explode mid-loop and strand the whole batch). Duplicate ids in
 * the enrollment list collapse: a student must never be charged twice in one run.
 */
export function pickBulkTargets(
  enrolledStudentIds: string[],
  existingStudentIds: string[],
): { targets: string[]; skipped: number } {
  const existing = new Set(existingStudentIds);
  const seen = new Set<string>();
  const targets: string[] = [];
  let skipped = 0;
  for (const studentId of enrolledStudentIds) {
    if (seen.has(studentId)) continue;
    seen.add(studentId);
    if (existing.has(studentId)) skipped += 1;
    else targets.push(studentId);
  }
  return { targets, skipped };
}

/** A bulk run may not sweep the whole campus unbounded — hard cap, 400 past it. */
export const BULK_ASSESSMENT_CAP = 500;

export function assertBulkCap(count: number, cap: number = BULK_ASSESSMENT_CAP): void {
  if (count > cap) {
    throw new BadRequestException(
      `This bulk assessment would target ${count} students — the limit is ${cap}. ` +
        'Narrow the scope (a section instead of a grade level) or run it in batches.',
    );
  }
}

/**
 * Scope-conditional field validation for the bulk endpoint: SECTION needs a
 * sectionId, GRADE_LEVEL needs a gradeLevel, and neither accepts the other's
 * field (a typo'd payload must not silently resolve to the wrong students).
 */
export function assertBulkScopeFields(scope: string, sectionId?: string, gradeLevel?: string): void {
  if (scope === 'SECTION') {
    if (!sectionId) throw new BadRequestException('sectionId is required when scope is SECTION.');
    if (gradeLevel) {
      throw new BadRequestException('gradeLevel only applies when scope is GRADE_LEVEL.');
    }
    return;
  }
  if (scope === 'GRADE_LEVEL') {
    if (!gradeLevel) {
      throw new BadRequestException('gradeLevel is required when scope is GRADE_LEVEL.');
    }
    if (sectionId) {
      throw new BadRequestException('sectionId only applies when scope is SECTION.');
    }
    return;
  }
  throw new BadRequestException('scope must be SECTION or GRADE_LEVEL.');
}


/**
 * Descending (paidAt, id) keyset cursor. The strict tuple comparison prevents
 * duplicate or skipped rows when several receipts share the same timestamp.
 */
export function paymentHistoryCursorFilter(cursorPaidAt: Date, cursorId: string): {
  OR: Array<{ paidAt: { lt: Date } } | { paidAt: Date; id: { lt: string } }>;
} {
  return {
    OR: [
      { paidAt: { lt: cursorPaidAt } },
      { paidAt: cursorPaidAt, id: { lt: cursorId } },
    ],
  };
}


/** Reject impossible calendar dates instead of allowing JavaScript date rollover. */
export function assertFinanceCalendarDay(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('Date must be a valid calendar day in YYYY-MM-DD format.');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Date must be a valid calendar day in YYYY-MM-DD format.');
  }
}


/** Only allocations against the paying student's own assessment reduce receipt credit. */
export function ownedAllocationAmounts<T extends { amount: number; assessmentItem: { assessment: { studentId: string } } }>(
  allocations: T[],
  paymentStudentId: string,
): number[] {
  return allocations
    .filter((allocation) => allocation.assessmentItem.assessment.studentId === paymentStudentId)
    .map((allocation) => allocation.amount);
}
