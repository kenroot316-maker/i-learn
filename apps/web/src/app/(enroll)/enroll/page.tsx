'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { LinkButton } from '@/components/vote/bits';
import { formatDate } from '@/lib/format';
import { EnrollContainer, EnrollHead } from '../_components/shell';
import { fetchEnrollCampuses, isPublicApiError } from '../_lib/api';
import { LEVEL_ORDER, levelLabel } from '../_lib/levels';
import type { PublicCampusSummary } from '../_lib/types';

/**
 * `/enroll` — the public network landing.
 *
 * No code entry, no auth: a family picks a campus from the live list the API
 * publishes (GET /v1/enrollment/public/campuses), sees whether enrollment is
 * open there, and walks into `/enroll/[campusSlug]`. Families that already
 * hold a campus admission code keep their path into `/apply` — the code card
 * at the bottom is that bridge, not a second front door.
 */

type Resolution =
  | { kind: 'loading' }
  | { kind: 'loaded'; campuses: PublicCampusSummary[] }
  | { kind: 'error'; message: string };

export default function EnrollLandingPage() {
  const [resolution, setResolution] = useState<Resolution>({ kind: 'loading' });

  const load = useCallback(() => {
    setResolution({ kind: 'loading' });
    fetchEnrollCampuses()
      .then((campuses) => setResolution({ kind: 'loaded', campuses }))
      .catch((e: unknown) => {
        setResolution({
          kind: 'error',
          message:
            (isPublicApiError(e) && e.status === 0) || !(e instanceof Error)
              ? 'We could not reach the school. Check your connection and try again.'
              : e.message,
        });
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <EnrollContainer>
      <EnrollHead
        eyebrow="Enrollment"
        title="Enroll in an I-LEARN campus"
        sub="Enrollment made effortless — DepEd-aligned. Pick your campus, see what is open, and start the application in one sitting. No account needed."
      />

      {resolution.kind === 'loading' && <CampusGridSkeleton />}

      {resolution.kind === 'error' && (
        <div className="space-y-3">
          <ErrorNote>{resolution.message}</ErrorNote>
          <Button variant="secondary" onClick={load}>
            <Icon name="refresh" className="h-4 w-4" />
            Try again
          </Button>
        </div>
      )}

      {resolution.kind === 'loaded' && resolution.campuses.length === 0 && (
        <Card>
          <EmptyState
            icon="graduationCap"
            title="No campuses are listed yet"
            body="The network's campuses have not been published for enrollment. Please check back soon, or ask the school office."
          />
        </Card>
      )}

      {resolution.kind === 'loaded' && resolution.campuses.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
            {resolution.campuses.map((campus) => (
              <CampusCard key={campus.slug} campus={campus} />
            ))}
          </div>
          <CodeCard />
        </>
      )}
    </EnrollContainer>
  );
}

/* -------------------------------- campus card ------------------------------ */

function CampusCard({ campus }: { campus: PublicCampusSummary }) {
  const place = [campus.address, campus.city].filter(Boolean).join(' · ') || null;
  return (
    // The whole card eases on hover — a quiet signal that it is one destination,
    // not five separate widgets — while the CTA stays the only tap target.
    <Card className="flex flex-col overflow-hidden transition-colors duration-apple ease-apple hover:border-ink/25">
      {campus.heroUrl && (
        <div className="aspect-[16/7] w-full bg-surface">
          {/* A plain <img>: heroUrl is a directly-loadable public marketing asset
              served same-origin through the /v1 rewrite — a family has no token
              to sign one with, and the URL itself is the signed short-TTL one. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={campus.heroUrl} alt="" className="h-full w-full object-cover" />
        </div>
      )}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start gap-3">
          {!campus.heroUrl && (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">
              <Icon name="graduationCap" className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-[18px] leading-snug font-semibold tracking-tight text-ink">
              {campus.name}
            </h2>
            {place && (
              <p className="mt-1 flex items-start gap-1.5 text-[13px] text-ink-2">
                <Icon name="mapPin" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
                <span className="min-w-0">{place}</span>
              </p>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {LEVEL_ORDER.filter((level) => campus.levelTypes.includes(level)).map((level) => (
            <Badge key={level} tone="gray">
              {levelLabel(level)}
            </Badge>
          ))}
        </div>

        {/* flex-1 pushes the CTA to the card's foot, so every card in a row
            lines up its button regardless of how long the name or place is. */}
        <div className="mt-4 flex-1">
          {campus.openPeriod ? (
            <Badge tone="blue">
              <Icon name="checkCircle" className="mr-1 h-3.5 w-3.5" />
              Enrollment open
              {campus.openPeriod.closesAt ? ` · until ${formatDate(campus.openPeriod.closesAt)}` : ''}
            </Badge>
          ) : (
            <Badge tone="blue">
              Apply anytime
            </Badge>
          )}
        </div>

        <div className="mt-4">
          <LinkButton href={`/enroll/${campus.slug}`} className="w-full">
            Enroll at {campus.name}
          </LinkButton>
        </div>
      </div>
    </Card>
  );
}

/* --------------------------------- code card ------------------------------- */

/**
 * The bridge for families who arrived with a printed campus code. They do not
 * need this page at all — `/apply` is the door it opens — but a public landing
 * that hides the code path would strand them.
 */
function CodeCard() {
  return (
    <Card className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">
            <Icon name="key" className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">
              I have an enrollment code
            </h2>
            <p className="mt-1 max-w-[55ch] text-[13px] leading-relaxed text-ink-2">
              Every campus has a short code — it is on the enrollment announcement. Enter it to go
              straight to that campus&apos;s application form.
            </p>
          </div>
        </div>
        <LinkButton href="/apply" variant="secondary">
          Enter your code
        </LinkButton>
      </div>
      <div className="border-t border-hairline px-5 py-3.5 text-[12px] text-ink-3 sm:px-6">
        Already submitted?{' '}
        <Link href="/apply/status" className="font-medium text-accent hover:opacity-75">
          Check your application status&nbsp;&rsaquo;
        </Link>
      </div>
    </Card>
  );
}

/* --------------------------------- skeletons ------------------------------- */

function CampusGridSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <Card key={i} className="overflow-hidden">
          <Skeleton className="aspect-[16/7] w-full rounded-none" />
          <div className="space-y-3 p-5">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-10 w-full" />
          </div>
        </Card>
      ))}
    </div>
  );
}
