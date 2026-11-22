import { PaymentStatus, Prisma } from '@prisma/client';
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { manilaDayOf } from '../academic/academic.util';
import { computeOutstandingBalance, remainingPaymentCredit } from '../finance/finance.allocations';

/**
 * Shared tenant-scoped helpers for the community modules (portal, finance,
 * faith). Every helper that touches tenant rows expects to run INSIDE a
 * withTenant() transaction so PostgreSQL RLS applies.
 */

export interface AuditActor {
  sub: string;
  name?: string;
}

/** Writes an audit entry inside the current transaction with event-time organization scope. */
export async function audit(
  tx: Prisma.TransactionClient,
  campusId: string | null,
  actor: AuditActor,
  action: string,
  entity: string,
  entityId?: string,
  meta?: Record<string, unknown>,
): Promise<void> {
  // Snapshot the organization while the campus/actor row is locked. A later
  // campus transfer or HR reassignment must not rewrite the event's owner.
  const organizationRows = campusId
    ? await tx.$queryRaw<Array<{ organizationId: string }>>`
        SELECT "organizationId" FROM "Campus" WHERE "id" = ${campusId} FOR SHARE
      `
    : await tx.$queryRaw<Array<{ organizationId: string | null }>>`
        SELECT "organizationId" FROM "User" WHERE "id" = ${actor.sub} FOR SHARE
      `;
  if (!organizationRows.length) {
    throw new ForbiddenException(
      campusId ? 'Audit campus no longer exists.' : 'Audit actor no longer exists.',
    );
  }

  await tx.auditLog.create({
    data: {
      campusId,
      organizationId: organizationRows[0].organizationId,
      userId: actor.sub,
      actorName: actor.name ?? actor.sub,
      action,
      entity,
      entityId,
      meta: (meta ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}

/**
 * Serialises OR-number minting for one campus, inside the caller's transaction.
 *
 * `nextOrNumber` is a read-then-mint ("one past the max"), so two payments
 * created concurrently both read the same max and mint the SAME number —
 * Payment.orNumber is @unique, so the loser dies with a P2002 *inside* its
 * transaction and the caller gets a raw 500. A transaction-scoped advisory lock
 * (auto-released at commit/rollback, no cleanup, invisible to RLS) makes the
 * mint region exclusive per campus; at school-scale payment volume it never
 * contends in practice.
 */
export async function lockOrSeries(
  tx: Prisma.TransactionClient,
  campusId: string,
): Promise<void> {
  // `IS NOT NULL` turns the lock function's void result into a boolean column —
  // Prisma's $queryRaw cannot deserialize a bare void column.
  await tx.$queryRaw`SELECT (pg_advisory_xact_lock(hashtextextended(${`aass:or:${campusId}`}, 0)) IS NOT NULL) AS locked`;
}

/**
 * Serialises money movement for one student, inside the caller's transaction.
 *
 * Every balance check is "read what has settled, then write a settlement" — a
 * check-then-act that two concurrent requests can both pass (READ COMMITTED
 * sees neither's uncommitted write), settling more than the student owes.
 * Taking this lock before the outstandingBalance() read makes the read and the
 * write one serialised unit per student.
 */
export async function lockStudentLedger(
  tx: Prisma.TransactionClient,
  studentId: string,
): Promise<void> {
  // Same void-column workaround as lockOrSeries.
  await tx.$queryRaw`SELECT (pg_advisory_xact_lock(hashtextextended(${`aass:pay:${studentId}`}, 0)) IS NOT NULL) AS locked`;
}

/**
 * Next Official Receipt number: 'YYYY-NNNN' series per campus — one past the
 * max numeric suffix of the campus's orNumbers, zero-padded to 4 digits
 * (seed series 2026-0001..3 continues as 2026-0004). Must run inside
 * withTenant so the campus scope (and RLS) applies. Callers take lockOrSeries
 * first — see that comment for why the lock is load-bearing.
 */
export async function nextOrNumber(
  tx: Prisma.TransactionClient,
  campusId: string,
): Promise<string> {
  // OR series years follow the Manila calendar, not the host clock — a receipt
  // minted at Manila 00:00–08:00 on a UTC host must still carry the new year.
  const year = manilaDayOf(new Date()).getUTCFullYear();
  const prefix = `${year}-`;
  const rows = await tx.payment.findMany({
    where: { campusId, orNumber: { startsWith: prefix } },
    select: { orNumber: true },
  });
  let max = 0;
  for (const row of rows) {
    const n = Number.parseInt(row.orNumber.slice(prefix.length), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

/** Mock gateway reference for portal-initiated (GCash/Maya) payments. */
export function mockReference(): string {
  return `MOCK-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

/**
 * Whether the portal's GCash/Maya flow may run at all.
 *
 * It is a DEMO: it mints a MOCK- reference, moves no money, and lets the payer
 * confirm their own payment. On a demo host that is the whole point; on a real
 * one it would let a student settle a genuine balance for free, because a
 * CONFIRMED payment is exactly what reduces what they owe. So it is enabled only
 * when asked for explicitly — off by default in production, on elsewhere — and
 * the endpoints refuse to serve rather than quietly fake a payment.
 *
 * Real integration replaces this with a provider webhook; until then the gate is
 * what keeps the demo from shipping.
 */
export function mockGatewayEnabled(): boolean {
  const flag = process.env.PAYMENTS_MOCK?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

export function assertMockGatewayEnabled(): void {
  if (mockGatewayEnabled()) return;
  throw new ServiceUnavailableException(
    'No payment gateway is configured on this deployment, so portal payments are ' +
      'disabled. Record the payment through the finance module instead.',
  );
}

/** Round to centavos — money should never carry float noise into a comparison. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Slack for a payment that is exactly the balance once rounded. */
export const MONEY_EPSILON = 0.005;

/**
 * What the student still owes, reconciled fee-line by fee-line exactly like
 * the student statement. Only CONFIRMED payments count; legacy receipts are
 * attributed FIFO, and unlinked account credits apply only account-wide.
 * Scoped to one assessment when named, otherwise to the whole student account.
 */
export async function outstandingBalance(
  tx: Prisma.TransactionClient,
  studentId: string,
  assessmentId?: string | null,
): Promise<number> {
  const assessments = await tx.assessment.findMany({
    where: assessmentId ? { id: assessmentId, studentId } : { studentId },
    // Keep account-wide FIFO identical to statements and payment allocation.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      items: { orderBy: { id: 'asc' }, select: { id: true, name: true, amount: true } },
    },
  });
  const assessmentIds = assessments.map((assessment) => assessment.id);
  const assessmentItemIds = assessments.flatMap((assessment) =>
    assessment.items.map((item) => item.id),
  );

  const [allocations, legacyPayments] = await Promise.all([
    tx.paymentAllocation.findMany({
      where: {
        assessmentItemId: { in: assessmentItemIds },
        payment: { studentId, status: PaymentStatus.CONFIRMED },
      },
      select: { assessmentItemId: true, amount: true },
    }),
    tx.payment.findMany({
      where: {
        studentId,
        status: PaymentStatus.CONFIRMED,
        ...(assessmentId
          ? { assessmentId }
          : { OR: [{ assessmentId: { in: assessmentIds } }, { assessmentId: null }] }),
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
      select: { id: true, assessmentId: true, amount: true, paidAt: true, allocations: { select: { amount: true } } },
    }),
  ]);

  return computeOutstandingBalance(
    assessments,
    allocations.map((allocation) => ({
      assessmentItemId: allocation.assessmentItemId,
      amount: allocation.amount,
      paymentStatus: PaymentStatus.CONFIRMED,
    })),
    legacyPayments.map((payment) => ({
      id: payment.id,
      assessmentId: payment.assessmentId,
      amount: remainingPaymentCredit(payment.amount, payment.allocations.map((row) => row.amount)),
      paidAt: payment.paidAt,
    })),
    assessmentId,
  );
}

/** Parse a YYYY-MM-DD string as a local-timezone Date, or throw. */
export function parseDay(value: string, endOfDay = false): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError('Invalid date — expected YYYY-MM-DD');
  }
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00'}`);
}

/** Parse an arbitrary date-ish string, throwing a clean error when invalid. */
export function parseDate(value: string): Date {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new TypeError('Invalid date value');
  }
  return d;
}
