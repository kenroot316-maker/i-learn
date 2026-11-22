'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  IconButton,
  Input,
  Menu,
  Modal,
  Select,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
  TableWrap,
  Textarea,
} from '@/components/ui';
import { formatDate, formatPeso } from '@/lib/format';
import { api, apiText, downloadText } from '@/lib/api';
import { methodLabel, methodTone, orLabel } from '@/components/finance/status';
import { paymentLabel, paymentTone } from '@/components/student/status';
import { RecordPaymentModal, type ReissueContext } from '@/components/finance/RecordPaymentModal';
import { ReceiptModal, type ReceiptPayment } from '@/components/finance/ReceiptModal';
import type { AdminPayment, PaymentAllocationLine } from '@/components/finance/types';

const STATUSES = ['PENDING', 'CONFIRMED', 'REFUNDED', 'VOIDED'] as const;
const METHODS = ['CASH', 'GCASH', 'MAYA', 'BANK_TRANSFER'] as const;

/** "₱5,000 → Tuition ₱3,000 · Misc ₱2,000" — the receipt's allocation summary. */
function allocationSummary(
  amount: number,
  allocations: PaymentAllocationLine[] | undefined,
  withPeso = true,
): string | null {
  if (!allocations?.length) return null;
  const parts = allocations.map((a) => `${a.itemName} ${withPeso ? formatPeso(a.amount) : a.amount}`);
  const applied = allocations.reduce((s, a) => s + a.amount, 0);
  const credit = Math.round((amount - applied) * 100) / 100;
  if (credit > 0.005) parts.push(`Credit ${formatPeso(credit)}`);
  return parts.join(' · ');
}

interface PaymentHistoryPage {
  items: AdminPayment[];
  page: { limit: number; hasMore: boolean; nextCursor: { paidAt: string; id: string } | null };
}

export default function FinancePaymentsPage() {
  const [history, setHistory] = useState<AdminPayment[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<PaymentHistoryPage['page']['nextCursor']>(null);
  const [hasMore, setHasMore] = useState(false);
  const [historyReload, setHistoryReload] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const reloadHistory = useCallback(() => setHistoryReload((n) => n + 1), []);
  const historyGenerationRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    historyGenerationRef.current += 1;
    setLoadingMore(false);
    setNextCursor(null);
    setHasMore(false);
    if (fromDate && toDate && fromDate > toDate) {
      setHistory([]);
      setNextCursor(null);
      setHasMore(false);
      setHistoryError('The start date must be on or before the end date.');
      setHistoryLoading(false);
      return () => { cancelled = true; };
    }
    setHistoryLoading(true);
    const params = new URLSearchParams();
    params.set('limit', '50');
    if (query.trim()) params.set('search', query.trim());
    if (statusFilter) params.set('status', statusFilter);
    if (methodFilter) params.set('method', methodFilter);
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    const timer = window.setTimeout(() => {
      setHistoryLoading(true);
      setHistoryError(null);
      api<PaymentHistoryPage>(`/finance/payments/history?${params.toString()}`)
        .then((result) => {
          if (cancelled) return;
          setHistory(result.items);
          setNextCursor(result.page.nextCursor);
          setHasMore(result.page.hasMore);
        })
        .catch((e) => { if (!cancelled) setHistoryError((e as Error).message); })
        .finally(() => { if (!cancelled) setHistoryLoading(false); });
    }, query.trim() ? 250 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, statusFilter, methodFilter, fromDate, toDate, historyReload]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const generation = historyGenerationRef.current;
    setLoadingMore(true);
    setHistoryError(null);
    const params = new URLSearchParams({ limit: '50', cursorPaidAt: nextCursor.paidAt, cursorId: nextCursor.id });
    if (query.trim()) params.set('search', query.trim());
    if (statusFilter) params.set('status', statusFilter);
    if (methodFilter) params.set('method', methodFilter);
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    try {
      const result = await api<PaymentHistoryPage>(`/finance/payments/history?${params.toString()}`);
      if (generation !== historyGenerationRef.current) return;
      setHistory((current) => [...current, ...result.items]);
      setNextCursor(result.page.nextCursor);
      setHasMore(result.page.hasMore);
    } catch (e) {
      if (generation === historyGenerationRef.current) {
        setHistoryError((e as Error).message);
      }
    } finally {
      if (generation === historyGenerationRef.current) {
        setLoadingMore(false);
      }
    }
  }
  async function exportAllMatchingPayments() {
    if (exportLoading) return;
    if (fromDate && toDate && fromDate > toDate) {
      setError('The start date must be on or before the end date.');
      return;
    }
    setExportLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (query.trim()) params.set('search', query.trim());
    if (statusFilter) params.set('status', statusFilter);
    if (methodFilter) params.set('method', methodFilter);
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    try {
      const csv = await apiText(`/finance/payments/history.csv?${params.toString()}`);
      downloadText(`payment-history-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExportLoading(false);
    }
  }

  const [recordOpen, setRecordOpen] = useState(false);
  const [reissue, setReissue] = useState<ReissueContext | null>(null);
  const [receipt, setReceipt] = useState<{
    payment: ReceiptPayment;
    studentName: string;
    receivedByName?: string | null;
    items?: { name: string; amount: number }[] | null;
    allocations?: PaymentAllocationLine[] | null;
    unallocated?: number | null;
  } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refund, setRefund] = useState<AdminPayment | null>(null);
  const [refundNote, setRefundNote] = useState('');
  const [voiding, setVoiding] = useState<AdminPayment | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [offerReplacement, setOfferReplacement] = useState<AdminPayment | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Payment mutations are serialized across rows so one request cannot clear
  // another row's busy indicator or overlap a conflicting receipt operation.
  const mutationInFlightRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => history, [history]);
  const hasActiveFilters = Boolean(
    query.trim() || statusFilter || methodFilter || fromDate || toDate,
  );

  function openReplacementOffer(p: AdminPayment) {
    setOfferReplacement(p);
  }

  function startReplacement(p: AdminPayment) {
    setOfferReplacement(null);
    setReissue({
      paymentId: p.id,
      orNumber: p.orNumber,
      studentId: p.student.id,
      assessmentId: p.assessment?.id ?? null,
      amount: p.amount,
    });
    setRecordOpen(true);
  }

  async function confirmPayment(p: AdminPayment) {
    if (mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    setBusyId(p.id);
    setError(null);
    try {
      await api(`/finance/payments/${p.id}/confirm`, { method: 'POST' });
      reloadHistory();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusyId(null);
    }
  }

  async function submitRefund() {
    if (!refund || mutationInFlightRef.current) return;
    if (!refundNote.trim()) {
      setError('A refund note is required.');
      return;
    }
    mutationInFlightRef.current = true;
    setBusyId(refund.id);
    setError(null);
    try {
      await api(`/finance/payments/${refund.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ note: refundNote.trim() }),
      });
      setRefund(null);
      setRefundNote('');
      reloadHistory();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusyId(null);
    }
  }

  async function submitVoid() {
    if (!voiding || mutationInFlightRef.current) return;
    if (!voidReason.trim()) {
      setError('A void reason is required.');
      return;
    }
    mutationInFlightRef.current = true;
    setBusyId(voiding.id);
    setError(null);
    try {
      await api(`/finance/payments/${voiding.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason.trim() }),
      });
      const voided = voiding;
      setVoiding(null);
      setVoidReason('');
      reloadHistory();
      // H5: right after voiding, offer to re-cut the OR as a replacement.
      openReplacementOffer(voided);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Payments"
        sub="Record collections, confirm pending, issue refunds, and void receipts"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={exportAllMatchingPayments} loading={exportLoading} disabled={exportLoading}>
              <Icon name="download" className="h-4 w-4" /> Export all matching
            </Button>
            <Button onClick={() => { setReissue(null); setRecordOpen(true); }}>Record payment</Button>
          </div>
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {historyError && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{historyError}</ErrorNote>
          <RetryButton onClick={reloadHistory} loading={historyLoading} />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, OR or reference"
          className="max-w-xs"
        />
        <Input
          type="date"
          aria-label="Payments from date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="w-[155px]"
        />
        <Input
          type="date"
          aria-label="Payments to date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="w-[155px]"
        />
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="max-w-[170px]"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {paymentLabel(s)}
            </option>
          ))}
        </Select>
        <Select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="max-w-[170px]"
        >
          <option value="">All methods</option>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {methodLabel(m)}
            </option>
          ))}
        </Select>
      </div>

      {historyLoading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : historyError && !rows.length ? null : rows.length ? (
        <>
          <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH className="w-8" />
                <TH>OR number</TH>
                <TH>Date</TH>
                <TH>Student</TH>
                <TH>Method</TH>
                <TH>Reference</TH>
                <TH align="right">Amount</TH>
                <TH>Status</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((p) => {
                const summary = allocationSummary(p.amount, p.allocations);
                const expanded = expandedId === p.id;
                return (
                  <Fragment key={p.id}>
                    <TR>
                      <TD>
                        {summary ? (
                          <IconButton
                            icon="chevronDown"
                            label={expanded ? 'Hide allocation breakdown' : 'Show allocation breakdown'}
                            aria-expanded={expanded}
                            onClick={() => setExpandedId(expanded ? null : p.id)}
                            className={`h-7 w-7 ${expanded ? 'rotate-180' : ''}`}
                          />
                        ) : null}
                      </TD>
                      <TD className="font-medium tabular-nums">{p.orNumber}</TD>
                      <TD className="whitespace-nowrap tabular-nums">{formatDate(p.paidAt)}</TD>
                      <TD>
                        {p.student.person.lastName}, {p.student.person.firstName}
                      </TD>
                      <TD>
                        <Badge tone={methodTone(p.method)}>{methodLabel(p.method)}</Badge>
                      </TD>
                      <TD className="tabular-nums text-ink-2">{p.reference ?? '—'}</TD>
                      <TD align="right" className={p.status === 'VOIDED' ? 'text-ink-3 line-through' : ''}>
                        {formatPeso(p.amount)}
                      </TD>
                      <TD>
                        <Badge tone={paymentTone(p.status)}>{paymentLabel(p.status)}</Badge>
                      </TD>
                  <TD align="right" className="w-12">
                    <Menu
                      items={[
                        {
                          label: 'View receipt',
                          icon: 'docText',
                          onSelect: () =>
                            setReceipt({
                              payment: p,
                              studentName: `${p.student.person.firstName} ${p.student.person.lastName}`,
                              receivedByName: p.receivedBy?.name ?? null,
                              items: p.assessment?.items ?? null,
                              allocations: p.allocations ?? null,
                            }),
                        },
                        ...(p.status === 'PENDING'
                          ? [
                              {
                                label: 'Confirm payment',
                                icon: 'checkCircle' as const,
                                onSelect: () => confirmPayment(p),
                              },
                            ]
                          : []),
                        ...(p.status === 'CONFIRMED'
                          ? [
                              {
                                label: 'Refund',
                                icon: 'refresh' as const,
                                danger: true,
                                onSelect: () => {
                                  setRefund(p);
                                  setRefundNote('');
                                },
                              },
                              {
                                label: 'Void receipt',
                                icon: 'x' as const,
                                danger: true,
                                onSelect: () => {
                                  setVoiding(p);
                                  setVoidReason('');
                                },
                              },
                            ]
                          : []),
                        ...(p.status === 'VOIDED'
                          ? [
                              {
                                label: 'Record replacement payment',
                                icon: 'plus' as const,
                                onSelect: () => startReplacement(p),
                              },
                            ]
                          : []),
                      ]}
                    >
                      <IconButton
                        icon="ellipsis"
                        label="Payment actions"
                        disabled={busyId !== null}
                      />
                    </Menu>
                  </TD>
                    </TR>
                    {expanded && summary && (
                      <TR className="bg-surface/50">
                        <TD />
                        <TD colSpan={8}>
                          <p className="text-[13px] font-medium text-ink">
                            {formatPeso(p.amount)} → {summary}
                          </p>
                          <p className="mt-0.5 text-[12px] text-ink-3">
                            Applied automatically when the payment was confirmed — FIFO across the
                            student&apos;s outstanding fee lines.
                            {p.status === 'VOIDED' || p.status === 'REFUNDED'
                              ? ' This receipt no longer counts toward coverage.'
                              : ''}
                          </p>
                        </TD>
                      </TR>
                    )}
                  </Fragment>
                );
              })}
            </TBody>
          </Table>
        </TableWrap>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-ink-3">
            Showing {rows.length} receipt{rows.length === 1 ? '' : 's'}{hasMore ? ' · more available' : ' · all matching receipts loaded'}
          </p>
          {hasMore && <Button variant="secondary" onClick={loadMore} loading={loadingMore} disabled={loadingMore}>Load more receipts</Button>}
        </div>
        </>
      ) : (
        <Card>
          <EmptyState
            icon="wallet"
            title={hasActiveFilters ? 'No matching payments' : 'No payments yet'}
            body={
              hasActiveFilters
                ? 'Try clearing the filters or search term.'
                : 'Record a payment to issue the next OR number for this campus.'
            }
            action={
              !hasActiveFilters ? (
                <Button onClick={() => { setReissue(null); setRecordOpen(true); }}>Record payment</Button>
              ) : undefined
            }
          />
        </Card>
      )}

      <RecordPaymentModal
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        onRecorded={(payment, studentName) => {
          setReissue(null);
          // Fresh receipt carries its auto-allocation (v2.1): "₱5,000 → Tuition
          // ₱3,000 · Misc ₱2,000" prints straight on the OR.
          setReceipt({
            payment,
            studentName,
            allocations: payment.allocations ?? null,
            unallocated: payment.unallocated ?? 0,
          });
          reloadHistory();
        }}
        reissue={reissue}
      />

      <ReceiptModal
        open={!!receipt}
        onClose={() => setReceipt(null)}
        payment={receipt?.payment ?? null}
        studentName={receipt?.studentName}
        receivedByName={receipt?.receivedByName}
        items={receipt?.items}
        allocations={receipt?.allocations}
        unallocated={receipt?.unallocated}
      />

      {/* Void — required reason, mirrors the refund modal's contract. */}
      <Modal
        open={!!voiding}
        onClose={() => setVoiding(null)}
        title="Void receipt"
        sub={voiding ? `${orLabel(voiding.orNumber)} · ${formatPeso(voiding.amount)}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setVoiding(null)} disabled={busyId === voiding?.id}>
              Cancel
            </Button>
            <Button variant="danger" onClick={submitVoid} loading={busyId === voiding?.id}>
              Void receipt
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            Voiding cancels this receipt: the OR number stays on record (never reused) but the
            amount stops counting as collected and goes back onto the student&apos;s balance. Use a
            refund instead when the money was actually handed back.
          </p>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">
              Reason <span className="text-danger">*</span>
            </label>
            <Textarea
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. Mis-keyed OR — wrong amount entered"
              required
            />
          </div>
        </div>
      </Modal>

      {/* Post-void offer — re-cut the OR as a replacement payment. */}
      <Modal
        open={!!offerReplacement}
        onClose={() => setOfferReplacement(null)}
        title="Receipt voided"
        sub={offerReplacement ? orLabel(offerReplacement.orNumber) : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOfferReplacement(null)}>
              Later
            </Button>
            <Button onClick={() => offerReplacement && startReplacement(offerReplacement)}>
              Record replacement payment
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          {offerReplacement
            ? `${orLabel(offerReplacement.orNumber)} for ${offerReplacement.student.person.firstName} ${offerReplacement.student.person.lastName} (${formatPeso(offerReplacement.amount)}) no longer counts as collected. Issue a corrected receipt now? The replacement mints the next OR number and links back to the voided one.`
            : ''}
        </p>
      </Modal>

      <Modal
        open={!!refund}
        onClose={() => setRefund(null)}
        title="Refund payment"
        sub={refund ? `${refund.orNumber} · ${formatPeso(refund.amount)}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefund(null)} disabled={busyId === refund?.id}>
              Cancel
            </Button>
            <Button variant="danger" onClick={submitRefund} loading={busyId === refund?.id}>
              Refund payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            Refunding marks this confirmed payment as refunded. The original OR stays on record for
            audit; the amount is removed from confirmed collections.
          </p>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">
              Reason <span className="text-danger">*</span>
            </label>
            <Textarea
              value={refundNote}
              onChange={(e) => setRefundNote(e.target.value)}
              placeholder="e.g. Duplicate payment — reassigned to the next fee charge"
              required
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
