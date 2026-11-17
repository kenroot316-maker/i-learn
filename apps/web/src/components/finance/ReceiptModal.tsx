'use client';

import { Badge, Button, Modal } from '@/components/ui';
import { formatDateTime, formatPeso } from '@/lib/format';
import { useSession } from '@/lib/session';
import { methodLabel } from '@/components/finance/status';
import { paymentLabel, paymentTone } from '@/components/student/status';
import type { PaymentAllocationLine } from '@/components/finance/types';

export interface ReceiptItem {
  name: string;
  amount: number;
}

export interface ReceiptPayment {
  orNumber: string;
  amount: number;
  method: string;
  status: string;
  reference: string | null;
  note: string | null;
  paidAt: string;
  /** Void stamp fields (H5) — present only on a voided receipt. */
  voidedByName?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
}

/**
 * Official receipt (H5). The card is the page's `.print-area`: the embedded
 * print CSS hides the app shell and lifts ONLY this card onto the sheet —
 * `window.print()` on a modal used to print the whole console behind it.
 * Same mechanics as the registrar ReportsPanel (`#sf-print`), just class-named.
 */
export function ReceiptModal({
  open,
  onClose,
  payment,
  studentName,
  receivedByName,
  items,
  allocations,
  unallocated,
}: {
  open: boolean;
  onClose: () => void;
  payment: ReceiptPayment | null;
  studentName?: string;
  receivedByName?: string | null;
  items?: ReceiptItem[] | null;
  /** Auto-allocation (v2.1) — how this receipt's money was applied per fee line. */
  allocations?: PaymentAllocationLine[] | null;
  /** Confirmed money left after the last fee line — printed as credit. */
  unallocated?: number | null;
}) {
  const { activeCampus } = useSession();
  if (!payment) return null;
  const isMock = (payment.note ?? '').toLowerCase().includes('demo gateway');
  const isVoided = payment.status === 'VOIDED';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Official receipt"
      footer={
        <>
          <Button variant="secondary" onClick={() => window.print()}>
            Print
          </Button>
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .print-area, .print-area * { visibility: visible !important; }
          /* Unlike the registrar forms (page content), this receipt lives in a
             fixed overlay whose panel is capped to the viewport — fixed boxes
             never paginate, so a long receipt would be cut after one screen.
             Flatten the modal shell while a receipt is on the page so the
             absolutely-lifted card anchors to the sheet itself. */
          body:has(.print-area) div.fixed {
            position: static !important;
            overflow: visible !important;
          }
          /* :not(.print-area) — the receipt card itself carries the relative
             class and must keep it: the lift below is position:absolute on
             that box. */
          body:has(.print-area) div.relative:not(.print-area) {
            position: static !important;
            min-height: 0 !important;
            padding: 0 !important;
          }
          body:has(.print-area) [role='dialog'] {
            max-height: none !important;
            box-shadow: none !important;
          }
          .print-area {
            position: absolute !important;
            left: 0; top: 0; width: 100%;
            margin: 0 !important;
            box-shadow: none !important;
          }
          @page { size: portrait; margin: 12mm; }
        }
      `}</style>

      <div className="print-area relative rounded-xl border border-hairline bg-white">
        {isVoided && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <div className="-rotate-12 rounded-lg border-4 border-danger/60 px-10 py-3">
              <span className="text-[44px] font-bold uppercase leading-none tracking-[0.35em] text-danger/60">
                Void
              </span>
            </div>
          </div>
        )}

        <div className="border-b border-hairline px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[13px] text-ink-2">{activeCampus?.name ?? 'I-LEARN Campus'}</p>
              <p className="mt-0.5 text-[17px] font-semibold tracking-tight text-ink">
                Official Receipt
              </p>
            </div>
            <div className="text-right">
              <p className="text-[12px] text-ink-2">OR number</p>
              <p className="text-[17px] font-semibold tracking-tight tabular-nums text-ink">
                {payment.orNumber}
              </p>
            </div>
          </div>
        </div>

        <dl className="divide-y divide-hairline px-5">
          <Row label="Date" value={formatDateTime(payment.paidAt)} />
          <Row label="Received from" value={studentName ?? '—'} />
          <Row label="Method" value={methodLabel(payment.method)} />
          <Row label="Reference" value={payment.reference ?? '—'} />
          {receivedByName && <Row label="Received by" value={receivedByName} />}
        </dl>

        {items && items.length > 0 && (
          <div className="border-t border-hairline px-5 py-3">
            <p className="pb-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
              Fee items on this charge
            </p>
            <ul className="divide-y divide-hairline">
              {items.map((item, index) => (
                <li key={`${item.name}-${index}`} className="flex items-center justify-between gap-4 py-1.5">
                  <span className="min-w-0 truncate text-[13px] text-ink">{item.name}</span>
                  <span className="shrink-0 text-[13px] tabular-nums text-ink-2">
                    {formatPeso(item.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Auto-allocation (v2.1): the receipt answers "where did my ₱ go?" —
            each fee line this payment was applied to, FIFO, plus any credit
            left when the amount outran the balance. Rows stay on voided
            receipts (audit trail); the VOID stamp above governs. */}
        {allocations && allocations.length > 0 && (
          <div className="border-t border-hairline px-5 py-3">
            <p className="pb-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">
              Applied to fees
            </p>
            <ul className="divide-y divide-hairline">
              {allocations.map((a) => (
                <li key={a.assessmentItemId} className="flex items-center justify-between gap-4 py-1.5">
                  <span className="min-w-0 truncate text-[13px] text-ink">{a.itemName}</span>
                  <span className="shrink-0 text-[13px] tabular-nums text-ink">
                    {formatPeso(a.amount)}
                  </span>
                </li>
              ))}
              {(unallocated ?? 0) > 0.005 && (
                <li className="flex items-center justify-between gap-4 py-1.5">
                  <span className="min-w-0 truncate text-[13px] font-medium text-ink">
                    Credit / advance
                  </span>
                  <span className="shrink-0 text-[13px] font-medium tabular-nums text-ink">
                    {formatPeso(unallocated ?? 0)}
                  </span>
                </li>
              )}
            </ul>
          </div>
        )}

        <dl className="divide-y divide-hairline px-5">
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-[13px] text-ink-2">Amount paid</dt>
            <dd className="text-[20px] font-semibold tracking-tight tabular-nums text-ink">
              {formatPeso(payment.amount)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-[13px] text-ink-2">Status</dt>
            <dd>
              <Badge tone={paymentTone(payment.status)}>{paymentLabel(payment.status)}</Badge>
            </dd>
          </div>
        </dl>

        {isVoided && (
          <div className="border-t border-danger/25 bg-danger/5 px-5 py-3">
            <p className="text-[12px] font-medium uppercase tracking-wide text-danger">
              This receipt is voided — it no longer counts as collected money
            </p>
            {payment.voidReason && (
              <p className="mt-1 text-[12px] text-ink-2">Reason: {payment.voidReason}</p>
            )}
            <p className="mt-0.5 text-[12px] text-ink-3">
              {[
                payment.voidedByName ? `by ${payment.voidedByName}` : null,
                payment.voidedAt ? `on ${formatDateTime(payment.voidedAt)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        )}

        {(payment.note || isMock) && !isVoided && (
          <div className="border-t border-hairline px-5 py-3">
            <p className="text-[12px] text-ink-3">{payment.note}</p>
            {isMock && (
              <p className="mt-1 text-[12px] text-warning">
                Simulated payment — demo gateway, not a real transaction.
              </p>
            )}
          </div>
        )}

        <div className="flex items-end justify-between gap-6 border-t border-hairline px-5 pb-5 pt-8">
          <div className="w-44">
            <div className="border-t border-ink/30 pt-1">
              <p className="text-[11px] uppercase tracking-wide text-ink-3">Received by</p>
              <p className="text-[13px] font-medium text-ink">{receivedByName ?? '—'}</p>
            </div>
          </div>
          <div className="w-44">
            <div className="border-t border-ink/30 pt-1">
              <p className="text-[11px] uppercase tracking-wide text-ink-3">Signature</p>
              <p className="text-[11px] text-ink-3">Over printed name</p>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="text-[14px] font-medium tabular-nums text-ink">{value}</dd>
    </div>
  );
}
