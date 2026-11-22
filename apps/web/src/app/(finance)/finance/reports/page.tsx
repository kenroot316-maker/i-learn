'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Input,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
  TableWrap,
  Tabs,
} from '@/components/ui';
import { Icon } from '@/components/icons';
import { apiText, downloadText } from '@/lib/api';
import { formatDate, formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { methodLabel } from '@/components/finance/status';
import type { CollectionsReport } from '@/components/finance/types';

/** Arrears (receivables aging) — GET /finance/reports/aging payload. */
interface AgingReport {
  asOf: string;
  rows: Array<{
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
  }>;
  totals: {
    rows: number;
    receivables: number;
    byBucket: Array<{ bucket: string; amount: number; rows: number }>;
  };
}

function todayIso(): string {
  // Collections are keyed to the cashier's Manila business day, not device time.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** 'YYYY-NNNN' — the campus OR series shape the API mints and validates. */
const OR_RE = /^\d{4}-\d{4,6}$/;

function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[\t\r ]*[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Manila-clock hour:minute — collections follow the cashier's window, not the viewer's device. */
function timeManila(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
  }).format(new Date(iso));
}

type ReportTab = 'collections' | 'arrears';

/** /finance/reports — collections for a day, and the arrears list that answers "who still owes". */
export default function FinanceReportsPage() {
  const [tab, setTab] = useState<ReportTab>('collections');
  const [day, setDay] = useState(todayIso());
  // H5 — narrow the day's collections to an OR range (both bounds inclusive).
  const [orFrom, setOrFrom] = useState('');
  const [orTo, setOrTo] = useState('');

  const orRangeActive = OR_RE.test(orFrom.trim()) || OR_RE.test(orTo.trim());
  const orRangeInvalid =
    (!!orFrom.trim() && !OR_RE.test(orFrom.trim())) ||
    (!!orTo.trim() && !OR_RE.test(orTo.trim())) ||
    (OR_RE.test(orFrom.trim()) && OR_RE.test(orTo.trim()) && orFrom.trim() > orTo.trim());

  const collectionsPath = useMemo(() => {
    if (tab !== 'collections' || orRangeInvalid) return null;
    const params = new URLSearchParams({ day });
    // Half-typed ranges stay out of the query; the API re-validates the shape.
    if (OR_RE.test(orFrom.trim())) params.set('orFrom', orFrom.trim());
    if (OR_RE.test(orTo.trim())) params.set('orTo', orTo.trim());
    return `/finance/reports/collections?${params.toString()}`;
  }, [tab, day, orFrom, orTo]);

  const collections = useApi<CollectionsReport>(collectionsPath);
  const arrears = useApi<AgingReport>(tab === 'arrears' ? '/finance/reports/aging' : null);

  const data = collections.data;
  const methods = data ? Object.entries(data.totals.byMethod).sort((a, b) => b[1] - a[1]) : [];

  const csv = useMemo(() => {
    if (!data) return '';
    const header = ['Event', 'OR Number', 'Date', 'Student', 'Method', 'Reference / Reason', 'Amount', 'Status', 'Actor'];
    const receiptLines = data.rows.map((r) =>
      [
        csvCell('RECEIPT'),
        csvCell(r.orNumber),
        csvCell(formatDate(r.paidAt)),
        csvCell(r.studentName),
        csvCell(methodLabel(r.method)),
        csvCell(r.reference),
        csvCell(r.amount.toFixed(2)),
        csvCell(r.status),
        csvCell(r.receivedByName),
      ].join(','),
    );
    const refundLines = data.refundRows.map((r) =>
      [
        csvCell('REFUND'),
        csvCell(r.orNumber),
        csvCell(formatDate(r.refundedAt)),
        csvCell(r.studentName),
        csvCell(methodLabel(r.method)),
        csvCell(r.reason),
        csvCell((-r.amount).toFixed(2)),
        csvCell('REFUNDED'),
        csvCell(r.actorName),
      ].join(','),
    );
    const summaryLines = [
      ['TOTAL GROSS RECEIPTS', '', '', '', '', '', csvCell(data.totals.amount.toFixed(2)), '', ''].join(','),
      ['TOTAL REFUNDS', '', '', '', '', '', csvCell((-data.totals.refundedAmount).toFixed(2)), '', ''].join(','),
      ['NET CASH', '', '', '', '', '', csvCell(data.totals.netAmount.toFixed(2)), '', ''].join(','),
    ];
    return [header.join(','), ...receiptLines, ...refundLines, '', ...summaryLines].join('\r\n');
  }, [data]);

  function exportCsv() {
    if (!data) return;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `collections-${data.date}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /** The API's own CSV — same builder as the on-screen report, so they can never disagree. */
  async function exportAgingCsv() {
    const text = await apiText('/finance/reports/aging.csv');
    downloadText(`outstanding-balances-${arrears.data?.asOf ?? todayIso()}.csv`, text);
  }

  const agingError = arrears.error;
  const aging = arrears.data;

  return (
    <div>
      <PageHeader
        title="Collection reports"
        sub={
          tab === 'collections'
            ? 'Gross receipts, refunds, and net cash by Manila business day'
            : 'Who owes how much, and for how long — the PTA follow-up list'
        }
        actions={
          <>
            <Tabs<ReportTab>
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'collections', label: 'Collections' },
                { value: 'arrears', label: 'Outstanding balances' },
              ]}
            />
            {tab === 'collections' ? (
              <>
                <Input
                  type="date"
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                  className="w-[160px]"
                />
                <Input
                  value={orFrom}
                  onChange={(e) => setOrFrom(e.target.value)}
                  placeholder="OR from"
                  aria-label="OR number range start"
                  className="w-[130px] tabular-nums"
                  pattern="\d{4}-\d{4,6}"
                  title="OR number, e.g. 2026-0001"
                />
                <Input
                  value={orTo}
                  onChange={(e) => setOrTo(e.target.value)}
                  placeholder="OR to"
                  aria-label="OR number range end"
                  className="w-[130px] tabular-nums"
                  pattern="\d{4}-\d{4,6}"
                  title="OR number, e.g. 2026-0500"
                />
                {orRangeActive && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setOrFrom('');
                      setOrTo('');
                    }}
                  >
                    <Icon name="x" className="h-4 w-4" />
                    Clear OR range
                  </Button>
                )}
                <Button variant="secondary" onClick={exportCsv} disabled={!data || (!data.rows.length && !data.refundRows.length)}>
                  Export CSV
                </Button>
                <Button variant="secondary" onClick={() => window.print()} disabled={!data}>
                  Print
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                onClick={exportAgingCsv}
                disabled={!aging || !aging.rows.length}
              >
                Export CSV
              </Button>
            )}
          </>
        }
      />

      {tab === 'collections' ? (
        <>
          {orRangeInvalid && (
            <div className="mb-6">
              <ErrorNote>
                Enter valid OR numbers in ascending order (for example, 2026-0001 to 2026-0500).
                The range filters the day&apos;s receipts inclusively.
              </ErrorNote>
            </div>
          )}
          {collections.error && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <ErrorNote>{collections.error}</ErrorNote>
              <Button variant="secondary" size="sm" onClick={collections.reload}>
                <Icon name="refresh" className="h-4 w-4" />
                Retry
              </Button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Gross receipts"
              value={collections.loading || collections.error ? '—' : formatPeso(data?.totals.amount ?? 0)}
              icon="banknote"
              hint={data ? formatDate(data.date) : undefined}
            />
            <StatCard
              label="Refunded"
              value={collections.loading || collections.error ? '—' : formatPeso(data?.totals.refundedAmount ?? 0)}
              icon="refresh"
              hint={data ? `${data.totals.refundCount} refund events` : undefined}
            />
            <StatCard
              label="Net cash"
              value={collections.loading || collections.error ? '—' : formatPeso(data?.totals.netAmount ?? 0)}
              icon="wallet"
            />
            <StatCard
              label="Receipts"
              value={collections.loading || collections.error ? '—' : (data?.totals.count ?? 0)}
              icon="wallet"
            />
            <StatCard
              label="Methods used"
              value={collections.loading || collections.error ? '—' : methods.length}
              icon="creditCard"
            />
          </div>

          {methods.length > 0 && (
            <div className="mt-8">
              <Card>
                <CardHeader title="By method" sub={data ? formatDate(data.date) : undefined} />
                <div className="px-5 pb-5">
                  <TableWrap className="rounded-none border-x-0 border-b-0">
                    <Table>
                      <TBody>
                        {methods.map(([method, amount]) => (
                          <TR key={method}>
                            <TD>{methodLabel(method)}</TD>
                            <TD align="right">{formatPeso(amount)}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                </div>
              </Card>
            </div>
          )}

          <div className="mt-8">
            {collections.loading ? (
              <Skeleton className="h-64 rounded-2xl" />
            ) : collections.error ? null : data && (data.rows.length > 0 || data.refundRows.length > 0) ? (
              <>
                <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>OR number</TH>
                      <TH>Time</TH>
                      <TH>Student</TH>
                      <TH>Method</TH>
                      <TH>Reference</TH>
                      <TH>Status</TH>
                      <TH align="right">Amount</TH>
                      <TH>Received by</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {data.rows.map((r) => (
                      <TR key={r.id}>
                        <TD className="font-medium tabular-nums">{r.orNumber}</TD>
                        <TD className="whitespace-nowrap tabular-nums text-ink-2">
                          {timeManila(r.paidAt)}
                        </TD>
                        <TD>{r.studentName}</TD>
                        <TD className="text-ink-2">{methodLabel(r.method)}</TD>
                        <TD className="tabular-nums text-ink-2">{r.reference ?? '—'}</TD>
                        <TD className="text-ink-2">{r.status === 'REFUNDED' ? 'Refunded later' : 'Confirmed'}</TD>
                        <TD align="right">{formatPeso(r.amount)}</TD>
                        <TD className="text-ink-2">{r.receivedByName ?? '—'}</TD>
                      </TR>
                    ))}
                    <TR>
                      <TD className="font-medium">Total</TD>
                      <TD />
                      <TD />
                      <TD />
                      <TD />
                      <TD />
                      <TD align="right" className="font-medium">
                        {formatPeso(data.totals.amount)}
                      </TD>
                      <TD />
                    </TR>
                  </TBody>
                </Table>
              </TableWrap>
              {data.refundRows.length > 0 && (
                <div className="mt-6">
                  <Card>
                    <CardHeader title="Refunds issued" sub={data ? formatDate(data.date) : undefined} />
                    <div className="px-5 pb-5">
                      <TableWrap className="rounded-none border-x-0 border-b-0">
                        <Table>
                          <THead>
                            <TR>
                              <TH>OR number</TH>
                              <TH>Time</TH>
                              <TH>Student</TH>
                              <TH>Reason</TH>
                              <TH align="right">Refunded</TH>
                              <TH>Processed by</TH>
                            </TR>
                          </THead>
                          <TBody>
                            {data.refundRows.map((refund) => (
                              <TR key={refund.id}>
                                <TD className="font-medium tabular-nums">{refund.orNumber}</TD>
                                <TD className="whitespace-nowrap tabular-nums text-ink-2">{timeManila(refund.refundedAt)}</TD>
                                <TD>{refund.studentName}</TD>
                                <TD>{refund.reason}</TD>
                                <TD align="right">{formatPeso(refund.amount)}</TD>
                                <TD className="text-ink-2">{refund.actorName}</TD>
                              </TR>
                            ))}
                            <TR>
                              <TD className="font-medium">Total refunded</TD>
                              <TD /><TD /><TD />
                              <TD align="right" className="font-medium">{formatPeso(data.totals.refundedAmount)}</TD>
                              <TD />
                            </TR>
                          </TBody>
                        </Table>
                      </TableWrap>
                    </div>
                  </Card>
                </div>
              )}
              </>
            ) : (
              <Card>
                <EmptyState
                  icon="docText"
                  title={
                    orRangeActive && data && !data.rows.length
                      ? 'No receipts in that OR range'
                      : 'No collections on this date'
                  }
                  body={
                    orRangeActive && data && !data.rows.length
                      ? 'The OR range filtered out every receipt for this day — clear it or widen the range.'
                      : 'Pick another date or record a payment to see it appear here.'
                  }
                />
              </Card>
            )}
          </div>
        </>
      ) : (
        <>
          {agingError && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <ErrorNote>{agingError}</ErrorNote>
              <Button variant="secondary" size="sm" onClick={arrears.reload}>
                <Icon name="refresh" className="h-4 w-4" />
                Retry
              </Button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {['0-30', '31-60', '61-90', '90+'].map((bucket, index) => {
              const cell = aging?.totals.byBucket.find((b) => b.bucket === bucket);
              return (
                <StatCard
                  key={bucket}
                  label={`${bucket} days${index === 3 ? ' or more' : ''}`}
                  value={arrears.loading || agingError ? '—' : formatPeso(cell?.amount ?? 0)}
                  icon="hourglass"
                  hint={agingError ? 'Report unavailable' : `${cell?.rows ?? 0} fee charge${(cell?.rows ?? 0) === 1 ? '' : 's'}`}
                />
              );
            })}
          </div>

          <div className="mt-8">
            {arrears.loading ? (
              <Skeleton className="h-64 rounded-2xl" />
            ) : agingError ? null : aging && aging.rows.length ? (
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>Student</TH>
                      <TH>LRN</TH>
                      <TH>School year</TH>
                      <TH>Issued</TH>
                      <TH align="right">Days</TH>
                      <TH>Bucket</TH>
                      <TH align="right">Charged</TH>
                      <TH align="right">Paid</TH>
                      <TH align="right">Balance</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {aging.rows.map((row) => (
                      <TR key={`${row.studentId}-${row.issuedOn}`}>
                        <TD className="font-medium text-ink">{row.studentName}</TD>
                        <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                        <TD className="text-ink-2">{row.academicYearCode}</TD>
                        <TD className="whitespace-nowrap text-ink-2">{formatDate(row.issuedOn)}</TD>
                        <TD align="right" className={row.daysOutstanding > 90 ? 'font-medium text-danger' : ''}>
                          {row.daysOutstanding}
                        </TD>
                        <TD>
                          <Badge tone={agingTone(row.bucket)}>{row.bucket}</Badge>
                        </TD>
                        <TD align="right">{formatPeso(row.assessed)}</TD>
                        <TD align="right">{formatPeso(row.paid)}</TD>
                        <TD align="right" className="font-medium">
                          {formatPeso(row.balance)}
                        </TD>
                      </TR>
                    ))}
                    <TR>
                      <TD className="font-medium">Total</TD>
                      <TD />
                      <TD />
                      <TD />
                      <TD />
                      <TD />
                      <TD />
                      <TD />
                      <TD align="right" className="font-medium">
                        {formatPeso(aging.totals.receivables)}
                      </TD>
                    </TR>
                  </TBody>
                </Table>
              </TableWrap>
            ) : (
              <Card>
                <EmptyState
                  icon="checkCircle"
                  title="No outstanding balances"
                  body="Every fee charge on this campus is settled. New balances appear here as families fall behind."
                />
              </Card>
            )}
          </div>

          {aging && aging.rows.length > 0 && (
            <p className="mt-4 text-[12px] text-ink-3">
              As of {formatDate(aging.asOf)} · {aging.totals.rows} unpaid fee charge
              {aging.totals.rows === 1 ? '' : 's'} · a day counts from the date the charge was
              issued. Refunds show as paid back, so they never age.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function agingTone(bucket: string): 'gray' | 'amber' | 'red' {
  if (bucket === '90+') return 'red';
  if (bucket === '61-90') return 'amber';
  return 'gray';
}

