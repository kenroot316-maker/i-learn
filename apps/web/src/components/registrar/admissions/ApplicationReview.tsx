'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorNote,
  Skeleton,
} from '@/components/ui';
import { api } from '@/lib/api';
import { dayLabel } from '@/components/registrar/types';
import {
  DecisionDialog,
  type DecisionPayload,
  type SectionOption,
} from './DecisionDialog';
import {
  DocumentChecklist,
  type DocumentStatusAction,
} from './DocumentChecklist';
import { ReopenDialog } from './ReopenDialog';
import {
  applicantTypeLabel,
  applicationLine,
  documentCounts,
  documentStatusLabel,
  fullNameOf,
  isDecided,
  levelTypeLabel,
  outstandingDocuments,
  requestableDocuments,
  statusLabel,
  statusTone,
  toDecisionResult,
  toDetail,
  type ApplicationDetail,
  type ChecklistItem,
  type DecisionAction,
} from './types';

/** Date + time, in the reader's own clock — an event log is not a form date. */
function stampLabel(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * /registrar/admissions/[id] — the review desk.
 *
 * The desk reads one application whole: who is applying, what they are applying
 * for, the document checklist with its received / not-received / rejected state,
 * and the four decisions. It renders only what the payload carries — every
 * section below collapses when its fields are absent rather than printing a
 * column of em-dashes for data the API never sent.
 *
 * The one thing it must never soften: ACCEPT provisions a Student. The desk says
 * so before the decision (the dialog) and shows the created record after it, with
 * a link into the directory, so "accepted" is visibly not a no-op.
 */
export function ApplicationReview({ applicationId }: { applicationId: string }) {
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [dialogAction, setDialogAction] = useState<DecisionAction | null>(null);
  const [reopenOpen, setReopenOpen] = useState(false);
  // Wave 6 — this applicant's grade sections for the accept-time placement
  // picker; fetched when the ACCEPT dialog opens, from the desk's own detail.
  const [reviewSections, setReviewSections] = useState<SectionOption[]>([]);
  const [reviewSectionsLoading, setReviewSectionsLoading] = useState(false);
  /** The document a verdict call is in flight for — its menu is disabled meanwhile. */
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  // Wave 6 — when the ACCEPT dialog opens, read this grade's sections so the
  // placement picker offers the real seats (with their fill counts).
  useEffect(() => {
    if (dialogAction !== 'ACCEPT' || !detail) return;
    let cancelled = false;
    setReviewSectionsLoading(true);
    (async () => {
      try {
        const params = new URLSearchParams();
        params.set('levelType', detail.levelType);
        if (detail.gradeLevel) params.set('gradeLevel', detail.gradeLevel);
        const rows = await api<
          Array<{ id: string; name: string; gradeLevel: string; enrolled: number; capacity: number }>
        >(`/academic/sections?${params.toString()}`);
        if (!cancelled) setReviewSections(Array.isArray(rows) ? rows : []);
      } catch {
        // An empty picker is the honest fallback — "assign later" still stands.
        if (!cancelled) setReviewSections([]);
      } finally {
        if (!cancelled) setReviewSectionsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dialogAction, detail]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const data = toDetail(await api<unknown>(`/admissions/applications/${applicationId}`));
        if (!cancelled) {
          setDetail(data);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applicationId, reloadKey]);

  const back = (
    <Link href="/registrar/admissions">
      <Button variant="secondary">
        <Icon name="arrowLeft" className="h-4 w-4" />
        Queue
      </Button>
    </Link>
  );

  if (loading && !detail) {
    return (
      <>
        <PageHeader title="Application" sub="Loading the review desk…" actions={back} />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }

  if (!detail) {
    return (
      <>
        <PageHeader title="Application" actions={back} />
        <ErrorNote>{error ?? 'That application could not be loaded.'}</ErrorNote>
      </>
    );
  }

  const name = fullNameOf(detail);
  const decided = isDecided(detail.status);
  const counts = documentCounts(detail.documents);
  const blockers = outstandingDocuments(detail.documents);
  const requestable = requestableDocuments(detail.documents);
  const address = [
    detail.addressStreet,
    detail.addressBarangay,
    detail.addressCity,
    detail.addressProvince,
  ]
    .filter(Boolean)
    .join(', ');

  async function submitDecision(payload: DecisionPayload) {
    if (!dialogAction || !detail) return;
    const result = toDecisionResult(
      await api<unknown>(`/admissions/applications/${applicationId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ action: dialogAction, ...payload }),
      }),
    );

    if (dialogAction === 'ACCEPT') {
      const placed = result.sectionName
        ? ` Placed in ${result.sectionName} — the seat is live in the enrollment console.`
        : ' Placement can be made in the enrollment console.';
      const assessed = result.assessmentId
        ? ' An enrollment-fee assessment was prepared for the business office.'
        : '';
      setNotice(
        result.provisionedStudentId
          ? `Accepted. A Student record was created${
              result.student?.name ? ` for ${result.student.name}` : ''
            }${result.student?.lrn ? ` (LRN ${result.student.lrn})` : ''}.${placed}${assessed}`
          : 'Accepted. The application reads approved.',
      );
    } else if (dialogAction === 'REJECT') {
      setNotice('Rejected. The reason was sent to the family word for word.');
    } else if (dialogAction === 'WAITLIST') {
      setNotice('Waitlisted. The application keeps its place in the running.');
    } else {
      setNotice('Document request sent. The application moved to Needs documents.');
    }

    setDialogAction(null);
    reload();
  }

  async function reopen(reason: string) {
    await api<unknown>(`/admissions/applications/${applicationId}/reopen`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    setReopenOpen(false);
    setNotice('Application reopened. It is back in the queue and can be decided again.');
    reload();
  }

  /**
   * The per-document verdict (Grok H7) — POST …/documents/:documentId/status.
   * The checklist folds a row id onto every line (`id ?? requirementId`), and
   * the endpoint deliberately accepts a REQUIREMENT id for a line nothing was
   * ever uploaded against, so "mark received" works on a blank slot too.
   *
   * Legal transitions are the API's business (a wrong move is a 409, mirrored
   * client-side so the menu never offers one); this handler resolves the row,
   * surfaces the outcome, and reloads the whole detail — status, receivedAt and
   * the examiner note all arrive fresh from the server.
   */
  async function setDocumentStatus(
    doc: ChecklistItem,
    status: DocumentStatusAction,
    note?: string,
  ) {
    const documentId = doc.id ?? doc.requirementId;
    if (!documentId) return;
    setStatusBusyId(documentId);
    try {
      await api<unknown>(
        `/admissions/applications/${applicationId}/documents/${documentId}/status`,
        {
          method: 'POST',
          body: JSON.stringify({ status, ...(note ? { note } : {}) }),
        },
      );
      setError(null);
      setNotice(
        status === 'UPLOADED'
          ? `${doc.label} marked received.`
          : status === 'REJECTED'
            ? `${doc.label} rejected — the note is on the family's status page word for word.`
            : status === 'WAIVED'
              ? `${doc.label} waived. It no longer blocks this application.`
              : `${doc.label} verdict cleared — back to ${documentStatusLabel('EXPECTED').toLowerCase()}.`,
      );
      reload();
    } catch (e) {
      setError((e as Error).message);
      // Re-thrown on purpose: the reject dialog keeps the typed note and shows
      // this same message inline; menu actions surface via the error band.
      throw e;
    } finally {
      setStatusBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title={name}
        sub={
          <>
            {detail.applicationNo || 'No application number'}
            {detail.submittedAt ? ` · submitted ${dayLabel(detail.submittedAt)}` : ''} ·{' '}
            {applicationLine(detail)}
          </>
        }
        actions={
          <>
            <Badge tone={statusTone(detail.status)}>{statusLabel(detail.status)}</Badge>
            {back}
          </>
        }
      />

      {notice && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-ink">
          <span className="flex items-start gap-2.5">
            <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <span>{notice}</span>
          </span>
          {detail.provisionedStudentId && (
            <Link href={`/registrar/students/${detail.provisionedStudentId}`}>
              <Button variant="secondary" size="sm">
                Open student record
                <Icon name="arrowRight" className="h-3.5 w-3.5" />
              </Button>
            </Link>
          )}
        </div>
      )}

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {/* The student ACCEPT created. Given its own band, not a line in a card,
          because it is the consequence a registrar must not miss. */}
      {detail.provisionedStudentId && (
        <Card className="mb-5 border-success/30 bg-success/[0.04]">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success">
                <Icon name="graduationCap" className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-ink">
                  This acceptance created a student record
                </p>
                <p className="mt-0.5 text-[12.5px] text-ink-2">
                  {detail.provisionedStudent?.name ?? name}
                  {detail.provisionedStudent?.lrn ? ` · LRN ${detail.provisionedStudent.lrn}` : ''}
                  {' · the learner is in the directory and can be enrolled into a section.'}
                </p>
              </div>
            </div>
            <Link href={`/registrar/students/${detail.provisionedStudentId}`}>
              <Button variant="secondary" size="sm">
                View in directory
                <Icon name="arrowRight" className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        {/* ------------------------------ applicant ------------------------------ */}
        <div className="space-y-5">
          <Card>
            <CardHeader title="Learner" sub="As typed by the family — unverified until acceptance." />
            <div className="px-5 pb-5">
              <div className="flex items-center gap-3">
                <Avatar name={name} size="lg" />
                <div className="min-w-0">
                  <p className="font-medium text-ink">{name}</p>
                  <p className="mt-0.5 text-[12.5px] text-ink-2 tabular-nums">
                    {detail.lrn ?? 'No LRN on record'}
                  </p>
                </div>
              </div>
              <dl className="mt-5 space-y-3 text-[13px]">
                <Row label="Sex" value={detail.sex} />
                <Row label="Birth date" value={detail.birthDate ? dayLabel(detail.birthDate) : null} />
                <Row label="Birth place" value={detail.birthPlace} />
                <Row label="Nationality" value={detail.nationality} />
                {/* Sensitive personal information under RA 10173 §3(l). Shown to
                    the registrar because the campus collects it; never a screen. */}
                <Row label="Religion" value={detail.religion} />
                <Row label="Address" value={address} />
              </dl>
            </div>
          </Card>

          <Card>
            <CardHeader title="Applying for" />
            <div className="px-5 pb-5">
              <dl className="space-y-3 text-[13px]">
                <Row label="Level" value={levelTypeLabel(detail.levelType)} />
                <Row label="Grade / year" value={detail.gradeLevel} />
                <Row
                  label={detail.levelType === 'COLLEGE' ? 'Program' : 'Strand'}
                  value={detail.program}
                />
                <Row label="Track" value={detail.track} />
                <Row label="Second choice" value={detail.alternateProgram} />
                <Row label="Department" value={detail.department} />
                <Row label="SHS strand completed" value={detail.priorStrand} />
                <Row label="Applicant type" value={applicantTypeLabel(detail.applicantType)} />
                <Row label="School year" value={detail.schoolYear} />
              </dl>
            </div>
          </Card>

          {hasAny([
            detail.guardianName,
            detail.guardianRelation,
            detail.guardianPhone,
            detail.guardianEmail,
          ]) && (
            <Card>
              <CardHeader title="Parent / guardian" />
              <div className="px-5 pb-5">
                <dl className="space-y-3 text-[13px]">
                  <Row label="Name" value={detail.guardianName} />
                  <Row label="Relationship" value={detail.guardianRelation} />
                  <Row label="Phone" value={detail.guardianPhone} icon="phone" />
                  <Row label="Email" value={detail.guardianEmail} icon="mail" />
                </dl>
              </div>
            </Card>
          )}

          {hasAny([
            detail.previousSchool,
            detail.previousSchoolAddress,
            detail.lastGradeCompleted,
          ]) && (
            <Card>
              <CardHeader title="Previous school" />
              <div className="px-5 pb-5">
                <dl className="space-y-3 text-[13px]">
                  <Row label="School" value={detail.previousSchool} />
                  <Row label="Address" value={detail.previousSchoolAddress} />
                  <Row label="Last grade completed" value={detail.lastGradeCompleted} />
                </dl>
                <p className="mt-4 flex items-start gap-2 text-[12px] text-ink-3">
                  <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    The permanent record (SF10 / Form 137) is not collected here. Under DepEd DO 54,
                    s. 2016 the school requests it from this school directly — the family must not
                    hand-carry it.
                  </span>
                </p>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title="Consent" sub="RA 10173 — recorded, not inferred." />
            <div className="px-5 pb-5">
              <dl className="space-y-3 text-[13px]">
                <Row label="Acknowledged by" value={detail.consentName} />
                <Row label="Privacy notice" value={detail.consentVersion} />
                <Row label="Acknowledged at" value={detail.consentAt ? stampLabel(detail.consentAt) : null} />
              </dl>
            </div>
          </Card>
        </div>

        {/* ------------------------------- review -------------------------------- */}
        <div className="space-y-5">
          <Card>
            <CardHeader
              title="Decision"
              sub={
                decided
                  ? 'A decision has been recorded. Reopen the application to change it.'
                  : 'Accepting provisions a Student record from this application.'
              }
            />
            <div className="px-5 pb-5">
              {decided ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={statusTone(detail.status)}>{statusLabel(detail.status)}</Badge>
                    {detail.reviewedByName && (
                      <span className="text-[12.5px] text-ink-2">
                        by {detail.reviewedByName}
                        {detail.reviewedAt ? ` · ${stampLabel(detail.reviewedAt)}` : ''}
                      </span>
                    )}
                  </div>
                  {detail.decisionReason && (
                    <div className="mt-4 rounded-xl border border-hairline bg-surface/60 px-4 py-3">
                      <p className="text-[12px] font-medium text-ink-3">Reason given to the family</p>
                      <p className="mt-1 text-[13px] text-ink">“{detail.decisionReason}”</p>
                    </div>
                  )}
                  {detail.decisionNote && (
                    <div className="mt-3">
                      <p className="text-[12px] font-medium text-ink-3">Internal note</p>
                      <p className="mt-1 text-[13px] text-ink-2">{detail.decisionNote}</p>
                    </div>
                  )}
                  <div className="mt-4">
                    <Button variant="secondary" onClick={() => setReopenOpen(true)}>
                      <Icon name="refresh" className="h-4 w-4" />
                      Reopen application
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  {blockers.length > 0 && (
                    <p className="mb-4 flex items-start gap-2 rounded-xl border border-warning/20 bg-warning/5 px-3.5 py-3 text-[12.5px] text-warning">
                      <Icon name="alertCircle" className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        {blockers.length} required document{blockers.length === 1 ? ' is' : 's are'}{' '}
                        still outstanding. Enrolling now makes the admission conditional — the
                        deficiency stays on the checklist with a deadline.
                      </span>
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => setDialogAction('ACCEPT')}>
                      <Icon name="userCheck" className="h-4 w-4" />
                      Accept &amp; create student
                    </Button>
                    <Button variant="secondary" onClick={() => setDialogAction('WAITLIST')}>
                      <Icon name="hourglass" className="h-4 w-4" />
                      Waitlist
                    </Button>
                    <Button variant="secondary" onClick={() => setDialogAction('REQUEST_DOCS')}>
                      <Icon name="send" className="h-4 w-4" />
                      Request documents
                    </Button>
                    <Button variant="danger" onClick={() => setDialogAction('REJECT')}>
                      <Icon name="x" className="h-4 w-4" />
                      Reject
                    </Button>
                  </div>
                </>
              )}
            </div>
          </Card>

          <DocumentChecklist
            documents={detail.documents}
            busyDocumentId={statusBusyId}
            onStatusChange={setDocumentStatus}
          />

          <Card>
            <CardHeader
              title="Activity"
              sub={
                detail.events.length === 0
                  ? 'Nothing recorded yet.'
                  : `${detail.events.length} recorded event${detail.events.length === 1 ? '' : 's'}`
              }
            />
            {detail.events.length === 0 ? (
              <div className="px-5 pb-5 text-[13px] text-ink-2">
                Applicant activity — submissions, uploads and decisions — is recorded here.
              </div>
            ) : (
              <ol className="px-5 pb-5">
                {detail.events.map((event) => (
                  <li key={event.id} className="flex gap-3 py-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-3" />
                    <div className="min-w-0">
                      <p className="text-[13px] text-ink">{event.label}</p>
                      <p className="mt-0.5 text-[12px] text-ink-3">
                        {stampLabel(event.at)}
                        {event.actorName ? ` · ${event.actorName}` : ''}
                      </p>
                      {event.note && <p className="mt-1 text-[12.5px] text-ink-2">{event.note}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      <DecisionDialog
        open={Boolean(dialogAction)}
        action={dialogAction}
        name={name}
        context={applicationLine(detail)}
        requirements={requestable.map((doc) => ({ code: doc.code, label: doc.label }))}
        sections={reviewSections}
        sectionsLoading={reviewSectionsLoading}
        onClose={() => setDialogAction(null)}
        onConfirm={submitDecision}
      />

      <ReopenDialog
        open={reopenOpen}
        name={name}
        alreadyProvisioned={Boolean(detail.provisionedStudentId)}
        onClose={() => setReopenOpen(false)}
        onConfirm={reopen}
      />
    </>
  );
}

function hasAny(values: Array<string | null | undefined>): boolean {
  return values.some((value) => Boolean(value && String(value).trim().length > 0));
}

function Row({ label, value, icon }: { label: string; value: string | null; icon?: IconName }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="inline-flex items-center gap-1.5 text-ink-2">
        {icon && <Icon name={icon} className="h-3.5 w-3.5 text-ink-3" />}
        {label}
      </dt>
      <dd className="max-w-[62%] text-right break-words text-ink">{value || '—'}</dd>
    </div>
  );
}
