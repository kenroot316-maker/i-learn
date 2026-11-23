import Link from 'next/link';
import { MODULES, PHASES, ROLE_LABELS } from '@aass/shared';
import { Badge } from '@/components/ui';

const PLATFORM_AREAS = [
  {
    title: 'People and identity',
    detail: 'Students, families, teachers, staff, and role-based access',
  },
  {
    title: 'Academic delivery',
    detail: 'Enrollment, class schedules, attendance, learning, and grades',
  },
  {
    title: 'Campus operations',
    detail: 'Admissions, finance, records, governance, and reporting',
  },
  {
    title: 'School community',
    detail: 'Family communication, announcements, and faith formation',
  },
];

const DIFFERENTIATORS = [
  {
    number: '01',
    title: 'One academic model',
    body: 'Junior High School, Senior High School, and College follow one level-aware academic foundation, with the right terms, grading, and records for each school level.',
  },
  {
    number: '02',
    title: 'Records that stay connected',
    body: 'Attendance, learner records, grades, enrollment, and school forms work from the same school data instead of separate spreadsheets and disconnected tools.',
  },
  {
    number: '03',
    title: 'Campus-aware by design',
    body: 'School networks can manage multiple campuses while each campus works within its own roles, features, and data permissions.',
  },
  {
    number: '04',
    title: 'A workspace for every role',
    body: 'Administrators, registrars, faculty, students, parents, and finance teams each have a focused workspace with access shaped by their responsibilities.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-40 border-b border-hairline bg-white">
        <nav className="mx-auto flex h-16 max-w-[1180px] items-center justify-between gap-4 px-5 sm:px-8">
          <Link href="/" className="flex min-w-0 flex-col leading-tight">
            <span className="text-[18px] font-bold tracking-[-0.035em] text-brand">I-LEARN</span>
            <span className="mt-0.5 text-[9px] font-semibold tracking-[0.14em] text-ink-3 uppercase">
              School operations platform
            </span>
          </Link>
          <div className="hidden items-center gap-7 text-[13px] font-semibold text-ink-2 md:flex">
            <a href="#platform" className="transition-colors hover:text-accent">Platform</a>
            <a href="#modules" className="transition-colors hover:text-accent">Modules</a>
            <a href="#roles" className="transition-colors hover:text-accent">Roles</a>
          </div>
          <div className="flex shrink-0 items-center gap-4">
            <Link
              href="/apply"
              className="hidden text-[13px] font-semibold text-accent transition-colors hover:text-accent-hover sm:inline"
            >
              Apply for admission
            </Link>
            <Link
              href="/sign-in"
              className="inline-flex h-10 items-center justify-center rounded-lg bg-brand px-4 text-[13px] font-semibold text-white transition-colors hover:bg-brand-strong"
            >
              Sign in
            </Link>
          </div>
        </nav>
      </header>

      <main>
        <section className="border-b border-hairline bg-canvas px-5 py-14 sm:px-8 sm:py-20">
          <div className="mx-auto grid max-w-[1180px] items-center gap-12 lg:grid-cols-[minmax(0,1.12fr)_minmax(320px,0.88fr)] lg:gap-16">
            <div className="max-w-[680px]">
              <p className="text-[11px] font-bold tracking-[0.15em] text-accent uppercase">
                Built for Philippine schools
              </p>
              <h1 className="mt-5 max-w-[660px] text-[42px] leading-[1.08] font-bold tracking-[-0.04em] text-brand sm:text-[54px]">
                School operations, brought together.
              </h1>
              <p className="mt-6 max-w-[610px] text-[16px] leading-8 text-ink-2 sm:text-[18px]">
                I-LEARN connects the people, academic work, and daily operations of a school in
                one dependable platform for Junior High School, Senior High School, and College.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/sign-in"
                  className="inline-flex h-11 items-center justify-center rounded-lg bg-brand px-5 text-[14px] font-semibold text-white transition-colors hover:bg-brand-strong"
                >
                  Open the portal
                </Link>
                <a
                  href="#platform"
                  className="inline-flex h-11 items-center justify-center rounded-lg border border-hairline bg-white px-5 text-[14px] font-semibold text-brand transition-colors hover:bg-surface"
                >
                  Explore the platform
                </a>
              </div>
              <p className="mt-5 text-[13px] text-ink-2">
                Enrolling a new student?{' '}
                <Link href="/apply" className="font-semibold text-accent hover:text-accent-hover">
                  Start an admission application
                </Link>
              </p>
            </div>

            <div className="rounded-2xl border border-hairline bg-white p-6 shadow-panel sm:p-7">
              <div className="flex items-start justify-between gap-4 border-b border-hairline pb-5">
                <div>
                  <p className="text-[10px] font-bold tracking-[0.14em] text-accent uppercase">
                    One connected system
                  </p>
                  <h2 className="mt-2 text-[20px] font-bold tracking-tight text-brand">
                    The whole school in view
                  </h2>
                </div>
                <span className="rounded-md bg-brand-subtle px-2.5 py-1 text-[11px] font-bold tracking-wide text-brand">
                  I-LEARN
                </span>
              </div>
              <div className="divide-y divide-hairline">
                {PLATFORM_AREAS.map((area) => (
                  <div key={area.title} className="py-4 first:pt-5 last:pb-1">
                    <h3 className="text-[14px] font-bold text-brand">{area.title}</h3>
                    <p className="mt-1 text-[13px] leading-6 text-ink-2">{area.detail}</p>
                  </div>
                ))}
              </div>
              <div className="mt-5 border-t border-hairline pt-4">
                <p className="text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase">
                  One platform · Role-based access · Campus-aware records
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="platform" className="bg-white px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1180px]">
            <div className="max-w-[640px]">
              <p className="text-[11px] font-bold tracking-[0.14em] text-accent uppercase">
                Designed around school work
              </p>
              <h2 className="mt-3 text-[30px] font-bold tracking-tight text-brand sm:text-[34px]">
                Practical by design. Connected by default.
              </h2>
              <p className="mt-3 text-[15px] leading-7 text-ink-2">
                The platform is organized around the work schools already do, with shared
                records and consistent tools across every role.
              </p>
            </div>
            <div className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2">
              {DIFFERENTIATORS.map((item) => (
                <article key={item.number} className="border-t border-hairline pt-5">
                  <p className="text-[11px] font-bold tracking-[0.1em] text-accent">{item.number}</p>
                  <h3 className="mt-2 text-[17px] font-bold tracking-tight text-brand">{item.title}</h3>
                  <p className="mt-2 max-w-[520px] text-[14px] leading-7 text-ink-2">{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="modules" className="bg-surface px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1180px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-[640px]">
                <p className="text-[11px] font-bold tracking-[0.14em] text-accent uppercase">
                  Platform coverage
                </p>
                <h2 className="mt-3 text-[30px] font-bold tracking-tight text-brand sm:text-[34px]">
                  Modules for the work of a school
                </h2>
                <p className="mt-3 text-[15px] leading-7 text-ink-2">
                  A connected set of school workflows, with delivery status shown clearly.
                </p>
              </div>
            </div>
            <div className="mt-8 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
              {MODULES.map((module) => (
                <article key={module.id} className="border-t border-hairline py-4">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-[14px] font-bold text-brand">{module.name}</h3>
                    <Badge tone={module.phase === 'future' ? 'gray' : 'blue'} className="shrink-0">
                      {module.phase}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-[13px] leading-6 text-ink-2">{module.summary}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-white px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1180px]">
            <p className="text-[11px] font-bold tracking-[0.14em] text-accent uppercase">
              Delivery roadmap
            </p>
            <h2 className="mt-3 text-[30px] font-bold tracking-tight text-brand sm:text-[34px]">
              Built in clear phases
            </h2>
            <div className="mt-8 grid gap-0 sm:grid-cols-2 lg:grid-cols-5">
              {PHASES.map((phase) => (
                <div key={phase.id} className="border-t border-hairline py-4 pr-5">
                  <p className="text-[11px] font-bold tracking-[0.1em] text-accent">{phase.id}</p>
                  <p className="mt-2 text-[14px] font-bold text-brand">{phase.name}</p>
                  <p className="mt-1 text-[12px] text-ink-2">{phase.window}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="roles" className="border-t border-hairline bg-canvas px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-[1180px]">
            <div className="max-w-[640px]">
              <p className="text-[11px] font-bold tracking-[0.14em] text-accent uppercase">
                Shared platform, focused workspaces
              </p>
              <h2 className="mt-3 text-[30px] font-bold tracking-tight text-brand sm:text-[34px]">
                One workspace for every role
              </h2>
              <p className="mt-3 text-[15px] leading-7 text-ink-2">
                Eleven canonical roles work from the same school platform, each with access
                matched to its responsibilities.
              </p>
            </div>
            <div className="mt-7 flex flex-wrap gap-2">
              {Object.values(ROLE_LABELS).map((role) => (
                <span
                  key={role}
                  className="inline-flex items-center rounded-full border border-hairline bg-white px-3.5 py-2 text-[12px] font-semibold text-ink-2"
                >
                  {role}
                </span>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-hairline bg-white px-5 py-7 sm:px-8">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[14px] font-bold tracking-tight text-brand">I-LEARN</p>
            <p className="mt-1 text-[11px] text-ink-3">
              School operations for Philippine campuses
            </p>
          </div>
          <div className="flex items-center gap-5 text-[13px] font-semibold">
            <Link href="/apply" className="text-ink-2 hover:text-accent">Apply for admission</Link>
            <Link href="/sign-in" className="text-accent hover:text-accent-hover">Sign in</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
