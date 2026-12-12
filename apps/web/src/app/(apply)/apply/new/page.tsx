'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, Card, CardHeader, ErrorNote, Skeleton } from '@/components/ui';
import { LinkButton } from '@/components/vote/bits';
import {
  createDraft,
  deferDocument,
  fetchCampus,
  isPublicApiError,
  saveDraft,
  submitApplication,
  uploadDocument,
} from '@/lib/public-api';
import { ApplyContainer, ApplyHead } from '../../_components/shell';
import { ContactCard, Notice, StepProgress } from '../../_components/bits';
import { DocumentsStep, GuardianStep, LearnerStep, LevelStep, ReviewStep } from '../../_components/steps';
import {
  STEP_BLURBS,
  STEP_COUNT,
  STEP_TITLES,
  blockingDocuments,
  learnerName,
  toDocumentViews,
  validateStep,
} from '../../_components/fields';
import { clearDraft, emptyDraft, lastCampus, readDraft, rememberCampus, useLocalDraft } from '../../_lib/draft';
import { stashTracking } from '../../_lib/tracking';
import type { DocumentView, DraftInput, PublicCampusPayload } from '../../_lib/types';

/**
 * `/apply/new` — the wizard.
 *
 * One static route, five steps, no navigation between them: a family twenty
 * minutes into a form on a mid-range Android must not lose it to a route change
 * (a back gesture is a back-gesture away from an empty form) or to a tab
 * eviction. The answers live in one `DraftInput` object, written to
 * `localStorage` on every change by `useLocalDraft` and mirrored to the server
 * draft on a slow debounce; the step is part of the same snapshot, so a refresh
 * comes back to the same place in the form.
 *
 * The campus code arrives in `?code=` (the landing's link carries it) or, on a
 * bare refresh, from `lastCampus()`. It is a shared speed bump, not a
 * credential: it decides *which* campus's form you fill in, and nothing else.
 */
export default function NewApplicationPage() {
  // `useSearchParams` needs a Suspense boundary so the route can still be
  // prerendered; the fallback is the loading skeleton the page shows anyway.
  return (
    <Suspense fallback={<WizardSkeleton />}>
      <NewApplicationWizard />
    </Suspense>
  );
}

type Phase = 'nokey' | 'loading' | 'unknown' | 'error' | 'loaded';

function errMessage(e: unknown): string {
  return e instanceof Error && e.message
    ? e.message
    : 'Something went wrong. Check your connection and try again.';
}

function NewApplicationWizard() {
  const router = useRouter();
  const search = useSearchParams();
  const queryCode = (search.get('code') ?? '').trim();

  const [code, setCode] = useState(queryCode);
  const [phase, setPhase] = useState<Phase>(queryCode ? 'loading' : 'nokey');
  const [loadError, setLoadError] = useState('');
  const [payload, setPayload] = useState<PublicCampusPayload | null>(null);

  const [values, setValues] = useState<DraftInput>(emptyDraft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [step, setStep] = useState(1);
  const [consentName, setConsentName] = useState('');

  const [reference, setReference] = useState<string | null>(null);
  const [draftToken, setDraftToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [starting, setStarting] = useState(false);

  const [docOverrides, setDocOverrides] = useState<Record<string, DocumentView>>({});
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const campusCode = payload?.campus.code ?? code;
  const open = payload?.window?.state === 'OPEN' && payload?.intakePaused !== true;

  /* -------------------------- resolving the campus ------------------------- */

  // A code typed on the landing is remembered, so a later bare visit resumes.
  useEffect(() => {
    if (queryCode) {
      rememberCampus(queryCode);
      setCode(queryCode);
    }
  }, [queryCode]);

  // No code in the URL at all: fall back to the campus this device last used.
  useEffect(() => {
    if (code) return;
    const remembered = lastCampus();
    if (remembered) setCode(remembered);
  }, [code]);

  useEffect(() => {
    if (!code) {
      setPhase('nokey');
      return;
    }
    let cancelled = false;
    setPhase('loading');
    setLoadError('');
    fetchCampus(code)
      .then((loaded) => {
        if (cancelled) return;
        setPayload(loaded);
        setPhase('loaded');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (isPublicApiError(e) && e.status === 404) setPhase('unknown');
        else {
          setPhase('error');
          setLoadError(errMessage(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, reloadKey]);

  /* --------------------------- establishing a draft ------------------------ */

  useEffect(() => {
    if (!payload || !open || ready || starting) return;

    const snapshot = readDraft(payload.campus.code);
    if (snapshot?.reference && snapshot?.draftToken) {
      // Resume: a reload, or a return visit, puts every answer back.
      setValues(snapshot.values);
      setStep(snapshot.step);
      setReference(snapshot.reference);
      setDraftToken(snapshot.draftToken);
      setReady(true);
      return;
    }

    setStarting(true);
    createDraft(payload.campus.code)
      .then((created) => {
        setReference(created.reference);
        setDraftToken(created.draftToken);
        setReady(true);
      })
      .catch((e: unknown) => {
        setPhase('error');
        setLoadError(errMessage(e));
      })
      .finally(() => setStarting(false));
  }, [payload, open, ready, starting]);

  /* ------------------------------- persistence ----------------------------- */

  const { savedAt } = useLocalDraft({
    campusCode,
    reference,
    draftToken,
    step,
    values,
    // Off until the restore has run: a pristine form must never overwrite a
    // stored draft in the 400 ms before `readDraft` puts the answers back.
    enabled: ready,
  });

  // The server draft, kept in step on a slow debounce. Best-effort: the local
  // copy is what actually protects the family's twenty minutes of typing, and a
  // dropped PATCH must not interrupt them.
  const synced = useRef<string>('');
  useEffect(() => {
    if (!ready || !reference || !draftToken) return;
    const key = JSON.stringify(values);
    if (key === synced.current) return;
    const timer = window.setTimeout(() => {
      synced.current = key;
      saveDraft(reference, draftToken, values).catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [values, ready, reference, draftToken]);

  /* --------------------------------- edits --------------------------------- */

  // Clearing a field's error the moment it changes is the difference between an
  // error message and a nag.
  const patch = useCallback((next: Partial<DraftInput>) => {
    setValues((prev) => ({ ...prev, ...next }));
    setErrors((prev) => {
      const copy = { ...prev };
      for (const key of Object.keys(next)) delete copy[key];
      return copy;
    });
  }, []);

  /* ------------------------------ the checklist ---------------------------- */

  const requirements = payload?.requirements ?? [];
  const baseDocs = useMemo(
    () => toDocumentViews(requirements, values.levelType, values.applicantType),
    [requirements, values.levelType, values.applicantType],
  );
  const docs: DocumentView[] = useMemo(
    () => baseDocs.map((doc) => ({ ...doc, ...(docOverrides[doc.code] ?? {}) })),
    [baseDocs, docOverrides],
  );
  const blockers = blockingDocuments(docs);

  const upload = useCallback(
    async (requirementCode: string, file: File) => {
      if (!reference || !draftToken) throw new Error('Your draft is still starting. Try again in a moment.');
      setBusyCode(requirementCode);
      try {
        const result = await uploadDocument(reference, requirementCode, file, { draftToken });
        setDocOverrides((prev) => ({ ...prev, [requirementCode]: result.document }));
      } finally {
        setBusyCode(null);
      }
    },
    [reference, draftToken],
  );

  const defer = useCallback(
    async (requirementCode: string) => {
      if (!reference || !draftToken) throw new Error('Your draft is still starting. Try again in a moment.');
      setBusyCode(requirementCode);
      try {
        const result = await deferDocument(reference, requirementCode, { draftToken });
        setDocOverrides((prev) => ({ ...prev, [requirementCode]: result.document }));
      } finally {
        setBusyCode(null);
      }
    },
    [reference, draftToken],
  );

  /* ------------------------------- navigation ------------------------------ */

  function goNext() {
    const found = validateStep(step, values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setStep((current) => Math.min(STEP_COUNT, current + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goBack() {
    setErrors({});
    setStep((current) => Math.max(1, current - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submit() {
    const found = validateStep(STEP_COUNT, values);
    if (!consentName.trim()) {
      found.consentName = 'Type your full name to give consent.';
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!reference || !draftToken) {
      setSubmitError('The draft is not ready yet. Give it a moment and try again.');
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    try {
      const result = await submitApplication(reference, draftToken, {
        consentName: consentName.trim(),
        consentVersion: payload?.window?.privacyNoticeVersion ?? 'v1',
      });
      // Held only in memory + session storage, and shown exactly once.
      stashTracking({
        reference: result.reference,
        code: result.trackingCode,
        learnerName: learnerName(values),
      });
      clearDraft(campusCode);
      router.push(`/apply/submitted?ref=${encodeURIComponent(result.reference)}`);
    } catch (e: unknown) {
      setSubmitError(errMessage(e));
      setSubmitting(false);
    }
  }

  /* --------------------------------- render -------------------------------- */

  if (phase === 'nokey') {
    return (
      <ApplyContainer>
        <ApplyHead
          eyebrow="Admissions"
          title="Your school’s campus code"
          sub="A new application starts from your school’s page. Enter the code there and the form will open."
        />
        <Card className="mb-6">
          <CardHeader title="Start from the school’s page" />
          <div className="px-5 pb-5">
            <p className="text-[14px] leading-relaxed text-ink-2">
              The campus code is printed on the enrolment announcement, or the school office can give
              it to you. It decides which campus’s form you fill in.
            </p>
            <div className="mt-5">
              <LinkButton href="/apply" size="lg">
                <Icon name="key" className="h-4 w-4" />
                Enter a campus code
              </LinkButton>
            </div>
          </div>
        </Card>
      </ApplyContainer>
    );
  }

  if (phase === 'loading') return <WizardSkeleton />;

  if (phase === 'unknown' || phase === 'error') {
    const unknown = phase === 'unknown';
    return (
      <ApplyContainer>
        <ApplyHead
          eyebrow="Admissions"
          title={unknown ? 'We don’t know that code' : 'We could not open the form'}
        />
        <div className="space-y-4">
          <ErrorNote>
            {unknown
              ? 'A code that is wrong and a code that has no open application window look the same to us. Check the code with the school office.'
              : loadError}
          </ErrorNote>
          <div className="flex flex-wrap gap-2">
            {!unknown && (
              <Button variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>
                <Icon name="refresh" className="h-4 w-4" />
                Try again
              </Button>
            )}
            <LinkButton href="/apply" variant="secondary">
              Enter a campus code
            </LinkButton>
          </div>
        </div>
      </ApplyContainer>
    );
  }

  if (payload && !open) {
    return (
      <ApplyContainer>
        <ApplyHead
          eyebrow="Admissions"
          title={`Apply to ${payload.campus.name}`}
          sub={
            payload.intakePaused
              ? 'The school office has temporarily paused new applications.'
              : 'This campus is not accepting new applications right now.'
          }
        />
        <Card className="mb-6">
          <div className="px-5 py-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-ink-3">
              <Icon name="hourglass" className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold tracking-tight">
              {payload.intakePaused
                ? 'New application intake is paused'
                : 'There is no application window open'}
            </h3>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-ink-2">
              {payload.intakePaused
                ? payload.intakePauseMessage?.trim() ||
                  'The school office has temporarily paused new applications. Please check back later.'
                : payload.nextWindow
                  ? `The next window, ${payload.nextWindow.name}, opens soon. The office can tell you the date.`
                  : 'The office can tell you when the next enrolment window opens.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <LinkButton href="/apply" variant="secondary">
                Back
              </LinkButton>
              <LinkButton href="/apply/status" variant="secondary">
                Check an existing application
              </LinkButton>
            </div>
          </div>
        </Card>
        <ContactCard contact={payload.campus.contact} />
      </ApplyContainer>
    );
  }

  if (!ready || !payload) return <WizardSkeleton />;

  const stepProps = { values, set: patch, errors };

  return (
    <ApplyContainer>
      <ApplyHead
        eyebrow={payload.campus.name}
        title={STEP_TITLES[step - 1]}
        sub={STEP_BLURBS[step - 1]}
      />

      <div className="mb-6">
        <StepProgress step={step} total={STEP_COUNT} caption={STEP_TITLES[step - 1]} />
        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-3">
          <Icon name="check" className="h-3.5 w-3.5" />
          {savedAt ? 'Answers saved on this device' : 'Your answers save as you type'}
        </p>
      </div>

      {step === 1 && <LearnerStep {...stepProps} />}
      {step === 2 && <LevelStep {...stepProps} levelTypes={payload.campus.levelTypes} />}
      {step === 3 && <GuardianStep {...stepProps} />}
      {step === 4 && (
        <DocumentsStep
          items={docs}
          busyCode={busyCode}
          onUpload={upload}
          onDefer={defer}
          requirements={requirements}
        />
      )}
      {step === 5 && (
        <ReviewStep
          {...stepProps}
          consentName={consentName}
          onConsentName={(next) => {
            setConsentName(next);
            setErrors((prev) => {
              const copy = { ...prev };
              delete copy.consentName;
              return copy;
            });
          }}
          items={docs}
          privacyNoticeVersion={payload.window?.privacyNoticeVersion ?? 'v1'}
          retentionDays={payload.window?.documentsDeleteAfterDays ?? 30}
          contact={payload.campus.contact}
        />
      )}

      {submitError && (
        <div className="mt-6">
          <ErrorNote>{submitError}</ErrorNote>
        </div>
      )}

      {step === 5 && blockers.length > 0 && (
        <div className="mt-6">
          <Notice tone="warning">
            Some required documents are still outstanding. You can still submit and bring them later
            under an Affidavit of Undertaking — the registrar will see exactly which ones.
          </Notice>
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-hairline pt-5">
        {step > 1 && (
          <Button variant="secondary" onClick={goBack} disabled={submitting}>
            <Icon name="chevronLeft" className="h-4 w-4" />
            Back
          </Button>
        )}
        {step < STEP_COUNT ? (
          <Button onClick={goNext} className="min-w-0 flex-1 sm:flex-none">
            Continue
            <Icon name="chevronRight" className="h-4 w-4" />
          </Button>
        ) : (
          <Button
            onClick={() => void submit()}
            loading={submitting}
            className="min-w-0 flex-1 sm:flex-none"
          >
            <Icon name="send" className="h-4 w-4" />
            Submit application
          </Button>
        )}
        <span className="w-full text-[12px] text-ink-3 sm:w-auto">
          Nothing is sent until you press submit on the last step.
        </span>
      </div>

      <p className="mt-6 text-[12px] leading-relaxed text-ink-3">
        Need to stop? Close the page — your answers stay on this device and come back when you
        reopen the link. Nothing has been submitted yet.{' '}
        <Link href="/apply" className="font-medium text-accent hover:opacity-75">
          Back to the start
        </Link>
      </p>
    </ApplyContainer>
  );
}

/* -------------------------------- skeletons -------------------------------- */

function WizardSkeleton() {
  return (
    <ApplyContainer>
      <ApplyHead eyebrow="Admissions" title="Loading the form…" />
      <div className="space-y-6">
        <Card className="p-5">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="mt-3 h-1.5 w-full" />
        </Card>
        <Card className="space-y-5 p-5">
          <Skeleton className="h-4 w-1/4" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
        </Card>
      </div>
    </ApplyContainer>
  );
}
