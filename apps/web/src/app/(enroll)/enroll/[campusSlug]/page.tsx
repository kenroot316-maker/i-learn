'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Skeleton,
  StatCard,
  Table,
  TableWrap,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@/components/ui';
import { LinkButton } from '@/components/vote/bits';
import { formatDate, formatPeso } from '@/lib/format';
import { EnrollContainer } from '../../_components/shell';
import { fetchEnrollCampus, isPublicApiError } from '../../_lib/api';
import {
  APPLICANT_TYPE_ORDER,
  applicantTypeLabel,
  feeCategoryLabel,
  LEVEL_ORDER,
  levelLabel,
  modeLabel,
} from '../../_lib/levels';
import type { PublicCampusDetail, PublicRequirement } from '../../_lib/types';
import { closesInLabel } from '../../_lib/when';

/**
 * `/enroll/[campusSlug]` — the per-campus public enrollment page.
 *
 * One campus, everything a family needs to decide and act, in DepEd order:
 * who/where the campus is, whether the enrollment period is open (with the
 * countdown and the new/returning chips), which admission windows run, how
 * enrolling works (3 steps), what documents each applicant type prepares, what
 * the fees look like per grade, and the two doors — start an application, or
 * check one already sent. Everything comes from the no-auth
 * `/v1/enrollment/public/campuses/:slug` endpoint; a 404 (or an unusable body)
 * is the same "Campus not found" state — the endpoint is a shared-404 by
 * contract, so the page never distinguishes "hidden" from "mis-typed".
 */

type Resolution =
  | { kind: 'loading' }
  | { kind: 'loaded'; detail: PublicCampusDetail }
  | { kind: 'notfound' }
  | { kind: 'error'; message: string };

export default function CampusEnrollPage() {
  const params = useParams<{ campusSlug: string }>();
  const slug = typeof params?.campusSlug === 'string' ? params.campusSlug : '';
  const [resolution, setResolution] = useState<Resolution>({ kind: 'loading' });

  const load = useCallback(() => {
    if (!slug) return;
    setResolution({ kind: 'loading' });
    fetchEnrollCampus(slug)
      .then((detail) =>
        setResolution(detail ? { kind: 'loaded', detail } : { kind: 'notfound' }),
      )
      .catch((e: unknown) => {
        setResolution({
          kind: 'error',
          message:
            (isPublicApiError(e) && e.status === 0) || !(e instanceof Error)
              ? 'We could not reach the school. Check your connection and try again.'
              : e.message,
        });
      });
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <EnrollContainer>
      {resolution.kind === 'loading' && <DetailSkeleton />}

      {resolution.kind === 'notfound' && (
        <Card>
          <EmptyState
            icon="mapPin"
            title="Campus not found"
            body="We don't have a campus at this address. Pick from the network's campuses instead."
            action={
              <LinkButton href="/enroll" variant="secondary">
                All campuses
              </LinkButton>
            }
          />
        </Card>
      )}

      {resolution.kind === 'error' && (
        <div className="space-y-3">
          <ErrorNote>{resolution.message}</ErrorNote>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={load}>
              <Icon name="refresh" className="h-4 w-4" />
              Try again
            </Button>
            <LinkButton href="/enroll" variant="ghost">
              All campuses
            </LinkButton>
          </div>
        </div>
      )}

      {resolution.kind === 'loaded' && <CampusPage detail={resolution.detail} />}
    </EnrollContainer>
  );
}

/* ------------------------------- page assembly ------------------------------ */

function CampusPage({ detail }: { detail: PublicCampusDetail }) {
  const applyHref = detail.admissionCode
    ? `/apply?code=${encodeURIComponent(detail.admissionCode)}`
    : '/apply';

  return (
    // `pb-24 sm:pb-0` clears the sticky mobile CTA below, so the last card is
    // never half-hidden behind it when a family scrolls to the foot.
    <div className="space-y-6 pb-24 sm:pb-0">
      <Hero detail={detail} />

      {/* The two doors, right under the hero — a family should never scroll to act. */}
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
        <LinkButton href={applyHref} size="lg" className="w-full">
          <Icon name="clipboardCheck" className="h-4 w-4" />
          Start application
        </LinkButton>
        <LinkButton href="/apply/status" variant="secondary" size="lg" className="w-full">
          <Icon name="search" className="h-4 w-4" />
          Check an application
        </LinkButton>
      </div>

      <PeriodBanner detail={detail} />
      {detail.windowBlurb && (
        <Card className="border-accent/30 bg-accent-subtle/40">
          <p className="px-5 py-4 text-[13px] leading-relaxed text-ink">{detail.windowBlurb}</p>
        </Card>
      )}
      <WindowsCard detail={detail} />
      <StepsStrip />
      <RequirementsCard requirements={detail.requirements} />
      <FeesCard detail={detail} />
      <StatsStrip detail={detail} />

      {/* The doors again, after the details — where a careful reader finishes. */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">
              Ready to enroll at {detail.name}?
            </h2>
            <p className="mt-1 text-[13px] text-ink-2">
              The application saves as you go — nothing is sent until you press the last button.
            </p>
          </div>
          <LinkButton href={applyHref}>Start application</LinkButton>
        </div>
      </Card>

      {/* Sticky on a phone only: however far down the fees a family has read,
          the primary action is one thumb-press away. The hero and the doors
          above already carry it for pointer devices. Opaque white fill — the
          blur ban (this group is the public half; no backdrop-blur anywhere). */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-white px-4 py-3 shadow-apple-sm sm:hidden">
        <LinkButton href={applyHref} size="lg" className="w-full">
          <Icon name="clipboardCheck" className="h-4 w-4" />
          Start application
        </LinkButton>
      </div>

      <JsonLd detail={detail} />
    </div>
  );
}

/* ----------------------------------- hero ---------------------------------- */

function Hero({ detail }: { detail: PublicCampusDetail }) {
  const place = [detail.address, detail.city].filter(Boolean).join(', ');
  const contacts = [
    { icon: 'mapPin' as const, text: place },
    { icon: 'phone' as const, text: detail.phone },
    { icon: 'mail' as const, text: detail.email },
  ].filter((line): line is { icon: 'mapPin' | 'phone' | 'mail'; text: string } => Boolean(line.text));

  /* Over a campus photo a flat black scrim holds the band dark, so the overlay
     text stays white. Without a photo the band is `bg-ink` (near-black), so
     the text rides text-white to stay legible — the same contract every other
     ink-filled control in this repo runs on. */
  const onPhoto = Boolean(detail.heroUrl);
  const inkTitle = onPhoto ? 'text-white' : 'text-white';
  const inkMuted = onPhoto ? 'text-white/85' : 'text-white/85';
  // Plain text, no outline chips: the level list is data, and boxes around
  // words are decoration — dot-separated plain text keeps it legible on both
  // the photo scrim and the ink band.

  return (
    <div className="relative overflow-hidden rounded-2xl border border-hairline bg-ink">
      {detail.heroUrl && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={detail.heroUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          {/* Flat scrim (no gradient): one even black wash keeps the white
              title legible over arbitrary campus photos. */}
          <div className="absolute inset-0 bg-black/40" />
        </>
      )}
      <div className="relative px-5 py-8 sm:px-8 sm:py-12">
        <p className={`text-[12px] font-medium tracking-wide ${inkMuted}`}>
          {LEVEL_ORDER.filter((level) => detail.levelTypes.includes(level))
            .map((level) => levelLabel(level))
            .join('  ·  ')}
        </p>
        <h1 className={`mt-3 max-w-2xl text-[30px] leading-tight font-semibold tracking-tight text-balance sm:text-[38px] ${inkTitle}`}>
          {detail.name}
        </h1>
        {contacts.length > 0 && (
          <ul className={`mt-4 flex flex-col gap-1.5 text-[13px] sm:flex-row sm:flex-wrap sm:gap-x-5 ${inkMuted}`}>
            {contacts.map((line) => (
              <li key={line.icon} className="flex min-w-0 items-start gap-1.5">
                <Icon name={line.icon} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {/* Phone and email are real links — a family on the phone this
                    page is designed for should tap-to-call, the way the apply
                    half's ContactCard already works. Address stays plain text. */}
                {line.icon === 'phone' ? (
                  <a
                    href={`tel:${line.text.replace(/\s+/g, '')}`}
                    className="min-w-0 underline-offset-2 hover:underline"
                  >
                    {line.text}
                  </a>
                ) : line.icon === 'mail' ? (
                  <a
                    href={`mailto:${line.text}`}
                    className="min-w-0 break-all underline-offset-2 hover:underline"
                  >
                    {line.text}
                  </a>
                ) : (
                  <span className="min-w-0">{line.text}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ period banner ------------------------------ */

function PeriodBanner({ detail }: { detail: PublicCampusDetail }) {
  const period = detail.openPeriod;

  if (!period) {
    return (
      <Card>
        <EmptyState
          icon="hourglass"
          title="Enrollment is not open right now"
          body="There is no enrollment period open at this campus yet. Applications for admission may still be accepted — the windows below, or the school office, tell you when."
        />
      </Card>
    );
  }

  const countdown = closesInLabel(period.closesAt);
  const chips = [
    { label: 'New students', ok: period.acceptingNew },
    { label: 'Returning students', ok: period.acceptingReturning },
  ];

  return (
    <Card>
      <CardHeader
        title={period.name}
        sub={`Enrollment period${period.closesAt ? ` · closes ${formatDate(period.closesAt)}` : ''}`}
        action={<Badge tone="blue">Open</Badge>}
      />
      <div className="space-y-4 px-5 pb-5 sm:px-6">
        {countdown && (
          <p className="flex items-center gap-2 text-[14px] font-medium text-ink">
            <Icon name="timer" className="h-4 w-4 text-ink-2" />
            {countdown}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <Badge key={chip.label} tone={chip.ok === false ? 'gray' : 'blue'}>
              {chip.label} {chip.ok === false ? '—' : '✓'}
            </Badge>
          ))}
        </div>
      </div>
    </Card>
  );
}

/* ---------------------------- admission windows ---------------------------- */

function WindowsCard({ detail }: { detail: PublicCampusDetail }) {
  if (detail.openWindows.length === 0) return null;
  return (
    <Card>
      <CardHeader
        title="Admission windows"
        sub="Intake windows for new applicants — applications are made through the campus code."
      />
      <ul className="divide-y divide-hairline border-t border-hairline">
        {detail.openWindows.map((window) => (
          <li key={window.name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5 sm:px-6">
            <div className="min-w-0">
              <p className="text-[14px] font-medium text-ink">{window.name}</p>
              <p className="mt-0.5 text-[12px] text-ink-2">
                {window.closesAt ? `Closes ${formatDate(window.closesAt)}` : 'No close date published'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {window.levelTypes.map((level) => (
                <Badge key={level} tone="gray">
                  {/* levelLabel, not the raw enum — the same vocabulary every
                      other badge on this page speaks. */}
                  {levelLabel(level)}
                </Badge>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ------------------------------ how to enroll ------------------------------ */

const STEPS: Array<{ icon: 'docText' | 'clipboardCheck' | 'banknote'; title: string; body: string }> = [
  {
    icon: 'docText',
    title: 'Submit an application',
    body: "Fill the online form with your learner's details and upload the documents. It saves as you go — you can come back to it.",
  },
  {
    icon: 'clipboardCheck',
    title: 'Registrar review',
    body: 'The campus registrar checks the application and its documents, and may ask for anything still missing.',
  },
  {
    icon: 'banknote',
    title: 'Enroll & pay',
    body: "Once accepted, your learner's section is assigned and an enrollment-fee assessment is prepared — settle it with the business office.",
  },
];

function StepsStrip() {
  return (
    <section aria-label="How to enroll">
      <div className="grid gap-4 sm:grid-cols-3">
        {STEPS.map((step, index) => (
          <Card key={step.title} className="p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-[14px] font-semibold text-white">
                {index + 1}
              </span>
              <Icon name={step.icon} className="h-5 w-5 text-ink-2" />
            </div>
            <h3 className="mt-3.5 text-[15px] font-semibold tracking-tight text-ink">{step.title}</h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{step.body}</p>
          </Card>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------- requirements ------------------------------ */

/**
 * The checklist preview, grouped the way a family reads it — by what THEY are.
 * The API sends labels and modes only (never a family's documents), so this is
 * safe to publish. A requirement asked of several applicant types appears in
 * each of their groups.
 */
function RequirementsCard({ requirements }: { requirements: PublicRequirement[] }) {
  if (requirements.length === 0) {
    return (
      <Card>
        <CardHeader
          title="Requirements"
          sub="The registrar has not published a requirements checklist for this campus yet — the office will tell you what to prepare."
        />
      </Card>
    );
  }

  const groups = APPLICANT_TYPE_ORDER.map((type) => ({
    type,
    rows: requirements.filter((requirement) => requirement.applicantTypes.includes(type)),
  })).filter((group) => group.rows.length > 0);

  // A requirement addressed to no known applicant type still gets shown —
  // under a plain "For all applicants" heading rather than dropped.
  const knownTypes: readonly string[] = APPLICANT_TYPE_ORDER;
  const orphanRows = requirements.filter((requirement) =>
    requirement.applicantTypes.every((type) => !knownTypes.includes(type)),
  );

  return (
    <Card>
      <CardHeader
        title="Requirements checklist"
        sub="What to prepare before you start — grouped by the kind of applicant you are."
      />
      <div className="space-y-5 border-t border-hairline px-5 py-5 sm:px-6">
        {groups.map((group) => (
          <div key={group.type}>
            <p className="text-[13px] font-semibold tracking-tight text-ink">
              {applicantTypeLabel(group.type)}
            </p>
            <ul className="mt-2 space-y-1.5">
              {group.rows.map((requirement) => (
                <RequirementRow key={`${group.type}-${requirement.code}`} requirement={requirement} />
              ))}
            </ul>
          </div>
        ))}
        {orphanRows.length > 0 && (
          <div>
            <p className="text-[13px] font-semibold tracking-tight text-ink">For all applicants</p>
            <ul className="mt-2 space-y-1.5">
              {orphanRows.map((requirement) => (
                <RequirementRow key={requirement.code} requirement={requirement} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}

function RequirementRow({ requirement }: { requirement: PublicRequirement }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <span className="min-w-0 text-[13px] text-ink">{requirement.label}</span>
      <Badge tone={requirement.mode === 'DECLARE' ? 'purple' : requirement.mode === 'SCHOOL_REQUESTS' ? 'amber' : 'blue'}>
        {modeLabel(requirement.mode)}
      </Badge>
    </li>
  );
}

/* ---------------------------------- fees ----------------------------------- */

function FeesCard({ detail }: { detail: PublicCampusDetail }) {
  const fees = [...detail.fees].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));

  return (
    <Card>
      <CardHeader
        title="Fee summary"
        sub="Published fee items by grade level. Amounts are per school year; the business office confirms the final assessment."
      />
      {fees.length === 0 ? (
        <div className="border-t border-hairline px-5 py-5 sm:px-6">
          <p className="text-[13px] text-ink-2">
            The fee schedule for this campus has not been published yet. The business office can
            give you the current rates.
          </p>
        </div>
      ) : (
        <div className="max-h-96 overflow-y-auto border-t border-hairline">
          <TableWrap className="rounded-none border-0">
            <Table>
              <THead>
                <TR>
                  <TH>Fee</TH>
                  <TH>Grade level</TH>
                  <TH>Category</TH>
                  <TH align="right">Amount</TH>
                </TR>
              </THead>
              <TBody>
                {fees.map((fee, index) => (
                  <TR key={`${fee.name}-${fee.gradeLevel ?? 'all'}-${index}`}>
                    <TD className="font-medium text-ink">{fee.name}</TD>
                    <TD className="text-ink-2">{fee.gradeLevel ?? 'All levels'}</TD>
                    <TD>
                      <Badge tone="gray">{feeCategoryLabel(fee.category)}</Badge>
                    </TD>
                    <TD align="right" className="font-medium tabular-nums text-ink">
                      {fee.amount === null ? '—' : formatPeso(fee.amount)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </div>
      )}
    </Card>
  );
}

/* ---------------------------------- stats ---------------------------------- */

function StatsStrip({ detail }: { detail: PublicCampusDetail }) {
  const { sections, seats, filled } = detail.stats;
  if (sections === null && seats === null && filled === null) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <StatCard label="Sections" value={sections ?? '—'} icon="bookOpen" />
      <StatCard label="Seats" value={seats ?? '—'} icon="grid" hint="Capacity across all sections" />
      <StatCard
        label="Seats filled"
        value={filled ?? '—'}
        icon="users"
        hint={seats !== null && filled !== null && seats > 0 ? `${Math.round((filled / seats) * 100)}% full` : undefined}
      />
    </div>
  );
}

/* ---------------------------------- JSON-LD -------------------------------- */

/**
 * School schema (schema.org) for search engines. Only public marketing facts —
 * the same data visible on the page — never fees' internal ids or anything
 * applicant-related.
 */
function JsonLd({ detail }: { detail: PublicCampusDetail }) {
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'School',
    name: detail.name,
    // NOTE: no `url` property — schema.org requires an ABSOLUTE URL and this
    // client component has no site-origin constant to build one from (the
    // page's own canonical URL carries this job).
  };
  const address: Record<string, unknown> = { '@type': 'PostalAddress', addressCountry: 'PH' };
  if (detail.address) address.streetAddress = detail.address;
  if (detail.city) address.addressLocality = detail.city;
  data.address = address;
  if (detail.phone) data.telephone = detail.phone;
  if (detail.email) data.email = detail.email;

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

/* --------------------------------- skeletons ------------------------------- */

function DetailSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <Skeleton className="h-44 w-full rounded-2xl" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Skeleton className="h-12 rounded-apple" />
        <Skeleton className="h-12 rounded-apple" />
      </div>
      <Card className="p-5">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="mt-3 h-4 w-full" />
        <Skeleton className="mt-2 h-4 w-2/3" />
      </Card>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="p-5">
            <Skeleton className="h-9 w-9 rounded-xl" />
            <Skeleton className="mt-3 h-4 w-2/3" />
            <Skeleton className="mt-2 h-4 w-full" />
          </Card>
        ))}
      </div>
    </div>
  );
}
