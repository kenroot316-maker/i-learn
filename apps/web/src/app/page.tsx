import Link from 'next/link';
import { MODULES, PHASES, ROLE_LABELS } from '@aass/shared';
import { Badge, Card } from '@/components/ui';
import { Icon } from '@/components/icons';

const DIFFERENTIATORS = [
  {
    icon: 'graduationCap' as const,
    title: 'One engine, three levels',
    body: 'Basic Ed (grades, quarters, written work, performance tasks, quarterly assessments) and College (programs, semesters, units, general weighted average) run on one academic engine — no forks.',
  },
  {
    icon: 'docText' as const,
    title: 'DepEd-aligned school forms',
    body: 'Print the student masterlist, daily attendance record, report cards, permanent records and promotion reports straight from live school data — no more manual forms.',
  },
  {
    icon: 'sparkle' as const,
    title: 'Faith formation, configurable — not forked',
    body: 'Catholic campuses get the full Faith Formation suite under strict data-ethics controls; non-Catholic campuses flip one toggle.',
  },
  {
    icon: 'calendar' as const,
    title: 'Built for the Philippine calendar',
    body: 'Foundation lands before enrollment season (Mar–May); Academic Core lands before first-quarter grade submission. The campus runs on I-LEARN, not around it.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-white">
      {/* Site nav */}
      <header className="sticky top-0 z-40 border-b border-hairline bg-white">
        <nav className="mx-auto flex h-11 max-w-[1024px] items-center justify-between px-6">
          <Link href="/" className="text-[15px] font-semibold tracking-tight">
            I-LEARN
          </Link>
          <div className="hidden items-center gap-8 text-[12px] text-ink-2 sm:flex">
            <a href="#platform" className="transition-colors hover:text-ink">
              Platform
            </a>
            <a href="#modules" className="transition-colors hover:text-ink">
              Modules
            </a>
            <a href="#phases" className="transition-colors hover:text-ink">
              Roadmap
            </a>
          </div>
          <div className="flex items-center gap-4">
            {/*
              The applicant portal's way in for desktop. It is `hidden ... sm:inline`
              because the header is the tightest row on the page and the hero line
              below covers the phone case — adding it here at phone width would put
              a third element in a row that is already close to 400px.
            */}
            <Link
              href="/apply"
              className="hidden text-[12px] font-medium text-accent transition-opacity hover:opacity-75 sm:inline"
            >
              Apply
            </Link>
            <Link
              href="/sign-in"
              className="rounded-full bg-ink px-4 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-black"
            >
              Sign in
            </Link>
          </div>
        </nav>
      </header>

      {/* Hero */}
      <section className="px-6 pt-24 pb-20 text-center sm:pt-32">
        <p className="text-[13px] font-semibold tracking-[0.12em] text-accent uppercase">
          Multi-tenant · Cloud SaaS · Philippines
        </p>
        <h1 className="mx-auto mt-4 max-w-3xl text-[44px] leading-[1.07] font-semibold tracking-tight text-ink sm:text-[56px]">
          One platform. Every level. Smart school operations.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-[19px] leading-relaxed text-ink-2">
          Junior High School, Senior High School, and College on one level-type-driven
          engine — for Catholic and non-Catholic school networks alike. Enterprise
          governance, DepEd/CHED compliance, and AI-assisted operations across every campus.
        </p>
        <div className="mt-8 flex items-center justify-center gap-6">
          <Link
            href="/sign-in"
            className="inline-flex h-12 items-center rounded-full bg-ink px-6 text-[15px] font-medium text-white transition-colors hover:bg-black"
          >
            Open the portal
          </Link>
          <a
            href="#platform"
            className="text-[15px] font-medium text-accent transition-opacity hover:opacity-75"
          >
            Learn more&nbsp;&rsaquo;
          </a>
        </div>
        {/*
          The M4 applicant portal is the one surface here a signed-out *family* uses,
          and until this line existed it was reachable only by typing the URL. It sits
          below the CTA row rather than inside it: a third button would push that row
          past 400px, and the two audiences are genuinely different — staff sign in,
          families apply.
        */}
        <p className="mt-6 text-[14px] text-ink-2">
          Enrolling a new student?{' '}
          <Link href="/apply" className="font-medium text-accent hover:opacity-75">
            Start an admission application&nbsp;&rsaquo;
          </Link>
        </p>
      </section>

      {/* Differentiators */}
      <section id="platform" className="bg-surface px-6 py-20">
        <div className="mx-auto max-w-[1024px]">
          <h2 className="text-center text-[32px] font-semibold tracking-tight">
            Built for how Philippine schools actually run
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-center text-[17px] text-ink-2">
            Four decisions that make I-LEARN different from a generic school app.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {DIFFERENTIATORS.map((d) => (
              <Card key={d.title} className="p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-ink">
                  <Icon name={d.icon} className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-[17px] font-semibold tracking-tight">{d.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{d.body}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Modules */}
      <section id="modules" className="px-6 py-20">
        <div className="mx-auto max-w-[1024px]">
          <h2 className="text-center text-[32px] font-semibold tracking-tight">
            Modules
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-center text-[17px] text-ink-2">
            Every module in the platform, with its delivery status.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((m) => (
              <Card key={m.id} className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[15px] font-semibold tracking-tight">{m.name}</span>
                  <Badge tone={m.phase === 'future' ? 'gray' : 'blue'}>{m.phase}</Badge>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{m.summary}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Phases */}
      <section id="phases" className="bg-surface px-6 py-20">
        <div className="mx-auto max-w-[1024px]">
          <h2 className="text-center text-[32px] font-semibold tracking-tight">
            Delivery phases
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {PHASES.map((p) => (
              <Card key={p.id} className="p-5">
                <p className="text-[13px] font-semibold text-accent">{p.id}</p>
                <p className="mt-1 text-[15px] font-medium tracking-tight">{p.name}</p>
                <p className="mt-1 text-[12px] text-ink-3">{p.window}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Roles */}
      <section className="px-6 py-20">
        <div className="mx-auto max-w-[1024px]">
          <h2 className="text-center text-[32px] font-semibold tracking-tight">
            A portal for every role
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-center text-[17px] text-ink-2">
            Eleven canonical roles, each with a focused workspace.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-2">
            {Object.values(ROLE_LABELS).map((r) => (
              <Badge key={r} tone="gray" className="!px-3.5 !py-1 !text-[13px]">
                {r}
              </Badge>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-hairline px-6 py-8">
        <div className="mx-auto flex max-w-[1024px] flex-wrap items-center justify-between gap-3 text-[12px] text-ink-3">
          <span>I-LEARN v0.2.0 · The school operating platform for Philippine campuses</span>
          <div className="flex items-center gap-4">
            <Link href="/apply" className="font-medium text-accent hover:opacity-75">
              Apply for admission
            </Link>
            <Link href="/sign-in" className="font-medium text-accent hover:opacity-75">
              Sign in →
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
