'use client';

import { useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

/**
 * H4 — a parent's excuse letters for one child: the list, and the form that
 * files a new one. Backed by GET/POST /v1/excuses; the server re-checks the
 * GuardianStudent link, so whatever renders here is already this family's.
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
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Filed after the covered day — a retroactive (backfill) excuse. */
  backfilled: boolean;
  createdAt: string;
}

export interface ExcuseListPayload {
  items: ExcuseLetterView[];
  total: number;
}

const STATUS_TONES: Record<ExcuseLetterView['status'], 'amber' | 'green' | 'red'> = {
  PENDING: 'amber',
  APPROVED: 'green',
  REJECTED: 'red',
};

/** Today in the school's timezone (Manila) as YYYY-MM-DD for the date input. */
function manilaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/** Map API failures to sentences a parent can act on. */
function friendlySubmitError(e: unknown): string {
  const message = (e as Error).message ?? '';
  if (message.includes('already awaiting review') || message.includes('409')) {
    return 'An excuse for this date is already awaiting review.';
  }
  if (message.includes('future')) {
    return 'The absence date cannot be in the future — you can file for today or a past day.';
  }
  if (message.includes('own child') || message.includes('guardian')) {
    return 'You can only submit excuse letters for your own child.';
  }
  if (message.includes('not found in this campus')) {
    return 'This student record is not available on your campus.';
  }
  return message || 'Could not submit the excuse. Please try again.';
}

export function ExcuseLetterPanel({ studentId }: { studentId: string }) {
  const resource = useApi<ExcuseListPayload>(`/excuses?studentId=${studentId}&limit=50`);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(manilaToday());
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitInFlightRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const letters = useMemo(
    // PENDING first mirrors the reviewer's queue; recency within each group.
    () =>
      [...(resource.data?.items ?? [])].sort(
        (a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1),
      ),
    [resource.data],
  );

  // A past-day filing is the backfill case — the form says so up front so the
  // parent understands why the adviser (not a system rule) validates it.
  const filingForPast = date !== '' && date < manilaToday();

  function openModal() {
    setDate(manilaToday());
    setReason('');
    setFormError(null);
    setNotice(null);
    setOpen(true);
  }

  async function submit() {
    if (submitInFlightRef.current || !date || !reason.trim()) return;
    submitInFlightRef.current = true;
    const submittedStudentId = studentId;
    const submittedDate = date;
    const submittedReason = reason.trim();
    setSubmitting(true);
    setFormError(null);
    try {
      await api<ExcuseLetterView>('/excuses', {
        method: 'POST',
        body: JSON.stringify({ studentId: submittedStudentId, date: submittedDate, reason: submittedReason }),
      });
      setOpen(false);
      setNotice('Excuse submitted — the school will review it shortly.');
      resource.reload();
    } catch (e) {
      setFormError(friendlySubmitError(e));
    } finally {
      submitInFlightRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section>
      <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">Excuse letters</h2>
      <Card>
        <CardHeader
          title="Absence explanations on file"
          sub="Tell the school why your child missed a day. An approved excuse marks that day's attendance as excused."
          action={
            <Button size="sm" onClick={openModal}>
              <Icon name="plus" className="h-4 w-4" />
              Submit excuse
            </Button>
          }
        />

        {notice && (
          <div className="mx-5 mb-4 flex items-start gap-2.5 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {resource.loading ? (
          <div className="space-y-3 px-5 pb-5">
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-16 rounded-xl" />
          </div>
        ) : resource.error ? (
          <div className="space-y-3 px-5 pb-5">
            <ErrorNote>{resource.error}</ErrorNote>
            <RetryButton onClick={resource.reload} loading={resource.loading} />
          </div>
        ) : letters.length === 0 ? (
          <EmptyState
            icon="mail"
            title="No excuse letters yet"
            body="If your child was absent, file an excuse here — even after the fact — so the adviser can mark the day accordingly."
            action={
              <Button variant="secondary" onClick={openModal}>
                <Icon name="plus" className="h-4 w-4" />
                Submit excuse
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-hairline border-t border-hairline">
            {letters.map((letter) => (
              <li key={letter.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-ink">
                    <Icon name="calendar" className="h-4 w-4 text-ink-3" />
                    {formatDate(letter.date)}
                  </span>
                  <Badge tone={STATUS_TONES[letter.status]}>{letter.status}</Badge>
                  {letter.backfilled && (
                    <Badge tone="purple">
                      <Icon name="hourglass" className="h-3 w-3" />
                      Backfilled
                    </Badge>
                  )}
                </div>
                <p className="mt-1.5 text-[14px] text-ink-2">{letter.reason}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
                  <span>Filed by {letter.submittedByName}</span>
                  {letter.decidedByName && letter.status !== 'PENDING' && (
                    <span>
                      {letter.status === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
                      {letter.decidedByName}
                      {letter.decidedAt ? ` · ${formatDate(letter.decidedAt)}` : ''}
                    </span>
                  )}
                </div>
                {letter.decisionNote && (
                  <p className="mt-2 rounded-lg border border-hairline bg-surface/50 px-3 py-2 text-[12px] text-ink-2">
                    <span className="font-medium text-ink">School&rsquo;s note: </span>
                    {letter.decisionNote}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => {
          if (!submitInFlightRef.current) setOpen(false);
        }}
        title="Submit excuse letter"
        sub="The adviser or registrar reviews every excuse before attendance is changed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button loading={submitting} disabled={submitting || !date || !reason.trim()} onClick={() => void submit()}>
              Submit
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Date of absence" required>
            <Input
              type="date"
              value={date}
              max={manilaToday()}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          {filingForPast && (
            <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface/50 px-4 py-3 text-[13px] text-ink-2">
              <Icon name="infoCircle" className="mt-px h-4 w-4 shrink-0 text-ink-3" />
              <span>
                Filing for a past absence — your adviser will verify.
                When approved, that day&rsquo;s attendance is marked excused retroactively.
              </span>
            </div>
          )}
          <Field
            label="Reason"
            required
            hint="One short paragraph is enough — e.g. 'Dengue fever, confined at St. Luke's from Oct 12–14.'"
          >
            <Textarea
              value={reason}
              maxLength={1000}
              placeholder="Explain the absence…"
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {formError && <ErrorNote>{formError}</ErrorNote>}
        </div>
      </Modal>
    </section>
  );
}
