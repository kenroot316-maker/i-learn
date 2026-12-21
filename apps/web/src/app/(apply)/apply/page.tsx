'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, Skeleton } from '@/components/ui';
import { Countdown, LinkButton, Notice } from '@/components/vote/bits';
import { formatDate, formatDateTime } from '@/lib/format';
import { isPublicApiError } from '@/lib/public-api';
import { fetchCampus } from '@/lib/public-api';
import type { PublicCampusPayload } from '../_lib/types';
import { LEVELS, LEVEL_ORDER } from '../_lib/levels';
import { ApplyContainer, ApplyHead } from '../_components/shell';
import { ContactCard, InfoLine } from '../_components/bits';

/**
 * `/apply` — the landing.
 *
 * Three honest states, and the page must never pretend to be in a different one:
 *   - no code yet: ask for the campus code, and let a family check an existing
 *     application without one (checking needs a reference, not a campus);
 *   - a code that resolves: the campus card, the window's real state, and the doors;
 *   - a code that does not resolve, or a server that cannot answer: say so, and
 *     keep the way out visible.
 *
 * The window's state comes from the server already evaluated
 * (`AdmissionWindow.status = OPEN` AND now inside the dates). The client never
 * re-derives it from the dates — a phone with the wrong clock must not be shown
 * a form that the server will then refuse.
 */
export default function ApplyLandingPage() {
  // `useSearchParams` needs a Suspense boundary above it so the route can still
  // be prerendered; the fallback is the loading skeleton, which is what the page
  // would show a moment later anyway.
  return (
    <Suspense fallback={<LandingSkeleton />}>
      <ApplyLanding />
    </Suspense>
  );
}

type Resolution =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; payload: PublicCampusPayload }
  | { kind: 'unknown' }
  | { kind: 'error'; message: string };

function ApplyLanding() {
  const router = useRouter();
  const search = useSearchParams();
  const code = (search.get('code') ?? '').trim();
  const [typed, setTyped] = useState(code);
  const [resolution, setResolution] = useState<Resolution>(code ? { kind: 'loading' } : { kind: 'idle' });

  const load = useCallback(
    (wanted: string) => {
      if (!wanted) {
        setResolution({ kind: 'idle' });
        return;
      }
      setResolution({ kind: 'loading' });
      fetchCampus(wanted)
        .then((payload) => setResolution({ kind: 'loaded', payload }))
        .catch((e: unknown) => {
          if (isPublicApiError(e) && e.status === 404) {
            setResolution({ kind: 'unknown' });
            return;
          }
          setResolution({
            kind: 'error',
            message:
              e instanceof Error
                ? e.message
                : 'We could not reach the school. Check your connection and try again.',
          });
        });
    },
    [],
  );

  useEffect(() => {
    setTyped(code);
    load(code);
  }, [code, load]);

  function onSubmitCode(event: FormEvent) {
    event.preventDefault();
    const wanted = typed.trim();
    if (!wanted) return;
    router.push(`/apply?code=${encodeURIComponent(wanted)}`);
  }

  const payload = resolution.kind === 'loaded' ? resolution.payload : null;

  return (
    <ApplyContainer>
      <ApplyHead
        eyebrow="Admissions"
        title={payload ? `Apply to ${payload.campus.name}` : 'Apply to I-LEARN'}
        sub={
          payload
            ? payload.campus.intro?.trim() ||
              'Start a new application, or check one you have already sent.'
            : 'Enter your school’s campus code to begin. If you already have a reference number, you can check it right away.'
        }
      />

      {resolution.kind === 'loading' && !payload && <CampusSkeleton />}

      {(resolution.kind === 'idle' || resolution.kind === 'unknown') && (
        <Card className="mb-6">
          <CardHeader
            title={resolution.kind === 'unknown' ? 'We don’t know that code' : 'Your school’s code'}
            sub={
              resolution.kind === 'unknown'
                ? 'Check it with your school’s office — it is printed on the enrolment announcement.'
                : 'Your school gives every campus a short code. It is on the enrolment announcement, or you can ask the office.'
            }
          />
          <form onSubmit={onSubmitCode} className="space-y-4 px-5 pb-5">
            <Field
              label="Campus code"
              required
              error={
                resolution.kind === 'unknown'
                  ? 'We don’t recognise this code. A code that is wrong and a code we have never issued look the same to us — ask the office to confirm it.'
                  : undefined
              }
              hint={resolution.kind === 'idle' ? 'Letters and numbers, for example HRMAIN.' : undefined}
            >
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Campus code"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                className="font-mono uppercase"
              />
            </Field>
            <Button type="submit" size="lg" className="w-full" disabled={!typed.trim()}>
              Continue
            </Button>
          </form>
        </Card>
      )}

      {resolution.kind === 'error' && (
        <div className="mb-6 space-y-3">
          <ErrorNote>{resolution.message}</ErrorNote>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => load(code)}>
              <Icon name="refresh" className="h-4 w-4" />
              Try again
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setResolution({ kind: 'idle' });
                router.push('/apply');
              }}
            >
              Use a different code
            </Button>
          </div>
        </div>
      )}

      {payload && (
        <div className="space-y-6">
          <CampusCard payload={payload} />
          <WindowPanel payload={payload} />
          <Doors
            code={code}
            open={payload.window?.state === 'OPEN' && payload.intakePaused !== true}
            paused={payload.intakePaused === true}
            known
          />
          {payload.campus.contact?.phone || payload.campus.contact?.email ? (
            <ContactCard
              contact={payload.campus.contact}
              title="Questions about this school?"
              lead="Talk to the school office — they would rather answer than have you guess."
            />
          ) : null}
        </div>
      )}

      {!payload && resolution.kind !== 'loading' && <Doors code={code} open={false} />}
    </ApplyContainer>
  );
}

/* -------------------------------- campus card ------------------------------ */

/**
 * The banner card.
 *
 * With an image: the 16:6 art the campus uploaded, then the name and levels.
 * Without one: a **clean typographic card** — an icon tile, the name set large,
 * and the level badges — deliberately NOT an empty grey placeholder box, which
 * reads as a page that failed to load.
 */
function CampusCard({ payload }: { payload: PublicCampusPayload }) {
  const banner = payload.campus.bannerUrl;
  return (
    <Card className="overflow-hidden">
      {banner && (
        <div className="aspect-[16/6] w-full bg-surface">
          {/* A plain <img>: the URL is a directly-loadable public marketing asset,
              not a signed media URL (an applicant has no token to sign one with). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={banner} alt="" className="h-full w-full object-cover" />
        </div>
      )}
      <div className="p-5 sm:p-6">
        <div className="flex items-start gap-3.5">
          {!banner && (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface text-ink-2">
              <Icon name="graduationCap" className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-[24px] leading-tight font-semibold tracking-tight text-ink text-balance">
              {payload.campus.name}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {LEVEL_ORDER.filter((level) => payload.campus.levelTypes.includes(level)).map(
                (level) => (
                  <Badge key={level} tone="gray">
                    {LEVELS[level].label}
                  </Badge>
                ),
              )}
              <span className="font-mono text-[12px] text-ink-3">{payload.campus.code}</span>
            </div>
          </div>
        </div>
        {payload.campus.intro?.trim() && (
          <p className="mt-4 max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">
            {payload.campus.intro}
          </p>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------- window panel ------------------------------ */

function WindowPanel({ payload }: { payload: PublicCampusPayload }) {
  const window = payload.window;

  if (payload.intakePaused) {
    return (
      <Card>
        <CardHeader
          title={window?.name ?? 'Admissions intake'}
          sub="New applications are temporarily paused by the school office."
          action={<Badge tone="amber">Paused</Badge>}
        />
        <div className="space-y-4 px-5 pb-5">
          <Notice tone="warning">
            {payload.intakePauseMessage?.trim() ||
              'The school office has temporarily paused new applications. Please check back later.'}
          </Notice>
          <InfoLine icon="search">
            Applications already submitted can still be checked using the reference number and
            tracking code you received.
          </InfoLine>
        </div>
      </Card>
    );
  }

  if (!window) {
    return (
      <Card>
        <EmptyState
          icon="hourglass"
          title="This school is not accepting applications right now"
          body="There is no intake window open at the moment. The office can tell you when the next one opens."
        />
      </Card>
    );
  }

  if (window.state === 'OPEN') {
    return (
      <Card>
        <CardHeader
          title={window.name}
          sub={`Applications close on ${formatDate(window.closesAt)}.`}
          action={<Badge tone="green">Open</Badge>}
        />
        <div className="space-y-4 px-5 pb-5">
          {window.blurb?.trim() && (
            <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">
              {window.blurb}
            </p>
          )}
          <Notice tone="success">
            Applications are open now. You can save your answers as you go — nothing is submitted
            until you press the last button.
          </Notice>
        </div>
      </Card>
    );
  }

  if (window.state === 'NOT_YET_OPEN') {
    return (
      <Card>
        <CardHeader
          title={window.name}
          sub="Not open yet"
          action={<Badge tone="amber">Opens soon</Badge>}
        />
        <div className="space-y-4 px-5 pb-5">
          <Countdown to={window.opensAt} label={`${window.name} opens`} />
          <InfoLine icon="calendar">
            Opens {formatDateTime(window.opensAt)} and closes {formatDateTime(window.closesAt)}.
            Come back on the opening day and the form will be here.
          </InfoLine>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader title={window.name} sub="Closed" action={<Badge tone="gray">Closed</Badge>} />
      <EmptyState
        icon="hourglass"
        title="Applications for this window have closed"
        body={
          payload.nextWindow
            ? `The next window, ${payload.nextWindow.name}, opens on ${formatDate(payload.nextWindow.opensAt)}.`
            : 'The office can tell you when the next window opens.'
        }
      />
      <div className="px-5 pb-5">
        <InfoLine icon="calendar">
          This window ran from {formatDate(window.opensAt)} to {formatDate(window.closesAt)}. If you
          already sent an application, you can still check it below.
        </InfoLine>
      </div>
    </Card>
  );
}

/* ---------------------------------- doors --------------------------------- */

function Doors({
  code,
  open,
  known,
  paused = false,
}: {
  code: string;
  open: boolean;
  known?: boolean;
  paused?: boolean;
}) {
  const startHref = code
    ? `/apply/new?code=${encodeURIComponent(code)}`
    : '/apply';

  return (
    <Card>
      <CardHeader
        title="What would you like to do?"
        sub="Starting a new application takes about twenty minutes."
      />
      <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
        {open && code ? (
          <LinkButton href={startHref} size="lg" className="w-full">
            <Icon name="clipboardCheck" className="h-4 w-4" />
            Start an application
          </LinkButton>
        ) : (
          <div className="flex w-full items-center justify-center gap-2 rounded-apple border border-hairline bg-surface px-6 py-3 text-center text-[13px] font-medium text-ink-3">
            <Icon name="lock" className="h-4 w-4 shrink-0" />
            <span className="min-w-0">
              {/* Only claim "closed" once a campus window was actually resolved.
                  Before that, closed-ness is unknown and the message would read
                  as if applications were shut everywhere. */}
              {paused
                ? 'New applications are temporarily paused by the school office'
                : known && !open
                  ? 'Starting is closed right now'
                  : 'Enter your campus code above to begin'}
            </span>
          </div>
        )}

        <LinkButton href="/apply/status" variant="secondary" size="lg" className="w-full">
          <Icon name="search" className="h-4 w-4" />
          Check an application
        </LinkButton>
      </div>
      <div className="border-t border-hairline px-5 py-4">
        <InfoLine icon="key">
          To check an application you need its reference number and the tracking code you were
          shown when you submitted it.{' '}
          <Link href="/apply/status" className="font-medium text-accent hover:opacity-75">
            Find it
          </Link>
        </InfoLine>
      </div>
    </Card>
  );
}

/* -------------------------------- skeletons -------------------------------- */

function CampusSkeleton() {
  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <Skeleton className="aspect-[16/6] w-full rounded-none" />
        <div className="space-y-3 p-5">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </Card>
      <Card className="p-5">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="mt-3 h-4 w-full" />
      </Card>
    </div>
  );
}

function LandingSkeleton() {
  return (
    <ApplyContainer>
      <ApplyHead eyebrow="Admissions" title="Apply to I-LEARN" sub="Loading…" />
      <CampusSkeleton />
    </ApplyContainer>
  );
}
