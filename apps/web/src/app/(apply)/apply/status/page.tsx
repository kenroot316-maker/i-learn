'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, CardHeader, Field, Input, Skeleton } from '@/components/ui';
import { LinkButton, Notice } from '@/components/vote/bits';
import { formatDate, formatDateTime } from '@/lib/format';
import {
  deferDocument,
  fetchStatus,
  isPublicApiError,
  uploadDocument,
} from '@/lib/public-api';
import { ApplyContainer, ApplyHead } from '../../_components/shell';
import { ContactCard, Detail, DetailGrid, InfoLine } from '../../_components/bits';
import { DocumentChecklist } from '../../_components/documents';
import { readTracking, stashTracking } from '../../_lib/tracking';
import {
  LEVELS,
  applicantTypeLabel,
  gradeLabel,
  programLabel,
  strandLabel,
} from '../../_lib/levels';
import type { AdmissionStatus, DocumentView, StatusPayload } from '../../_lib/types';

/**
 * `/apply/status` — where a family checks progress and answers a request.
 *
 * The applicant's home base, and the only page they are expected to revisit, so
 * it is built to survive a refresh: the reference arrives in `?ref=`, and the
 * tracking code — which must never appear in a URL — is read from the same
 * session store the confirmation page wrote to. Reaching the page cold, without
 * either, still works: the form asks for both.
 *
 * Every miss is the same message. A wrong reference, a wrong code, and an
 * application that does not exist must be indistinguishable, so the page never
 * says "close" or "not found for that campus" — it says it could not find an
 * application with that reference and code, and points at the office.
 */
export default function StatusPage() {
  return (
    <Suspense fallback={<StatusSkeleton />}>
      <StatusView />
    </Suspense>
  );
}

const STATUS_META: Record<
  AdmissionStatus,
  { label: string; tone: 'gray' | 'green' | 'amber' | 'blue' | 'red' | 'purple' }
> = {
  DRAFT: { label: 'Not submitted', tone: 'gray' },
  SUBMITTED: { label: 'Submitted', tone: 'blue' },
  UNDER_REVIEW: { label: 'Under review', tone: 'blue' },
  NEEDS_DOCUMENTS: { label: 'Documents requested', tone: 'amber' },
  EXAM_SCHEDULED: { label: 'Exam scheduled', tone: 'purple' },
  WAITLISTED: { label: 'Waitlisted', tone: 'amber' },
  APPROVED: { label: 'Approved', tone: 'green' },
  REJECTED: { label: 'Not accepted', tone: 'red' },
  ENROLLED: { label: 'Enrolled', tone: 'green' },
  WITHDRAWN: { label: 'Withdrawn', tone: 'gray' },
  EXPIRED: { label: 'Expired', tone: 'gray' },
};

const STATUS_HELP: Record<AdmissionStatus, string> = {
  DRAFT: 'This application has not been submitted yet. Finish it from the link you started it from.',
  SUBMITTED: 'Your application is with the registrar. No action is needed right now.',
  UNDER_REVIEW: 'A registrar is reviewing this application.',
  NEEDS_DOCUMENTS: 'The registrar needs something more. Upload what is asked for below.',
  EXAM_SCHEDULED: 'An entrance exam has been scheduled. The details are below.',
  WAITLISTED: 'This application is on the waitlist. The school will contact you if a slot opens.',
  APPROVED: 'This application is approved. Enrolment details follow from the registrar.',
  REJECTED: 'This application was not accepted. The registrar’s note below explains why.',
  ENROLLED: 'This learner is enrolled. Welcome!',
  WITHDRAWN: 'This application was withdrawn.',
  EXPIRED: 'This application has expired. Please start a new one.',
};

type Phase = 'form' | 'loading' | 'error' | 'loaded';

function errMessage(e: unknown): string {
  return e instanceof Error && e.message
    ? e.message
    : 'We could not reach the school. Check your connection and try again.';
}

function StatusView() {
  const search = useSearchParams();
  const refParam = (search.get('ref') ?? '').trim();

  const [reference, setReference] = useState(refParam);
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const [payload, setPayload] = useState<StatusPayload | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const load = useCallback(async (wantedReference: string, wantedCode: string) => {
    setPhase('loading');
    setError('');
    try {
      const data = await fetchStatus(wantedReference, wantedCode);
      // Remember it so a refresh, or a return visit, does not ask again. This
      // never consumes — the status page is meant to be revisited.
      stashTracking({
        reference: wantedReference,
        code: wantedCode,
        learnerName: data.learner.fullName,
      });
      setPayload(data);
      setPhase('loaded');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e: unknown) {
      setPhase('error');
      setError(
        isPublicApiError(e) && e.status === 404
          ? 'We could not find an application with that reference number and tracking code. Check both — and if it still does not work, ask the school office, because we cannot tell you which part is wrong.'
          : errMessage(e),
      );
    }
  }, []);

  // Arriving with `?ref=` and a remembered code: check it straight away.
  useEffect(() => {
    if (!refParam) return;
    const claim = readTracking(refParam);
    if (!claim) return;
    setReference(claim.reference);
    setCode(claim.code);
    void load(claim.reference, claim.code);
  }, [refParam, load]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const wantedReference = reference.trim();
    const wantedCode = code.trim();
    if (!wantedReference || !wantedCode) return;
    void load(wantedReference, wantedCode);
  }

  const upload = useCallback(
    async (requirementCode: string, file: File) => {
      if (!payload) return;
      setBusyCode(requirementCode);
      try {
        const result = await uploadDocument(payload.reference, requirementCode, file, {
          trackingCode: code,
        });
        setPayload((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((doc) =>
                  doc.code === requirementCode ? { ...doc, ...result.document } : doc,
                ),
              }
            : prev,
        );
      } finally {
        setBusyCode(null);
      }
    },
    [payload, code],
  );

  const defer = useCallback(
    async (requirementCode: string) => {
      if (!payload) return;
      setBusyCode(requirementCode);
      try {
        const result = await deferDocument(payload.reference, requirementCode, {
          trackingCode: code,
        });
        setPayload((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((doc) =>
                  doc.code === requirementCode ? { ...doc, ...result.document } : doc,
                ),
              }
            : prev,
        );
      } finally {
        setBusyCode(null);
      }
    },
    [payload, code],
  );

  if (phase === 'loaded' && payload) {
    return <StatusResult payload={payload} busyCode={busyCode} onUpload={upload} onDefer={defer} onReset={() => {
      setPayload(null);
      setPhase('form');
      setCode('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }} />;
  }

  return (
    <ApplyContainer>
      <ApplyHead
        eyebrow="Admissions"
        title="Check an application"
        sub="Enter the reference number you were given and the tracking code you saved. You need both."
      />

      <Card className="mb-6">
        <CardHeader
          title="Where is my application?"
          sub="The registrar keeps this up to date as the application moves along."
        />
        <form onSubmit={onSubmit} className="space-y-4 px-5 pb-5">
          <Field label="Reference number" required hint="It looks like I-LEARN-2027-000482.">
            <Input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              placeholder="I-LEARN-2027-000482"
              className="font-mono"
            />
          </Field>
          <Field
            label="Tracking code"
            required
            hint="The long code shown once, when you submitted. It is not the reference number."
          >
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              placeholder="Tracking code"
              className="font-mono"
            />
          </Field>

          {phase === 'error' && error && (
            <p className="text-[13px] leading-relaxed text-danger">{error}</p>
          )}

          <Button
            type="submit"
            size="lg"
            className="w-full"
            loading={phase === 'loading'}
            disabled={!reference.trim() || !code.trim()}
          >
            <Icon name="search" className="h-4 w-4" />
            Check
          </Button>
        </form>
      </Card>

      <div className="space-y-5">
        <InfoLine icon="key">
          Lost the tracking code? It cannot be shown again — only a hash of it is stored. Call the
          school office with the learner’s full name and they can find the application for you.
        </InfoLine>
        <InfoLine icon="clock">
          Applications can be checked here even after the enrolment window closes.
        </InfoLine>
      </div>
    </ApplyContainer>
  );
}

/* --------------------------------- result ---------------------------------- */

function StatusResult({
  payload,
  busyCode,
  onUpload,
  onDefer,
  onReset,
}: {
  payload: StatusPayload;
  busyCode: string | null;
  onUpload: (code: string, file: File) => Promise<void>;
  onDefer: (code: string) => Promise<void>;
  onReset: () => void;
}) {
  const meta = STATUS_META[payload.status];
  const outstanding = payload.documents.filter(
    (doc) =>
      doc.required &&
      doc.mode === 'UPLOAD' &&
      !['UPLOADED', 'DEFERRED', 'WAIVED'].includes(doc.status),
  );
  const actionable: DocumentView[] = payload.documents;

  const levelDetail = (() => {
    const learner = payload.learner;
    if (learner.levelType === 'SHS') return `${gradeLabel(learner.gradeLevel)} · ${strandLabel(learner.program ?? '')}`;
    if (learner.levelType === 'COLLEGE') {
      return `${learner.gradeLevel} · ${programLabel(learner.program ?? '')}`;
    }
    return learner.gradeLevel ? gradeLabel(learner.gradeLevel) : '—';
  })();

  return (
    <ApplyContainer>
      <ApplyHead
        eyebrow={payload.campus.name}
        title={payload.learner.fullName || 'Your application'}
        sub={STATUS_HELP[payload.status]}
        actions={<Badge tone={meta.tone}>{meta.label}</Badge>}
      />

      <div className="space-y-6">
        <Card>
          <CardHeader title="The application" />
          <div className="px-5 pb-5">
            <DetailGrid>
              <Detail label="Reference number" value={payload.reference} />
              <Detail label="Status" value={meta.label} />
              <Detail
                label="Level"
                value={`${LEVELS[payload.learner.levelType].label} · ${levelDetail}`}
              />
              <Detail label="Applicant type" value={applicantTypeLabel(payload.learner.applicantType)} />
              <Detail
                label="Submitted"
                value={payload.submittedAt ? formatDateTime(payload.submittedAt) : 'Not yet submitted'}
              />
            </DetailGrid>
          </div>
        </Card>

        {payload.decisionNote && (
          <Card className="border-danger/20">
            <CardHeader
              title="From the registrar"
              sub="Shown to you exactly as it was written."
            />
            <div className="px-5 pb-5">
              <p className="text-[14px] leading-relaxed whitespace-pre-line text-ink">
                {payload.decisionNote}
              </p>
            </div>
          </Card>
        )}

        {payload.exam && (
          <Card>
            <CardHeader title="Entrance exam" action={<Badge tone="purple">Scheduled</Badge>} />
            <div className="px-5 pb-5">
              <DetailGrid>
                <Detail label="When" value={formatDateTime(payload.exam.scheduledAt)} />
                <Detail label="Venue" value={payload.exam.venue} />
                {payload.exam.notes && <Detail label="Notes" wide value={payload.exam.notes} />}
              </DetailGrid>
            </div>
          </Card>
        )}

        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">Documents</h2>
            {outstanding.length > 0 && (
              <Badge tone="amber">
                {outstanding.length} outstanding
              </Badge>
            )}
          </div>
          {payload.status === 'NEEDS_DOCUMENTS' && (
            <div className="mb-4">
              <Notice tone="warning">
                The registrar has asked for more. Upload what you have, or tell us you will bring it
                — you can enrol conditionally with an Affidavit of Undertaking.
              </Notice>
            </div>
          )}
          <DocumentChecklist
            items={actionable}
            busyCode={busyCode}
            onUpload={onUpload}
            onDefer={onDefer}
          />
        </div>

        {payload.documentsDeleteAfter && (
          <InfoLine icon="shield">
            Identity documents you uploaded are deleted after{' '}
            {formatDate(payload.documentsDeleteAfter)}.
          </InfoLine>
        )}

        <ContactCard
          contact={payload.campus.contact}
          title="Questions about this application?"
          lead="A person at the school can help faster than the page can."
        />

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onReset}>
            <Icon name="search" className="h-4 w-4" />
            Check a different application
          </Button>
          <LinkButton href="/apply" variant="ghost">
            Back to the start
          </LinkButton>
        </div>
      </div>
    </ApplyContainer>
  );
}

function StatusSkeleton() {
  return (
    <ApplyContainer>
      <ApplyHead eyebrow="Admissions" title="Check an application" />
      <Card className="h-64"><Skeleton className="h-full w-full" /></Card>
    </ApplyContainer>
  );
}
