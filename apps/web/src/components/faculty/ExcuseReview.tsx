'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Modal,
  Skeleton,
  Table,
  TableWrap,
  TBody,
  TD,
  TH,
  THead,
  Tabs,
  Textarea,
  TR,
} from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

/**
 * H4 — the adviser/registrar side of excuse letters: the campus PENDING queue
 * with one-tap Approve and a Reject that demands a note. An approval tells the
 * server to flip that student's attendance rows for the date to EXCUSED, so
 * this panel is the lever that turns a parent's letter into the record.
 *
 * Backfill wave: a letter filed for a day BEFORE it was written carries the
 * `backfilled` flag — the queue shows a Backfilled badge, the All / Backfilled
 * toggle narrows the desk to retroactive filings, and an approval notice says
 * "past absence — attendance updated: N" so the reviewer can see the flip was
 * retroactive too.
 *
 * Mounted as the third tab of /faculty/attendance (alongside Sheet and Live
 * session — those components are untouched) and as a section of
 * /registrar/approvals (same desk, same API roles).
 */

export interface ExcuseLetterView {
  id: string;
  studentId: string;
  studentName: string;
  sectionName: string | null;
  date: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  submittedByName: string;
  decisionNote: string | null;
  /** Filed after the covered day — a retroactive (backfill) excuse. */
  backfilled: boolean;
  createdAt: string;
}

interface ExcuseListPayload {
  items: ExcuseLetterView[];
  total: number;
}

/** GET /excuses/summary — the authoritative badge counts, independent of row limits. */
interface ExcuseSummary {
  pending: number;
  approved: number;
  rejected: number;
  backfilledCount: number;
}

const DECISION_TONES: Record<'APPROVED' | 'REJECTED', 'green' | 'red'> = {
  APPROVED: 'green',
  REJECTED: 'red',
};

export function ExcuseReview({ onDecided }: { onDecided?: () => void }) {
  const pending = useApi<ExcuseListPayload>('/excuses?status=PENDING&limit=100');
  const recent = useApi<ExcuseListPayload>('/excuses?limit=8');
  const summary = useApi<ExcuseSummary>('/excuses/summary');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // All / Backfilled-only — the PO's retroactive filings get their own lens.
  const [backfillFilter, setBackfillFilter] = useState<'all' | 'backfilled'>('all');

  // Reject demands a note — the modal owns the typing.
  const [rejecting, setRejecting] = useState<ExcuseLetterView | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);

  const decidedRecently = (recent.data?.items ?? []).filter((l) => l.status !== 'PENDING');

  /** Returns true when the decision landed — the reject modal stays open on failure. */
  async function decide(
    letter: ExcuseLetterView,
    decision: 'APPROVED' | 'REJECTED',
    decisionNote?: string,
  ): Promise<boolean> {
    setBusyId(letter.id);
    setQueueError(null);
    setNotice(null);
    try {
      const result = await api<ExcuseLetterView & { attendanceUpdated: number }>(
        `/excuses/${letter.id}/decide`,
        { method: 'POST', body: JSON.stringify({ status: decision, decisionNote }) },
      );
      if (decision === 'APPROVED') {
        // A backfilled approval is the retroactive case — say so, with the
        // number of historical rows the flip actually moved.
        setNotice(
          result.backfilled && result.attendanceUpdated > 0
            ? `Approved — past absence (${formatDate(result.date)}) — attendance updated: ${result.attendanceUpdated}. ${result.studentName}'s records are marked EXCUSED.`
            : result.backfilled
              ? `Approved — past absence (${formatDate(result.date)}) — no attendance record on file for ${result.studentName}; the excuse is recorded.`
              : result.attendanceUpdated > 0
                ? `Approved — ${result.attendanceUpdated} attendance record${
                    result.attendanceUpdated === 1 ? '' : 's'
                  } for ${result.studentName} on ${formatDate(result.date)} marked EXCUSED.`
                : `Approved — no attendance record on file for ${result.studentName} on ${formatDate(result.date)}.`,
        );
      } else {
        setNotice(`Rejected ${result.studentName}'s excuse for ${formatDate(result.date)}.`);
      }
      pending.reload();
      recent.reload();
      summary.reload();
      onDecided?.();
      return true;
    } catch (e) {
      setQueueError((e as Error).message);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  function openReject(letter: ExcuseLetterView) {
    setRejecting(letter);
    setNote('');
    setNoteError(null);
  }

  async function confirmReject() {
    if (!rejecting) return;
    if (!note.trim()) {
      setNoteError('A note is required so the parent knows why the excuse was rejected.');
      return;
    }
    const target = rejecting;
    setDeciding(true);
    try {
      const ok = await decide(target, 'REJECTED', note.trim());
      if (ok) setRejecting(null);
      else setNoteError('The rejection did not go through — your note is kept below, please try again.');
    } finally {
      setDeciding(false);
    }
  }

  const rows = (pending.data?.items ?? []).filter((letter) =>
    backfillFilter === 'backfilled' ? letter.backfilled : true,
  );
  const pendingCount = summary.data?.pending ?? 0;

  return (
    <Card>
      <CardHeader
        title="Excuse letters"
        sub="Parent-submitted absence explanations. Approving marks the day's attendance as excused — retroactively for a Backfilled letter."
        action={
          <span className="flex flex-wrap items-center justify-end gap-2">
            <Tabs<'all' | 'backfilled'>
              value={backfillFilter}
              onChange={setBackfillFilter}
              tabs={[
                { value: 'all', label: 'All' },
                { value: 'backfilled', label: 'Backfilled only' },
              ]}
            />
            <Badge tone={pendingCount > 0 ? 'amber' : 'gray'}>
              {summary.loading ? '…' : summary.error ? '—' : pendingCount} pending
            </Badge>
          </span>
        }
      />

      <div className="space-y-3 px-5 pb-5">
        {notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {queueError && <ErrorNote>{queueError}</ErrorNote>}
        {summary.error && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ErrorNote>Pending totals could not be loaded: {summary.error}</ErrorNote>
            <RetryButton onClick={summary.reload} loading={summary.loading} />
          </div>
        )}
        {recent.error && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ErrorNote>Recently decided letters could not be loaded: {recent.error}</ErrorNote>
            <RetryButton onClick={recent.reload} loading={recent.loading} />
          </div>
        )}
        {pending.error && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ErrorNote>{pending.error}</ErrorNote>
            <RetryButton onClick={pending.reload} loading={pending.loading} />
          </div>
        )}
      </div>

      {pending.loading ? (
        <div className="space-y-3 px-5 pb-5">
          <Skeleton className="h-12 rounded-xl" />
          <Skeleton className="h-12 rounded-xl" />
        </div>
      ) : pending.error ? null : rows.length === 0 ? (
        <EmptyState
          icon="mail"
          title={backfillFilter === 'backfilled' ? 'No backfilled letters waiting' : 'No excuse letters waiting'}
          body={
            backfillFilter === 'backfilled'
              ? 'Nothing filed after the fact — letters covering past absences would appear here.'
              : 'When a parent files an excuse for an absence, it lands here for review.'
          }
        />
      ) : (
        <TableWrap className="rounded-none border-x-0 border-b-0">
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>Student</TH>
                <TH>Date</TH>
                <TH>Reason</TH>
                <TH>Filed by</TH>
                <TH align="right">Decide</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((letter) => (
                <TR key={letter.id}>
                  <TD>
                    <span className="font-medium text-ink">{letter.studentName}</span>
                    {letter.sectionName && (
                      <span className="block text-[12px] text-ink-3">{letter.sectionName}</span>
                    )}
                  </TD>
                  <TD>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <Icon name="calendar" className="h-3.5 w-3.5 text-ink-3" />
                      {formatDate(letter.date)}
                    </span>
                    {letter.backfilled && (
                      <div className="mt-1">
                        <Badge tone="purple">
                          <Icon name="hourglass" className="h-3 w-3" />
                          Backfilled
                        </Badge>
                      </div>
                    )}
                  </TD>
                  <TD className="max-w-[22rem]">
                    <span className="line-clamp-2 text-[13px] text-ink-2">{letter.reason}</span>
                  </TD>
                  <TD className="text-[13px] text-ink-2">{letter.submittedByName}</TD>
                  <TD align="right">
                    {/* min-h-[44px]: the decision is a fat-finger risk — keep the
                        tap target generous on a phone in a corridor. */}
                    <span className="inline-flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-[44px]"
                        loading={busyId === letter.id}
                        onClick={() => void decide(letter, 'APPROVED')}
                      >
                        <Icon name="check" className="h-4 w-4" />
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        className="min-h-[44px]"
                        disabled={busyId === letter.id}
                        onClick={() => openReject(letter)}
                      >
                        Reject
                      </Button>
                    </span>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      {decidedRecently.length > 0 && (
        <div className="border-t border-hairline px-5 py-4">
          <h3 className="text-[13px] font-medium text-ink-2">Recently decided</h3>
          <ul className="mt-2.5 space-y-2">
            {decidedRecently.map((letter) => (
              <li key={letter.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                <Badge tone={DECISION_TONES[letter.status as 'APPROVED' | 'REJECTED']}>
                  {letter.status}
                </Badge>
                {letter.backfilled && <Badge tone="purple">Backfilled</Badge>}
                <span className="font-medium text-ink">{letter.studentName}</span>
                <span className="text-ink-3">{formatDate(letter.date)}</span>
                {letter.decisionNote && (
                  <span className="min-w-0 truncate text-ink-3">— {letter.decisionNote}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Modal
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        title="Reject excuse letter"
        sub={
          rejecting
            ? `${rejecting.studentName} · absence on ${formatDate(rejecting.date)}`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejecting(null)} disabled={deciding}>
              Cancel
            </Button>
            <Button variant="danger" loading={deciding} onClick={() => void confirmReject()}>
              Reject excuse
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-hairline bg-surface/50 px-4 py-3 text-[13px] text-ink-2">
            &ldquo;{rejecting?.reason}&rdquo;
          </div>
          <Field
            label="Reason for rejection"
            required
            hint="Shown to the parent on their child's page."
          >
            <Textarea
              value={note}
              maxLength={1000}
              placeholder="e.g. Please attach the clinic certificate for this date."
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          {noteError && <ErrorNote>{noteError}</ErrorNote>}
        </div>
      </Modal>
    </Card>
  );
}
