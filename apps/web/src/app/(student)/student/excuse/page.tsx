'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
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
import type { StudentProfile } from '@/components/student/portal-types';

/**
 * /student/excuse — the student's own excuse letters, ported from the legacy
 * SFC-CSR student portal (workplan item #2: the API always had the flow, the
 * student window is what was missing). GET /excuses is clamped to the caller's
 * own Student record server-side (a STUDENT caller can never widen the filter),
 * and POST /excuses pins the studentId to the caller's own record server-side,
 * so the form cannot file for anyone else.
 *
 * Status + note are the point: a PENDING letter explains an absence still
 * under review; a decision note says why it was approved or rejected, and an
 * approval that found no attendance row says so (the API's "no attendance
 * record on file" hint) so the student knows the letter is on file even
 * though nothing was flipped.
 */

interface ExcuseLetter {
  id: string;
  studentId: string;
  studentName: string;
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

interface ExcuseListPayload {
  items: ExcuseLetter[];
  total: number;
}

const STATUS_TONES: Record<ExcuseLetter['status'], 'amber' | 'green' | 'red'> = {
  PENDING: 'amber',
  APPROVED: 'green',
  REJECTED: 'red',
};

const STATUS_HELP: Record<ExcuseLetter['status'], string> = {
  PENDING: 'Waiting for your adviser or the registrar to review.',
  APPROVED: 'Approved — the covered day counts as excused, not absent.',
  REJECTED: 'Rejected — the absence stands. Read the school’s note below.',
};

/** Today in the school's timezone (Manila) as YYYY-MM-DD for the date input. */
function manilaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/** Map API failures to sentences a student can act on. */
function friendlySubmitError(e: unknown): string {
  const message = (e as Error).message ?? '';
  if (message.includes('already awaiting review') || message.includes('409')) {
    return 'An excuse for this date is already awaiting review.';
  }
  if (message.includes('future')) {
    return 'The absence date cannot be in the future — you can file for today or a past day.';
  }
  if (message.includes('not found') || message.includes('linked to this account')) {
    return 'Your student record is not available on this campus.';
  }
  return message || 'Could not submit the excuse. Please try again.';
}

export default function StudentExcusePage() {
  const profile = useApi<StudentProfile>('/portal/me');
  const letters = useApi<ExcuseListPayload>('/excuses?limit=50');

  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(manilaToday());
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // A past-day filing is the backfill case — the form says so up front so the
  // student understands why the adviser (not a system rule) validates it.
  const filingForPast = date !== '' && date < manilaToday();

  function openModal() {
    setDate(manilaToday());
    setReason('');
    setFormError(null);
    setNotice(null);
    setOpen(true);
  }

  async function submit() {
    const studentId = profile.data?.student.id;
    if (!studentId) return;
    setSubmitting(true);
    setFormError(null);
    // The server ignores this studentId for a STUDENT caller and pins the
    // letter to the caller's own record — the payload shape keeps parent and
    // student filings identical on the wire.
    const body = { studentId, date, reason: reason.trim() };
    try {
      await api<ExcuseLetter>('/excuses', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setOpen(false);
      setNotice('Excuse submitted — your adviser or the registrar will review it shortly.');
      letters.reload();
    } catch (e) {
      // A 4xx is the server's ANSWER (duplicate date, validation, role) — an
      // honest visible error, never hidden from the student.
      setFormError(friendlySubmitError(e));
    } finally {
      setSubmitting(false);
    }
  }

  const items = letters.data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Excuse letters"
        sub="Explain an absence and follow the school's decision"
        actions={
          <Button size="sm" onClick={openModal}>
            <Icon name="plus" className="h-4 w-4" />
            Submit excuse
          </Button>
        }
      />

      {letters.error && (
        <div className="mb-6">
          <ErrorNote>{letters.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={letters.reload} loading={letters.loading} />
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-4 flex items-start gap-2.5 text-[13px] text-ink-2">
          <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0 text-success" />
          <span>{notice}</span>
        </div>
      )}

      {letters.loading || profile.loading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon="mail"
            title="No excuse letters on file"
            body="If you were (or will be) absent, file an excuse here — even after the day — so your adviser can mark the attendance accordingly."
            action={
              <Button variant="secondary" onClick={openModal}>
                <Icon name="plus" className="h-4 w-4" />
                Submit excuse
              </Button>
            }
          />
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((letter) => (
            <li key={letter.id}>
              <Card className="px-5 py-4">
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
                <p className="mt-0.5 text-[12px] text-ink-3">{STATUS_HELP[letter.status]}</p>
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
                  <p className="mt-2 text-[12px] text-ink-2">
                    <span className="font-medium text-ink">School&rsquo;s note: </span>
                    {letter.decisionNote}
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Submit excuse letter"
        sub="The adviser or registrar reviews every excuse before attendance is changed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button loading={submitting} disabled={!date || !reason.trim()} onClick={() => void submit()}>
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
            <div className="flex items-start gap-2.5 text-[13px] text-ink-2">
              <Icon name="infoCircle" className="mt-px h-4 w-4 shrink-0 text-ink-3" />
              <span>
                Filing for a past absence — your adviser will verify it.
                When approved, that day&rsquo;s attendance is marked excused retroactively.
              </span>
            </div>
          )}
          <Field
            label="Reason"
            required
            hint="One short paragraph is enough — e.g. 'Dengue fever, under home recovery since Monday.'"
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
    </div>
  );
}
