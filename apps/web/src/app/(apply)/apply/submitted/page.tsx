'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Icon } from '@/components/icons';
import { Card, CardHeader, EmptyState, Skeleton } from '@/components/ui';
import { LinkButton, Notice } from '@/components/vote/bits';
import { ApplyContainer, ApplyHead } from '../../_components/shell';
import { InfoLine, TokenBlock } from '../../_components/bits';
import { takeTrackingOnce } from '../../_lib/tracking';

/**
 * `/apply/submitted` — the one place the tracking code is ever shown.
 *
 * `takeTrackingOnce(reference)` reads the code out of session storage and
 * **removes it** on first read, keeping it only in a module-level map so React's
 * StrictMode double-mount does not blank the page. A reload therefore lands on
 * the honest "already shown" state — the API stores nothing but the code's
 * SHA-256, so there genuinely is no way to display it twice. Pretending
 * otherwise would be the bug; this is the same pattern the vote receipt uses,
 * and for the same reason.
 */
export default function SubmittedPage() {
  return (
    <Suspense fallback={<SubmittedSkeleton />}>
      <SubmittedView />
    </Suspense>
  );
}

function SubmittedView() {
  const search = useSearchParams();
  const reference = (search.get('ref') ?? '').trim();
  // Read exactly once, during the first render of this page view.
  const [claim] = useState(() => (reference ? takeTrackingOnce(reference) : null));

  if (!claim) {
    return (
      <ApplyContainer>
        <ApplyHead
          eyebrow="Admissions"
          title="This code has already been shown"
          sub="The tracking code is displayed once, at the moment you submit, and is never stored anywhere it could be shown again."
        />
        <Card className="mb-6">
          <EmptyState
            icon="shield"
            title="The code was shown once, and only once"
            body="If you saved it, you can still check your application with it. If you lost it, contact the school office — your application itself is unaffected, and the school still has it."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <LinkButton href="/apply/status">Check an application</LinkButton>
                <LinkButton href="/apply" variant="secondary">
                  Back to the start
                </LinkButton>
              </div>
            }
          />
        </Card>
      </ApplyContainer>
    );
  }

  return (
    <ApplyContainer>
      <ApplyHead
        eyebrow="Application received"
        title="Your application is in"
        sub={
          claim.learnerName
            ? `We have ${claim.learnerName}’s application. Keep the tracking code below — it is the only way to check or update it.`
            : 'Keep the tracking code below — it is the only way to check or update your application.'
        }
      />

      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Your tracking code"
            sub="Shown once. Write it down, or paste it somewhere you will still have it next term."
            action={<Icon name="key" className="h-5 w-5 text-ink-3" />}
          />
          <div className="space-y-5 px-5 pb-5">
            <TokenBlock label="Reference number" value={claim.reference} />
            <TokenBlock
              label="Tracking code"
              value={claim.code}
              tone="strong"
              hint="You will need both the reference number and this code to check your application."
            />
          </div>
        </Card>

        <Notice tone="warning">
          This code cannot be shown again — not by you, and not by the school, because only a hash of
          it is stored. If you lose it, the office can still find your application by the learner’s
          name.
        </Notice>

        <Card>
          <CardHeader title="What happens next" />
          <ul className="divide-y divide-hairline border-t border-hairline text-[13px]">
            <li className="flex items-start gap-3 px-5 py-4 text-ink-2">
              <Icon name="inbox" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              <span className="min-w-0">
                <span className="font-medium text-ink">The registrar reviews it.</span> No action
                is needed from you while that happens.
              </span>
            </li>
            <li className="flex items-start gap-3 px-5 py-4 text-ink-2">
              <Icon name="doc" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              <span className="min-w-0">
                <span className="font-medium text-ink">They may ask for something.</span> If a
                document is requested, the status page will show it and you can upload it there.
              </span>
            </li>
            <li className="flex items-start gap-3 px-5 py-4 text-ink-2">
              <Icon name="search" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              <span className="min-w-0">
                <span className="font-medium text-ink">You can check any time.</span> Use the
                reference number and the code above on the check page.
              </span>
            </li>
          </ul>
        </Card>

        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/apply/status?ref=${encodeURIComponent(claim.reference)}`} size="lg">
            <Icon name="search" className="h-4 w-4" />
            Check your application
          </LinkButton>
        </div>

        <InfoLine icon="shield">
          Identity documents you uploaded are deleted once your application has been decided and the
          retention period has passed.
        </InfoLine>
      </div>
    </ApplyContainer>
  );
}

function SubmittedSkeleton() {
  return (
    <ApplyContainer>
      <ApplyHead eyebrow="Application received" title="Loading…" />
      <Card className="h-48"><Skeleton className="h-full w-full" /></Card>
    </ApplyContainer>
  );
}
