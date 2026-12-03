# I-LEARN — School Management System

Cloud-based, multi-tenant SaaS for Philippine school networks — **JHS (G7–10), SHS (G11–12), and College on one level-type-driven engine**, serving Catholic and non-Catholic campuses from a single configurable platform.

> **Live production operations:** I-LEARN runs at [i-learn-ten.vercel.app](https://i-learn-ten.vercel.app) with its own API and Neon database. Start with [NEXT-STEPS.md](NEXT-STEPS.md) for the real first-campus launch checklist and [docs/production-readiness.md](docs/production-readiness.md) for the verified deployment, database, RLS, CI, payment and recovery status. The dated implementation notes below are historical milestones, not the current live tenant setup.

- **Planning package** (v1.0, 6 documents): [`docs/`](docs/README.md) — vision, processes, features, architecture, security, roadmap
- **Status**: P1 complete (45 pages, 84 routes, verified live). **Phase 2 complete — all four subsystems shipped and verified live** (2026-10-13): foundation + profiles, **elections** (57-check anti-cheat matrix), **academic tasks** (129 checks), and **ID-scan attendance 2.0** (106 checks). **2026-10-14 session**: M4 **Admissions shipped end-to-end** (public 5-step wizard + registrar desk + decision flow, verify matrices in `scripts/verify/admissions*.mjs`), **68 web routes**, **164 API unit tests** (7 suites), RLS **43 policies / 43 tables**, `db:rls` is now portable (`scripts/db/apply-rls.mjs`), **Vercel deployment kit** (`DEPLOY.md` + `scripts/deploy/`, Neon Postgres — Turso is ruled out, see `docs/DEEP-ANALYSIS-2026-10-14.md` §5), **admin-triggered password reset** (`PATCH /v1/users/:id/password`, generated one-time secrets), error/not-found boundaries, demo credentials behind `NEXT_PUBLIC_DEMO_MODE`. Browser pass: 18 key routes render clean, 0 console errors, no phone-width overflow on checked routes. See `docs/agents/SESSION-STATE.md` (authoritative), `docs/agents/SHARED-MEMORY.md`, and `docs/agents/DESIGN-SYSTEM.md`

## Repository layout

```
enterprise-school-system/
├── docs/                  # Planning package (start: docs/README.md)
├── packages/shared/       # @aass/shared — canonical contract: M1–M15, roles, phases, events
├── apps/api/              # NestJS modular monolith + Prisma (PostgreSQL, RLS multi-tenancy)
├── apps/web/              # Next.js 14 — landing, sign-in, portal dashboard
├── infra/terraform/       # Cloud skeleton (ap-southeast-1; see docs/04 §9)
├── scripts/db/            # RLS policies + partial unique indexes, applied after each `prisma db push`
├── scripts/verify/        # live verification matrices (elections.mjs · tasks.mjs · attendance.mjs)
├── docker/                # Postgres init (creates non-superuser aass_app role)
└── docker-compose.yml     # postgres, redis, nats, minio, mailpit
```

## Quickstart

**Path A — Docker (standard):**

```bash
docker compose up -d                 # postgres, redis, nats, minio, mailpit
npm install
export DATABASE_URL='postgresql://aass_app:aass_app_pw@localhost:5432/aass?schema=public'
MIGRATION_DATABASE_URL='postgresql://aass_migrator:aass_migrator_pw@localhost:5432/aass?schema=public' npm run db:push
MIGRATION_DATABASE_URL='postgresql://aass_migrator:aass_migrator_pw@localhost:5432/aass?schema=public' npm run db:seed
MIGRATION_DATABASE_URL='postgresql://aass_migrator:aass_migrator_pw@localhost:5432/aass?schema=public' npm run db:rls
npm run dev                          # API :4000 + Web :3000 (DATABASE_URL only)
```

> The Docker init SQL runs only when PostgreSQL initializes a new data volume. An existing volume is not changed by this file; do not delete a volume to force it to rerun. Existing databases need a separately reviewed role migration.

**Path B — no Docker:** create the `aass` database, then run `docker/postgres/init/01-app-user.sql` as its bootstrap administrator. It creates `aass_migrator` (database/schema owner for DDL) and `aass_app` (non-owner runtime DML role). Point `DATABASE_URL` at `aass_app`. Set `MIGRATION_DATABASE_URL` only on the `db:push`, `db:seed`, and `db:rls` command invocations, then leave it unset when starting the API.

**Sign in** at http://localhost:3000 — `registrar@aass.local` or `superadmin@aass.local`, password `ChangeMe_123`. The dashboard lists campuses (switch tenant via header `x-tenant-id`), shows the **M11 Faith Formation toggle ON for hr-main (Catholic) and OFF for hr-north (non-Catholic)**, and lets you enroll students scoped to the active campus.

> Always run `db:push` and `db:seed` before `db:rls`. The seed wrapper also runs
> `prisma db push`, which recreates tables and drops their policies and partial
> unique indexes. The final `db:rls` step applies `001-rls.sql`, `002-indexes.sql`,
> and `003-student-transfers.sql` as the migration principal. Never put
> `MIGRATION_DATABASE_URL` in the API/Vercel runtime environment.

## Verified (2026-10-09, this machine)

- `npm run build` — shared + API + web compile clean (TypeScript strict)
- `npm run test` — API unit tests pass
- Web production server serves landing + sign-in (HTTP 200, SSR content from `@aass/shared`)
- API against PostgreSQL 16.4:
  - `GET /v1/health` → `{status:"ok", db:"up"}`
  - Login (JWT) + role guard rejects unauthenticated calls (401)
  - **RLS tenant isolation proven**: same registrar token sees 3 students via `hr-main` tenant and **0 via `hr-north`**; a student created under `hr-north` is visible only there — enforced by PostgreSQL Row-Level Security, not just query filters

> The dated sections below are milestones, so their totals are the ones true **at that
> point in the day**. The current totals live in the newest one — **63 web routes,
> 152 unit tests, RLS 37/37**.

## Verified again (2026-10-13, this machine) — Elections (M16)

- `npm run typecheck` and `npm run build` — shared, API and web all clean (48 web routes at that milestone)
- `npm run test` — 77/77 API unit tests then, including `elections.integrity.spec.ts`
- **RLS: 28/28 `campusId` tables enabled + forced**, 29 policies (28 standard + the documented `AssessmentItem` exception) — now 37/37 and 38 policies after Phases 2–3
- `node scripts/verify/elections.mjs` — **57/57** live checks: cross-tenant refusal, roll-based eligibility, double-vote `409`, invalid-selection `400`s, concurrent-cast serialisation, receipt verify (valid + forged), close-and-seal, SQL tamper → chain verification fails, publish/cancel refusals, the whole admin console path (officer appointment → seal → eligibility freeze → close → publish), opening refusals, server-enforced window, and no tally leaking before it is public

## Verified again (2026-10-13, this machine) — Attendance 2.0 / ID scanning

- `node scripts/verify/attendance.mjs` — **106/106** live checks after a fresh
  `db:seed` + `db:rls`: a second scan in a session is `DUPLICATE` (recorded, not
  applied, not an error) for a learner **and** for staff, with exactly one record
  written; `UNKNOWN` / `NOT_ENROLLED` / `WRONG_SECTION` / `TOO_EARLY` each kept in
  the ledger **with the raw ID that was read**; a late scan carrying `minutesLate`;
  IN-then-OUT setting `timeOut`; a second homeroom session for the same section/day
  refused **by the partial index**; and **ten routes answering 403** when the
  campus's `attendance.idScan` flag is off, with the flag read back and restored, a
  teacher 403'd on `/attendance/staff` while a campus admin gets 200, and no learner
  or parent leaking into the staff list
- `npm run build` — clean, **63 web routes**; `npm run test` — **152/152** API unit
  tests, including the new DB-free `attendance-scan.util.spec.ts` (20 cases)
- RLS re-audited: **37/37 `campusId` tables** ENABLE + FORCE + one policy, **38
  policies** (37 standard + the documented `AssessmentItem` exception), and both
  `002-indexes.sql` partial uniques present in the live database
- **Rendered in a real browser** (`scripts/verify/browser-pass/shots.mjs` — headless
  Chrome driven over CDP, no dependency): `/scan`, `/admin/attendance`,
  `/faculty/attendance` and `/account` all render clean. An earlier version of this
  line said only that these routes "serve 200" — **a 200 is not a render**, and the
  browser pass is what proved it; see below.

## Verified again (2026-10-13, this machine) — Academic tasks (M17)

- `node scripts/verify/tasks.mjs` — **129/129** live checks after a fresh `db:seed`
  + `db:rls`: a teacher locked out of another teacher's class on create/board/grading;
  a draft invisible to learners; the server-stamped submission time (a
  client-sent 2020 timestamp is ignored); a hard-closed task refusing a new attempt;
  a timed quiz auto-marking with per-question marks persisted; `sumAwarded`'s
  all-or-nothing total; the excused learner leaving the denominator; magic-byte
  upload validation with an SVG-renamed-`.jpg` refused; the duplicate-file flag; a
  parent reading only their own child (**404, never 403**); and the load picker
  offering only the caller's own classes
- Post-reseed shape smoke test of what the new pages read: `GET /tasks` carries
  `counts` and per-row `enrolled`/`submitted`/`missing`/`toGrade`/`excused`;
  `GET /student/tasks` carries `toDo`; `GET /student/tasks/:id` returns
  `submission: null` for a task already handed in and **no `isCorrect` anywhere**;
  `GET /tasks/learner/:id` returns `{student, tasks}` with **no `toDo`**
- `npx tsc --noEmit` clean for both `apps/api` and `apps/web`

## Verified again (2026-10-13, this machine) — the browser pass

`node scripts/verify/browser-pass/shots.mjs <outDir>` drives real headless Chrome 155
over the DevTools Protocol (Node 24's native `WebSocket` — no new dependency) against
the running API and web server, signs in as four roles, and for each route records
uncaught exceptions, console errors, an error boundary, broken images, the document
status and horizontal overflow — plus a full-page screenshot you can look at.

**17/17 routes render clean**: `/admin/elections`, `/admin/elections/[id]`,
`/admin/attendance`, `/faculty/tasks`, `/faculty/tasks/[id]` (+ `/grading`,
`/questions`), `/faculty/attendance`, `/scan`, `/student/tasks`,
`/student/tasks/[id]`, `/vote`, `/vote/[id]`, `/vote/[id]/ballot`,
`/vote/[id]/results`, `/parent/children/[id]` and `/account` — **0 uncaught
exceptions, 0 error boundaries, 0 broken images, and no horizontal page scroll at
either 1440px or 400px** — though the 400px half of that was vacuous until 2026-10-14,
when the emulation config that made it unable to fail was corrected (see *Phone-width
overflow* below). Re-run with the corrected config, the pass is still 17/17 — the
first time that claim has meant anything.

`/parent/children/[id]` was the last route still owed and is the only one the pass
asserts on content rather than only on the absence of failure: the parent Tasks
panel could be absent while the page still rendered cleanly, so that route declares
an `expect` regex and fails if the panel is missing.

### Modals (2026-10-14) — `modals.mjs`

A route screenshots cleanly whether or not a **modal inside it is usable**, so the
pass could not see the reported bug: *"the modal shows but it can't be scrolled when
inputting details."* It was one bug in the shared `Modal` primitive — used by **34**
components — which capped nothing and scrolled nothing, so a long form was centred
and stranded above **and** below the viewport. Measured: `/faculty/tasks` "New task"
was a **1087px panel at `top=-183` in a 720px window**, with the submit button
off-screen and **no scroller anywhere**.

`node scripts/verify/browser-pass/modals.mjs` opens a modal and checks the form is
actually fillable — scrolling to the top and bottom and confirming the title, first
field, last field and submit button are each reachable, by reading rects back rather
than trusting `scrollHeight`. **8/8 usable**; `--break` undoes the fix in-page and
**5/5 overflowing modals are then correctly detected** as unusable, so the probe is
shown to have teeth. The 17/17 route pass still passes — no regression.

Found on the way: `/admin/users` scrolls sideways at 400px with no modal open. Real
and pre-existing, on a route the 17-route pass does not cover — **fixed 2026-10-14**
(it was the `sr-only` containing-block defect; see *Phone-width overflow* below).

**This pass is why "verified through the API it calls plus a 200 on the route shell"
was struck from this README.** On the first real run, **15 of the 16 routes were
dead** — every one from a single uncaught `TypeError: (0 , l.campusHasFeature) is not
a function` — and **every one of them still returned HTTP 200**, because Next serves
the route shell whether or not the client bundle then crashes. A 200 measures the
server, not the page. Two rules came out of it, both now in
`docs/agents/SESSION-STATE.md`:

- **Never rebuild `apps/web` under a running `next start`.** The stale process serves
  a chunk set whose module-id space no longer matches the webpack runtime the browser
  loads, and every route dies. **Only a server restart clears it — a rebuild alone
  reproduces it**, and the rebuilt chunk returns byte-identical with a statically
  correct module graph, so the symptom reads as a bundle bug and is not one.
- **Measure overflow by actually scrolling**, never by
  `documentElement.scrollWidth - clientWidth`: that reports the content width of a
  `<table>` inside `TableWrap` (which is *designed* to scroll internally) and
  invented 703px of phantom overflow on a page that does not scroll at all.

`overflow.mjs` (in the same directory) names the culprit element when a page really
does overflow; `diag.mjs` dumps one route's exceptions verbatim.

### Phone-width overflow, and the vacuous instrument (2026-10-14)

The 17/17 route pass above reports horizontal overflow at 1440px and at 400px, and the
400px half of that was **vacuous for its whole life**. Both `shots.mjs` and
`overflow.mjs` set the phone viewport with
`Emulation.setDeviceMetricsOverride { width: 400, mobile: true }`, and under mobile
emulation Chrome widens the **layout** viewport to fit the content: a requested width
of 400 reports `window.innerWidth === 646`. `scrollX` then has nothing to move to, so
"does the page scroll sideways" returned false for **every** page either tool was ever
pointed at — a check that could not fail. It behaved the same under `mobile: true` with
`deviceScaleFactor` 1 and 2 and with explicit `screenWidth`/`screenHeight`. With
`mobile: false` the viewport reports `innerWidth 400` and the scroll observes overflow
correctly. That one word is load-bearing, and it is recorded here and as a hard
constraint in `scripts/verify/browser-pass/README.md` so a future reader does not
"helpfully" restore it.

The corrected check found its first real victims at once. A sweep of **every static
route** under `apps/web/src/app` at 400px — **49 of them**, each under a role that can
see it, the two signed-out pages included — overflowed on two:
`/faculty/tasks/[id]` by **109px** and `/faculty/attendance` by **10–20px**. Both were
non-wrapping toolbars: the same defect class in two different shared primitives.
`PageHeader`'s action group was `shrink-0` on a row that could not break the line, and
`CardHeader`'s was the same. The mechanism worth stating: **a flex container that does
not wrap can never shrink below the sum of its children**, so wrapping the row that
*contains* an action group is not enough — the action group itself must also wrap. That
is why the fix reaches both the primitives (`components/ui.tsx`'s `TableWrap` and
`CardHeader`, `components/portal/shell.tsx`'s `PageHeader`) and the leaf call sites
(five card-header action groups, plus the faculty attendance button row).
`/faculty/tasks/[id]` was cured by the `PageHeader` change; `/faculty/attendance` came
down to 4px, then to 0 once the leaf groups gained `flex-wrap`. No other route in the
sweep overflows.

The same investigation explained the `/admin/users` sideways scroll called out on
2026-10-14 as "real, pre-existing, not fixed". It was real, and it was the
**`sr-only` / containing-block** defect. `/admin/users` renders
`<span class="sr-only">Actions</span>` inside a table header cell. Tailwind's `sr-only`
is `position: absolute; width: 1px; height: 1px; margin: -1px; clip: rect(0,0,0,0)`.
The table is 681px wide inside a 358px `overflow-x: auto` wrapper, so the span's static
position lands at x≈645 — and because **no ancestor between it and `BODY` was
positioned**, its containing block was `BODY`. An absolutely-positioned box is clipped
only by ancestors in its own containing-block chain, so the wrapper did not clip it at
all: `html.scrollWidth = 646` (the span's right edge, to the pixel) while the page
scrolled 256px sideways. The proofs that pinned it: `overflow: hidden` on the wrapper
changed **nothing** (the box was never inside that clip), `display: none` on the table
fixed it, and a bisect by hiding elements descended straight to that span. Giving
`TableWrap` `relative` puts such boxes back inside the clip. `overflow.mjs` on
`/admin/users` at 400px now reads `documentElement.scrollWidth=390`, `window.scrollX→0`,
**0** unclipped offenders — so the earlier "not fixed" note is superseded.

**Honest limits.** The 49-route sweep covers **every static route** at one width (400px),
one role each; it is not a claim about every page state. Open tabs, modals and detail
routes such as `/faculty/tasks/[id]` are covered by `shots.mjs` instead. The sweep
itself is `scripts/verify/browser-pass/routes.mjs` — in the repo, re-runnable, and it
exits non-zero if any route overflows, so it can gate a build rather than only inform
one. The ad-hoc probes used to *diagnose* the `sr-only` defect were throwaways in
`%TEMP%`, but every number above is reproducible with the tools committed in
`scripts/verify/browser-pass/`; a claim that rests on a probe nobody can re-run is the
thing this section exists to stop. And the **API test suite was not
re-run**, because every change is web-presentational — CSS class strings in JSX — so
there is no server-side surface to regress; that is a decision, stated plainly, not a
full regression run.

## What's implemented vs planned

| Module | State | Where next |
|---|---|---|
| M1 Tenancy (org/campus/AY/term, feature flags) | **Slice done** | academic-year endpoints |
| M2 Auth & RBAC (JWT, RolesGuard, 11 roles) | **Slice done** | Keycloak OIDC + MFA (docs/05 §1) |
| M3 SIS (students, RLS reference implementation) | **Slice done** | guardians, document vault |
| M4–M14 | Planned, module map + docs pointers in [`apps/api/src/modules/README.md`](apps/api/src/modules/README.md) | follow docs/06 phases |
| **Elections** (new scope — not in M1–M15) | **Phase 1 done** | configurable positions/roll, secret ballots + voter receipt, tamper-evident hash chain; `/vote` portal + `/admin/elections` console |
| **Attendance 2.0 / ID scanning** | **Phase 2 done** | sessions, keyboard-wedge scanner + camera fallback, time in/out, staff attendance; `/scan` kiosk, faculty Sheet/Live tabs, `/admin/attendance`, `/account` |
| **Academic tasks** (M17) | **Phase 3 done** | assignments/activities/projects/online quizzes, submission board, grading queue, question builder, autosave + resume, lock-aware gradebook push |
| **Profiles & media** | **Phase 0 done** | self-service photo/contact + registrar official edit |

## Conventions

- IDs and vocabulary come from `@aass/shared` (mirrors docs) — never hardcode a role or module name
- Tenant-scoped data access goes through `withTenant()` (`apps/api/src/common/with-tenant.ts`) so RLS always applies
- Events follow `aass.<domain>.<topic>` (`packages/shared/src/events.ts`)
- API is versioned under `/v1`; CORS allows the web origin only
- **Per-campus capability gates** come from `Campus.featureFlags` via
  `assertFeatureEnabled()` (403) — resolved through `@aass/shared`'s
  `campusHasFeature()`. Flags **fail closed**: only a literal `true` is on. Both
  campuses get equal core access; a flag gates *what a campus bought*, never what
  it is capable of.
- **Media is served by signed URL**, not a bearer header — a plain `<img>` cannot
  send `Authorization` and the web token lives in `localStorage`. Uploads are
  validated by **magic bytes**, SVG is rejected outright, filenames are
  server-generated uuids, and storage sits **outside any web root**.

## Elections — what the integrity actually rests on

An election is the one module where a plausible-looking page can still be wrong, so the
guarantees are listed with the mechanism that carries each one. All seven were measured
live by `scripts/verify/elections.mjs` (57 checks), not asserted.

| Guarantee | Carried by |
|---|---|
| One person, one ballot | The roll row is flipped **inside the same transaction** that writes the ballot; `updateMany({ where: { hasVoted: false } })` matching 0 rows is a `409`. `@@unique([electionId, voterKey])` sits underneath as the database-level backstop. |
| No ballots added or removed after voting starts | The roll is materialized and **sealed at `open()`**; eligibility fields are refused by `PATCH` once `rollSealedAt` is set. |
| Concurrent casters cannot collide | The cast transaction opens with `SELECT … FOR UPDATE` on the election row. `withTenant` runs at READ COMMITTED with no explicit isolation level, so without that lock two casters read the same `MAX(seq)` and one dies on `P2002`. Verified: N simultaneous casts → ballots `1..N`, contiguous, zero failures. |
| Tampering is **detectable**, not merely forbidden | Each ballot hashes the one before it; the head is sealed into `Election.tallyHash` at `close()`. Editing a stored ballot breaks every link after it. Verified by tampering a mid-chain row in SQL and watching verification fail, then restoring it. |
| A ballot cannot be traced to a voter through the API | `ElectionBallot` has **no voter column at all** — RLS on `campusId` is its only link to a tenant. Do not add one. |
| The window is server-enforced | `cast()` compares against `startsAt`/`endsAt` server-side; the countdown on screen is cosmetic and the interface is not the gate. |
| Only the receipt holder learns their own ballot | `POST /verify` returns selections **from the receipt alone**; only the receipt's SHA-256 is stored, and the plaintext is shown once and never persisted. |

**The honest limitation, stated rather than glossed:** a ballot stores `castAt`, so an
operator with direct database access could correlate that instant against login records
to guess how someone voted. That is unavoidable while also preventing double voting — it
is the same trade real electronic voting systems make. The design minimizes it (`castDay`
alone enters the public chain, `castAt` is returned by no endpoint, no voter column
exists) and `GET /elections/:id/audit` reports the residual risk in its own words so a
committee reads it rather than a maintainer's footnote.

**Tiers.** `elections` (the flag) gates the module. `elections.tier` is `STANDARD` or
`ADVANCED`, and the four Advanced surfaces are exactly those named in
`FEATURE_DESCRIPTIONS['elections.advanced']`: the branded banner, candidate photo
galleries, live turnout, and CSV export. **Everything that makes an election fair —
positions, the roll, secret ballots, receipts, the chain, the countdown, results — is in
STANDARD**, and both campuses get identical build quality. The API enforces only the
module flag; the tier decides which optional surfaces render.

Re-run the matrix against a seeded dev database (it is destructive by design):

```bash
node scripts/verify/elections.mjs
npm run db:seed && npm run db:rls     # restore the demo state afterwards
```

## Tasks — how scores reach the gradebook (and how they must not)

`Grade` is `@@unique([enrollmentId, subjectId, termId, component])` — **one row per
student per subject per term per component**. A task therefore *cannot* be its own
grade row, and turning tasks into a parallel grade store would silently break SF9
and the DepEd DO 8 s. 2015 weighting that is already live and tested.

| Layer | Holds |
|---|---|
| `TaskSubmission.score` | The granular record — one row per learner per task per attempt. This is where a mark is written. |
| `Grade` | The **component aggregate** (`WW`/`PT`/`QA`/`FINAL`), which a teacher pushes deliberately. |

`POST /tasks/:id/push-to-gradebook` is the only bridge between them, and it:

- **updates the existing `Grade` row** — it never inserts one (verified by row count
  before == after, and the transmuted value compared against `transmute()`),
- **refuses with 409 when `Grade.lockedAt` is set**, leaving the row untouched — a
  finalized gradebook is frozen,
- shows the teacher the recomputed aggregate **before** pushing
  (`GET /tasks/:id/push-preview`) and lets them exclude a task or drop the lowest.

The aggregate itself is computed by the helpers that already existed —
`percentOf()`, `weightedInitial()`, `BASIC_ED_WEIGHTS`, `transmute()`,
`descriptorFor()` in `apps/api/src/modules/grading/grading.transmutation.ts`. They
are pure and tested. **Never reimplement DepEd transmutation here.**

**Any change that writes one `Grade` row per task is a regression, not a feature.**

Two more task invariants worth stating, because both look like bugs until you know
why:

- **`sumAwarded` returns `null` if *any* answer is unmarked**, and a null total is
  stored as `score: null`. A partially-marked save therefore records status `GRADED`
  with no score. The grading UI refuses to save until every question carries an
  explicit mark — including a conscious zero for a question the learner skipped —
  and says so on screen.
- **The learner projection strips the key.** `GET /student/tasks/:id` carries no
  `isCorrect` and no `explanation`, and its options come through `orderOptions`,
  which shuffles them per submission id — so the served array **is** the display
  order and a page must render it as given. Sorting it would undo the shuffle and
  let two neighbours compare screens. `tolerance` is the one piece of `meta` a
  learner sees.

## Attendance — what the scan guarantees rest on

Attendance 2.0 is an **append-only ledger plus a derived record**, and the split is the
whole design: `AttendanceScan` keeps *every* read including the refusals, and the
`AttendanceRecord` / `StaffAttendance` row is what the class board and the report read.

| Guarantee | Carried by |
|---|---|
| One scan counts once | The service computes `dedupKey` and writes it to a `dedupKey String? @unique` column. A losing race is caught and re-read, and the caller still gets a normal `DUPLICATE` reply. |
| The dedup constraint actually constrains | It is a **single non-null-when-used column**, not `@@unique([sessionId, studentId, kind])` — `sessionId` and `studentId` are both nullable (a gate scan has no session, a staff row has no student) and Postgres treats NULLs as distinct, so the obvious constraint would have failed to deduplicate exactly the two cases it most needed to. |
| A refusal is visible, never silent | `UNKNOWN` / `NOT_ENROLLED` / `WRONG_SECTION` / `TOO_EARLY` are all **written** with the raw ID that was read, so "my badge didn't work at 07:42" is answerable. A refusal names nobody it could not resolve. |
| One homeroom session per class per day | A **partial unique index** (`… WHERE "loadId" IS NULL`), because `AttendanceSession.loadId` is nullable and the `@@unique` in the schema cannot constrain the NULL case. It lives in `scripts/db/002-indexes.sql`, outside Prisma's schema language. |
| The window is the schedule's, not the client's | `judgeScan()` compares against `windowFor(dateOnly, schedule)` with an explicit grace period; `TOO_EARLY` is recorded but **not applied**. |
| The module is genuinely optional | Ten entry points call `assertFeatureEnabled(prisma, campusId, 'attendance.idScan')` **first**, before any tenant work. Verified by flipping the flag and watching all ten answer 403 — and by asserting the refusal *message*, so a role-guard 403 cannot pass for the gate. |

**The one non-obvious implementation rule, and it is not attendance-specific:** a
`P2002` caught *inside* a Prisma interactive transaction **poisons it** — PostgreSQL
aborts the whole transaction on any failed statement, so a `try { insert } catch
{ readExisting }` runs its catch and then fails on everything after it with `25P02`.
That shape works in a single-threaded test and breaks precisely when two scans race.
`AttendanceScansService` therefore throws `DedupRaceLost` **out of** `withTenant` and
does the recovery read in a **fresh transaction**. **Never catch a unique violation and
keep using the same transaction.**

**Stated limits.** `AttendanceScan` is append-only with **no retention policy** — nothing
prunes it, and how long a refusal is worth keeping is an open decision. There is **no
offline queue**: a read that cannot reach the API is a visible failure the operator
retries, and the paper sheet on `/faculty/attendance` is the fallback (which is why it
stayed in core rather than moving behind the flag). Staff attendance has **no leave or
holiday calendar**, so the staff day view says **not in**, never *absent*.


- **`node_modules/@aass/shared` is a copy, not a symlink.** Building
  `packages/shared` alone does nothing for consumers — copy the built `dist` into
  `node_modules/@aass/shared/dist`. It shows up as a bogus "has no exported
  member" typecheck error; a full root build hides it.
- **class-transformer materializes every declared DTO property**, so
  `Object.keys(dto)` includes keys holding `undefined`. Filter with
  `changedFields()` before writing audit metadata (drop `undefined`, keep `null`).
- **Postgres treats NULLs as distinct in a unique index**, so a `@@unique`
  containing a nullable column does not constrain. Read-then-write; never
  `upsert` on a nullable-keyed unique. Where Prisma cannot express the constraint
  at all, it goes in `scripts/db/002-indexes.sql` as a **partial** unique index.
- **A `P2002` caught inside a Prisma interactive transaction poisons it.** PostgreSQL
  aborts the transaction on any failed statement, so the catch runs and then every
  later statement fails with `25P02`. This passes a single-threaded test and fails
  exactly under the race it was written for — see the `DedupRaceLost` note above.
  **Never catch a unique violation and keep using the same transaction.**
- **The `scripts/verify/*.mjs` matrices are not idempotent — reseed first.**
  `attendance.mjs` verifies the *seed's own fixtures* (an OPEN and a CLOSED session
  for today), so a second run over the first run's residue aborts with
  `409 That class already has an open session today.` The recipe is
  `npm run db:seed && npm run db:rls` **then** the script. A `409` there is a dirty
  database, not a regression. **`tasks.mjs` leaves its residue `PUBLISHED`, and a
  published task is readable by every enrolled learner and their parents** — measured
  2026-10-13: 10 tasks visible to faculty, 8 PUBLISHED, 4 of them titled
  `Verification …`, all listed by name in the parent Tasks panel. Reseed before
  demoing or screenshotting, and do not read a screenshot of a dirty database as
  evidence about the product.
- **Rebuilding `apps/web` under a running `next start` breaks the server.** The
  rebuild swaps `.next/static` content hashes while the running process still holds
  the old manifest. The symptom is worse than "pages 404 on chunks": **every route
  dies on one uncaught `TypeError: (0 , l.campusHasFeature) is not a function` while
  still returning HTTP 200**, so nothing looks wrong from outside — and **only a
  restart clears it**, because a rebuild alone reproduces it and the rebuilt chunk
  comes back byte-identical. Restart the web server after a build. The API is immune —
  `node dist/src/main.js` loads its code once.
- **`npm run start -w apps/api` runs `node dist/src/main.js` — it is NOT a watch
  mode.** An edit to `apps/api/src` changes nothing until you rebuild
  (`npm run build -w apps/api`) *and* restart the process, and `nest start --watch`
  is the separate `dev` script. A stale `dist` looks exactly like a code change
  that did not work. Restarting also needs the **child** killed, not the npm
  wrapper: `Get-NetTCPConnection -LocalPort 4000 -State Listen |
  Select-Object -ExpandProperty OwningProcess | Stop-Process -Force`.
- **`prisma generate` fails with `EPERM` while a dev server is running** — it holds
  `query_engine-windows.dll.node` open. `db push` reports the failure but the schema
  is already in sync, so `npm run db:seed` still completes; just re-run
  `prisma generate` after stopping the server.
