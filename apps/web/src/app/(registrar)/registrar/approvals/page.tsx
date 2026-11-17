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
  Textarea,
  TR,
} from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import { ExcuseReview } from '@/components/faculty/ExcuseReview';

/**
 * /registrar/approvals — the governance desk for the class-record state machine
 * (rebuild v2, C3/C4): the two decisions that bookend the grade lock.
 *
 *   1. Class records AWAITING REVIEW — a teacher finalized; a principal or
 *      registrar reviews it, and only then can the teacher lock the term.
 *   2. Unlock REQUESTS — a teacher asked to reopen a locked record; approving
 *      opens it (the teacher re-finalizes for a fresh review), dismissing
 *      keeps the lock exactly as it was.
 *   3. Excuse LETTERS (H4, backfill wave) — the same review desk the adviser
 *      sees on /faculty/attendance: approve to flip that day's attendance to
 *      EXCUSED, with a Backfilled lens for retroactive filings.
 *
 * Every action is audited server-side; the friendly 409s here cover the race
 * where a colleague decided first.
 */

interface ReviewItem {
  id: string;
  sectionSubjectId: string;
  termId: string;
  status: 'DRAFT' | 'FINALIZED' | 'REVIEWED';
  subjectCode: string;
  subjectName: string;
  sectionName: string;
  termCode: string;
  finalizedByName: string | null;
  finalizedAt: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

interface ReviewListPayload {
  items: ReviewItem[];
  total: number;
  page: number;
  pageSize: number;
}

interface UnlockRequestItem {
  id: string;
  sectionSubjectId: string;
  termId: string;
  subjectCode: string;
  subjectName: string;
  sectionName: string;
  termCode: string;
  requestedByName: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'DISMISSED';
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

interface UnlockListPayload {
  items: UnlockRequestItem[];
  total: number;
  page: number;
  pageSize: number;
}

const classLabel = (item: { subjectCode: string; sectionName: string; termCode: string }) =>
  `${item.subjectCode} · ${item.sectionName} · ${item.termCode}`;

export default function ApprovalsPage() {
  const reviews = useApi<ReviewListPayload>('/grading/reviews?status=FINALIZED&pageSize=50');
  const requests = useApi<UnlockListPayload>('/grading/unlock-requests?status=PENDING&pageSize=50');

  const [notice, setNotice] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* Review modal (finalize → REVIEWED). */
  const [reviewing, setReviewing] = useState<ReviewItem | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  /* Unlock-request decisions. */
  const [approving, setApproving] = useState<UnlockRequestItem | null>(null);
  const [approvingBusy, setApprovingBusy] = useState(false);
  const [approvingError, setApprovingError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<UnlockRequestItem | null>(null);
  const [dismissNote, setDismissNote] = useState('');
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [dismissBusy, setDismissBusy] = useState(false);

  function openReview(item: ReviewItem) {
    setReviewing(item);
    setReviewNote('');
    setReviewError(null);
  }

  /** Returns true when the review landed — the modal stays open on failure. */
  async function confirmReview(): Promise<boolean> {
    if (!reviewing) return false;
    setReviewBusy(true);
    setReviewError(null);
    try {
      await api('/grading/review/reviewed', {
        method: 'POST',
        body: JSON.stringify({
          sectionSubjectId: reviewing.sectionSubjectId,
          termId: reviewing.termId,
          ...(reviewNote.trim() ? { note: reviewNote.trim() } : {}),
        }),
      });
      setNotice(
        `Reviewed ${classLabel(reviewing)} — ${reviewing.finalizedByName ?? 'The teacher'} can lock ${reviewing.termCode} now.`,
      );
      reviews.reload();
      return true;
    } catch (e) {
      setReviewError((e as Error).message);
      reviews.reload();
      return false;
    } finally {
      setReviewBusy(false);
    }
  }

  /** Returns true when the decision landed — the modal stays open on failure. */
  async function decide(
    request: UnlockRequestItem,
    decision: 'APPROVED' | 'DISMISSED',
    decisionNote?: string,
  ): Promise<boolean> {
    setBusyId(request.id);
    setQueueError(null);
    setNotice(null);
    try {
      const result = await api<{ unlocked: number }>(
        `/grading/unlock-requests/${request.id}/decide`,
        { method: 'POST', body: JSON.stringify({ decision, decisionNote }) },
      );
      setNotice(
        decision === 'APPROVED'
          ? `Approved — ${classLabel(request)} is editable again (${result.unlocked} grade row${
              result.unlocked === 1 ? '' : 's'
            } unlocked). ${request.requestedByName} should correct, then re-finalize for a fresh review.`
          : `Dismissed — the lock on ${classLabel(request)} stays. ${request.requestedByName} sees your note.`,
      );
      requests.reload();
      return true;
    } catch (e) {
      // A colleague may have decided first (409) — refresh and show why.
      setQueueError((e as Error).message);
      requests.reload();
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function confirmApprove(): Promise<boolean> {
    if (!approving) return false;
    setApprovingBusy(true);
    setApprovingError(null);
    const ok = await decide(approving, 'APPROVED');
    setApprovingBusy(false);
    if (ok) setApproving(null);
    else setApprovingError('The approval did not go through — the request may already be decided.');
    return ok;
  }

  function openDismiss(request: UnlockRequestItem) {
    setDismissing(request);
    setDismissNote('');
    setDismissError(null);
  }

  async function confirmDismiss(): Promise<boolean> {
    if (!dismissing) return false;
    if (!dismissNote.trim()) {
      setDismissError('A note is required so the teacher knows why the request was dismissed.');
      return false;
    }
    setDismissBusy(true);
    setDismissError(null);
    const ok = await decide(dismissing, 'DISMISSED', dismissNote.trim());
    setDismissBusy(false);
    if (ok) setDismissing(null);
    else setDismissError('The dismissal did not go through — your note is kept below, please try again.');
    return ok;
  }

  const reviewRows = reviews.data?.items ?? [];
  const requestRows = requests.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Grade Approvals"
        sub="Review finalized class records, decide unlock requests, and clear parent excuse letters"
      />

      {notice && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {queueError && (
        <div className="mb-4">
          <ErrorNote>{queueError}</ErrorNote>
        </div>
      )}

        {/* --------------------- class records awaiting review --------------------- */}
        <Card>
          <CardHeader
            title="Class records awaiting review"
            sub="A teacher finalized these. Reviewing is what allows the term to be locked."
            action={
              <Badge tone={reviewRows.length > 0 ? 'amber' : 'gray'}>
                {reviews.loading ? '…' : reviewRows.length} waiting
              </Badge>
            }
          />
          <div className="space-y-3 px-5 pb-5">
            {reviews.error && (
              <>
                <ErrorNote>{reviews.error}</ErrorNote>
                <div>
                  <RetryButton onClick={() => reviews.reload()} loading={reviews.loading} />
                </div>
              </>
            )}
          </div>
          {reviews.loading ? (
            <div className="space-y-3 px-5 pb-5">
              <Skeleton className="h-12 rounded-xl" />
              <Skeleton className="h-12 rounded-xl" />
            </div>
          ) : reviewRows.length === 0 ? (
            !reviews.error && (
              <EmptyState
                icon="checkCircle"
                title="No class records waiting"
                body="When a teacher finalizes their grades, the record lands here for your review before it can be locked."
              />
            )
          ) : (
            <TableWrap className="rounded-none border-x-0 border-b-0">
              <Table>
                <THead>
                  <TR className="hover:bg-transparent">
                    <TH>Subject</TH>
                    <TH>Section</TH>
                    <TH>Term</TH>
                    <TH>Finalized by</TH>
                    <TH align="right">Action</TH>
                  </TR>
                </THead>
                <TBody>
                  {reviewRows.map((item) => (
                    <TR key={item.id}>
                      <TD>
                        <span className="font-medium text-ink">{item.subjectCode}</span>
                        <span className="block text-[12px] text-ink-3">{item.subjectName}</span>
                      </TD>
                      <TD className="text-[13px] text-ink-2">{item.sectionName}</TD>
                      <TD className="text-[13px] text-ink-2">{item.termCode}</TD>
                      <TD>
                        <span className="text-[13px] text-ink-2">
                          {item.finalizedByName ?? '—'}
                        </span>
                        {item.finalizedAt && (
                          <span className="block text-[12px] text-ink-3">
                            {formatDateTime(item.finalizedAt)}
                          </span>
                        )}
                      </TD>
                      <TD align="right">
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-[44px]"
                          loading={busyId === item.id}
                          onClick={() => openReview(item)}
                        >
                          <Icon name="eye" className="h-4 w-4" />
                          Review
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </Card>

        {/* ------------------------- pending unlock requests ----------------------- */}
        <Card className="mt-5">
          <CardHeader
            title="Pending unlock requests"
            sub="Teachers asking to reopen a locked term. Approving opens the grades; dismissing keeps the lock."
            action={
              <Badge tone={requestRows.length > 0 ? 'amber' : 'gray'}>
                {requests.loading ? '…' : requestRows.length} pending
              </Badge>
            }
          />
          <div className="space-y-3 px-5 pb-5">
            {requests.error && (
              <>
                <ErrorNote>{requests.error}</ErrorNote>
                <div>
                  <RetryButton onClick={() => requests.reload()} loading={requests.loading} />
                </div>
              </>
            )}
          </div>
          {requests.loading ? (
            <div className="space-y-3 px-5 pb-5">
              <Skeleton className="h-12 rounded-xl" />
              <Skeleton className="h-12 rounded-xl" />
            </div>
          ) : requestRows.length === 0 ? (
            !requests.error && (
              <EmptyState
                icon="lock"
                title="No unlock requests"
                body="When a teacher needs a locked term reopened, their request — with the reason — lands here."
              />
            )
          ) : (
            <TableWrap className="rounded-none border-x-0 border-b-0">
              <Table>
                <THead>
                  <TR className="hover:bg-transparent">
                    <TH>Teacher</TH>
                    <TH>Class</TH>
                    <TH>Reason</TH>
                    <TH>Filed</TH>
                    <TH align="right">Decide</TH>
                  </TR>
                </THead>
                <TBody>
                  {requestRows.map((request) => (
                    <TR key={request.id}>
                      <TD className="text-[13px] text-ink-2">{request.requestedByName}</TD>
                      <TD>
                        <span className="font-medium text-ink">{request.subjectCode}</span>
                        <span className="block text-[12px] text-ink-3">
                          {request.sectionName} · {request.termCode}
                        </span>
                      </TD>
                      <TD className="max-w-[22rem]">
                        <span className="line-clamp-2 text-[13px] text-ink-2">
                          {request.reason}
                        </span>
                      </TD>
                      <TD>
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-ink-2">
                          <Icon name="calendar" className="h-3.5 w-3.5 text-ink-3" />
                          {formatDateTime(request.requestedAt)}
                        </span>
                      </TD>
                      <TD align="right">
                        <span className="inline-flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            className="min-h-[44px]"
                            loading={busyId === request.id}
                            onClick={() => setApproving(request)}
                          >
                            <Icon name="unlock" className="h-4 w-4" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            className="min-h-[44px]"
                            disabled={busyId === request.id}
                            onClick={() => openDismiss(request)}
                          >
                            Dismiss
                          </Button>
                        </span>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </Card>

        {/* ------------------- excuse letters (H4, backfill wave) ------------------ */}
        {/* The registrar reviews the same queue the adviser sees on
            /faculty/attendance — one desk, one decision path, audited the same
            way. The card owns its own badges (GET /excuses/summary) and the
            All / Backfilled-only toggle for retroactive filings. */}
        <div className="mt-5">
          <ExcuseReview />
        </div>

      {/* ------------------------------ review modal ------------------------------ */}
      <Modal
        open={reviewing !== null}
        onClose={() => setReviewing(null)}
        title="Mark this class record as reviewed?"
        sub={reviewing ? classLabel(reviewing) : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReviewing(null)} disabled={reviewBusy}>
              Cancel
            </Button>
            <Button loading={reviewBusy} onClick={() => void confirmReview()}>
              <Icon name="check" className="h-4 w-4" />
              Mark reviewed
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            {reviewing?.finalizedByName ?? 'The teacher'} finalized this record
            {reviewing?.finalizedAt ? ` on ${formatDateTime(reviewing.finalizedAt)}` : ''}. Your
            review is what allows the term to be locked — the grades stay editable until then.
          </p>
          <Field label="Reviewer note (optional)" hint="Kept with the audit trail.">
            <Textarea
              value={reviewNote}
              maxLength={500}
              placeholder="e.g. Checked against the SF6 totals — consistent."
              onChange={(e) => setReviewNote(e.target.value)}
            />
          </Field>
          {reviewError && <ErrorNote>{reviewError}</ErrorNote>}
        </div>
      </Modal>

      {/* --------------------------- approve unlock modal ------------------------- */}
      <Modal
        open={approving !== null}
        onClose={() => setApproving(null)}
        title="Approve this unlock request?"
        sub={approving ? `${classLabel(approving)} · requested by ${approving.requestedByName}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setApproving(null)} disabled={approvingBusy}>
              Cancel
            </Button>
            <Button loading={approvingBusy} onClick={() => void confirmApprove()}>
              <Icon name="unlock" className="h-4 w-4" />
              Approve unlock
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-hairline bg-surface/50 px-4 py-3 text-[13px] text-ink-2">
            &ldquo;{approving?.reason}&rdquo;
          </div>
          <p className="text-[13px] text-ink-2">
            Approving unlocks the grades immediately. The teacher should make the correction,
            re-finalize, and resubmit the record for a fresh review before it can lock again. The
            decision is recorded in the audit log with your name.
          </p>
          {approvingError && <ErrorNote>{approvingError}</ErrorNote>}
        </div>
      </Modal>

      {/* --------------------------- dismiss unlock modal ------------------------- */}
      <Modal
        open={dismissing !== null}
        onClose={() => setDismissing(null)}
        title="Dismiss this unlock request?"
        sub={dismissing ? `${classLabel(dismissing)} · requested by ${dismissing.requestedByName}` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDismissing(null)} disabled={dismissBusy}>
              Cancel
            </Button>
            <Button variant="danger" loading={dismissBusy} onClick={() => void confirmDismiss()}>
              Dismiss request
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-hairline bg-surface/50 px-4 py-3 text-[13px] text-ink-2">
            &ldquo;{dismissing?.reason}&rdquo;
          </div>
          <Field
            label="Reason for dismissal"
            required
            hint="Shown to the teacher on their class record."
          >
            <Textarea
              value={dismissNote}
              maxLength={500}
              placeholder="e.g. The locked grades match the SF6 on file — please re-check before asking again."
              onChange={(e) => setDismissNote(e.target.value)}
            />
          </Field>
          {dismissError && <ErrorNote>{dismissError}</ErrorNote>}
        </div>
      </Modal>
    </>
  );
}
