## 2026-11-30 — CI runner trust checkpoint (read before release)

- Full CI #1499 and focused role/tenant QA #58 completed successfully on application commit `f3314a8f0666be62726e1e0d7bcba65d17401cb6`.
- The job logs identify the runner as `i-learn-wsl-laptop`, machine `WIN-64P48Q7CKGJ`, running Linux/WSL.
- Both I-LEARN workflows currently target the self-hosted label `sfc-laptop-backend`.
- This file's **Known risks** section below records a NetSupport RAT discovered on the laptop on 2026-10-13 and says it had not been cleaned. I found no later remediation/clearance record in the repository. Treat that host as **not release-trusted until its owner confirms it has been rebuilt or independently cleaned and credential exposure has been addressed**.
- Therefore, the green results above are recorded functional test evidence from that runner; they are **not clean-host or supply-chain attestation**. Do not use artifacts, build outputs, or credentials from that host for a production release.
- No production deployment, production database access, or secret rotation was performed during this checkpoint. Do not attempt a secret rotation from a potentially compromised host.
- Next release-safety action: verify the runner host's integrity from a separate trusted device, or rerun the same commit on a clean isolated runner whose cost and access are approved. Preserve the current self-hosted runner registration until its owner decides how to handle it.

---

# AASS — Session State (cross-terminal resume file)

**Purpose:** if the Claude Code terminal is closed, a fresh session reads THIS
file first to resume without rebuilding context. Update the "Last checkpoint"
block on every stop. Keep it short and factual.

## Last checkpoint — 2026-12-12

### Current exact validation target

- Repository: `kenroot316-maker/i-learn`.
- Primary security PR: [#62](https://github.com/kenroot316-maker/i-learn/pull/62), branch `feat/sacrament-encryption-disclosure-2026-12-08`, base `main`, head `c98bb7c2080d8dd657b8232468a38e4457a06f87`. PR remains **open and draft**, not merged.
- Full CI: [run #1835](https://github.com/kenroot316-maker/i-learn/actions/runs/48987487827) completed successfully on that exact head. Both jobs passed.
  - Typecheck/API/build job: 35 API test suites, 521 tests; all workspace typechecks and shared/API/web production builds passed.
  - Dependency audit: 19 advisories in the full dependency tree (1 low, 18 moderate, 0 high, 0 critical). `npm audit --omit=dev --audit-level=high` passed with zero production high/critical advisories.
  - Database safety regression: the default `apply-rls.mjs --dry-run` plan contains only `001-rls.sql` and `002-indexes.sql`; the explicit `--include-sacrament-security` dry-run includes `003-sacrament-security.sql`.
  - Seeded PostgreSQL/browser/feature job: **998 assertions passed, 0 failed** — admission RLS 47; Elections 57; Tasks 132; Attendance 111; Admissions 72; Finance 59; Academic/grading 101; Faith Formation 67; Family communications 63; Account/profile security 65; Network/tenancy 42; 11-role/tenant/JHS/SHS/College 182.
  - Browser checks: 57 static routes inventoried (57 present, 0 missing/stale); 39/39 authenticated route renders clean; 8/8 modal checks usable; 73/73 phone-width route visits without horizontal overflow at 400px.
- Focused [role/tenant QA #167](https://github.com/kenroot316-maker/i-learn/actions/runs/48987487812): 182 passed, 0 failed.
- Focused [sacramental privacy QA #27](https://github.com/kenroot316-maker/i-learn/actions/runs/48987487857): 67 passed, 0 failed; its job also passed 35 API suites / 521 tests, typechecks, builds, disposable PostgreSQL and least-privilege RLS checks.
- The self-hosted runner completed the above runs. Preserve its existing registration; do not restart or replace it merely to improve status reporting. The historical host-security and owner-authorization notes below remain applicable; successful CI is functional test evidence, not independent forensic or supply-chain attestation.

### Durable code changes on PR #62

- Routine `npm run db:rls` now applies only tenant RLS policies and indexes.
- Sacramental schema/security SQL `003-sacrament-security.sql` requires explicit `--include-sacrament-security` or `npm run db:rls:sacramental`.
- The broad CI, role/tenant QA and sacramental privacy workflows explicitly opt in on disposable PostgreSQL.
- Production backfill remains dry-run by default. Apply requires `--allow-production`, `NODE_ENV=production`, and exact expected host + database + port values matching the direct Postgres URL. The test suite covers mismatch/missing-value cases.
- Encryption uses AES-256-GCM with record/campus-bound authenticated data and a campus-bound HMAC student lookup index. Student/parent self-service omits sacramental details; FFC is the only role for the individual register and sacramental summary. Student and guardian disclosure policy is still a school decision.

### Related PR and branch boundary

- [PR #60](https://github.com/kenroot316-maker/i-learn/pull/60) remains open and unmerged, targeting `test/11-role-tenant-qa`, head `2dfe49daf109a0ed158a0ef739be9874511a5de6`. Its exact-head broad CI and focused grading/privacy suites passed previously.
- All 13 paths changed by PR #60 are also changed by PR #62, but the grading service and academic verifier differ between the branch heads. The branches have diverged; do not retarget PR #62 to PR #60's QA branch or cherry-pick the complete branch without a fresh conflict-aware review.
- Do not merge either PR, deploy, alter production Neon schema/data, backfill production rows, change credentials, or rotate secrets without separate explicit authorization.

### Remaining release and completion work

- Sacramental production release is **BLOCKED**: choose/approve KMS or equivalent key custody, recovery/escrow, rotation and compromise response; decide environment-wide versus per-campus cryptographic keys; approve student/guardian disclosure and retention policies; implement restricted certificate/document storage; separate and independently protect audit retention; prove production runtime DB role separation; rehearse backup/restore, migration and rollback on an isolated production-like Neon branch; obtain written go/no-go approval.
- The feature catalog contains 176 detailed entries while its own summary reports 174 (82 vs 84 Must); preserve all entries until the source owner resolves the discrepancy. The traceability matrix says implementation-level verification is not complete. Passing CI covers the listed workflows only; it does not establish completion of all 176 requirements or all 160+ interfaces.
- Next engineering review should prioritize unresolved P1 Must authentication/authorization gaps in the traceability matrix, especially MFA and configurable role templates. Do not select an OTP/email/SMS provider or claim a production MFA rollout until the recovery and provider decisions are reviewed.
- No production deployment, production database migration/backfill, real payment action, or production secret change was performed in this checkpoint.

---

## Historical checkpoint archive (October 2026)

- **2026-10-14 — the phone-overflow check was vacuous, and the corrected check then
  found two real overflows.** Both `shots.mjs` and `overflow.mjs` set the phone
  viewport with `Emulation.setDeviceMetricsOverride { width: 400, mobile: true }`.
  Under mobile emulation Chrome widens the **layout** viewport to fit content:
  a requested **400 reports `window.innerWidth === 646`**, so `scrollX` can never
  move and *every* page answered "no sideways scroll". Verified at
  `deviceScaleFactor` 1 and 2 and with explicit `screenWidth`/`screenHeight` — all
  report 646 and no scroll; **`mobile: false` reports 400 and observes overflow
  correctly.** So the claim this file repeats — **"no horizontal page scroll at
  1440px or 400px"** — **was never evidence: the check could not fail.** This is the
  same failure class already logged twice here (the `scrollWidth` arithmetic, and
  "tasks visible to faculty: 0"): **check the harness before believing the finding.**
  With the emulation corrected, `shots.mjs` is **17/17 routes clean** — the first run
  where that claim means anything — `modals.mjs` is **8/8 usable** with `--break` still
  detecting **5/5** overflowing modals, `overflow.mjs --break` detects an injected
  900px box (`window.scrollX -> 500`), and `/admin/users` at 400px reports
  `documentElement.scrollWidth = 390`, `window.scrollX -> 0`, **0 unclipped offenders**.
  **The two overflows the corrected check found, both now fixed:** `/faculty/tasks/[id]`
  by **109px** — `PageHeader`'s action group was `shrink-0` on a row that could not
  break (five buttons, **493px at a 400px viewport**) — and `/faculty/attendance` by
  **10–20px**, then 4px after the `CardHeader` fix, then **0** once the leaf action
  groups themselves wrapped.
  **The mechanism worth recording:** a flex container that does not wrap can never
  shrink below the **sum** of its children, so wrapping the row that *contains* an
  action group is not enough — **the action group itself must also wrap.** Both the
  primitive and the call sites needed the change: `CardHeader`'s outer row (→
  `flex flex-wrap ... gap-x-4 gap-y-3`) and action wrapper (→ `ml-auto flex min-w-0
  flex-wrap items-center gap-2`), `PageHeader`'s action wrapper (→ `min-w-0
  flex-wrap`), five card-header action groups (`PositionEditor`, `AttendanceLive`,
  `AttendanceTaker`, `TaskGrading`, `AcademicSetup`) and the `/faculty/attendance`
  "Time me in / Scan station" group.
- **2026-10-14 — the `/admin/users` sideways scroll was one word: `TableWrap` now
  carries `relative`.** Tailwind's `sr-only` is `position: absolute`, and
  `/admin/users` renders `<span className="sr-only">Actions</span>` in a table header
  cell. The table is **681px wide inside a 358px `overflow-x: auto` wrapper**, so the
  span's static position is **x≈645**; no ancestor between it and `BODY` was
  positioned, so its **containing block was `BODY`** — and an absolutely-positioned box
  is clipped only by ancestors in **its own** containing-block chain, so the wrapper
  never clipped it. It therefore fed the document's scrollable overflow:
  **`html.scrollWidth = 646`** (that span's right edge, exactly) with the page
  scrolling **256px** sideways. Proofs: `overflow: hidden` on the wrapper changed
  **nothing**, `display: none` on the table fixed it, and an element-hiding bisect
  descended straight to that span. **Making `TableWrap` positioned puts such boxes
  back inside the clip — one word, every table in the app.**
- **2026-10-14 — honest limits on the overflow work.** The sweep now covers **every
  static route** under `apps/web/src/app` — **49 of them** — each at 400px under one role
  that can see it, and it is **49/49, exit 0** (independently re-run). The two signed-out
  pages (`/` and `/sign-in`) were added to the list after the fixes landed: they are the
  first thing a phone renders, and exempting them left the two pages every family hits
  first as the only unmeasured ones. Before that they were measured on their own with
  `overflow.mjs` (both clean). History worth keeping straight: the run that *found* the
  bugs had 47 routes and went **46/47**, `/admin/users` the only offender; the 47-route
  re-run after the final `flex-wrap` fix was **47/47**. The sweep covers **static** routes
  at **one width** and **one role each** — not every page state; detail routes such as
  `/faculty/tasks/[id]` are covered by `shots.mjs` instead. The two throwaway diagnostic
  probes live in `%TEMP%`, **not the repo**, and are not project artifacts. **`npm test`
  was not re-run** — every change is web-presentational (Tailwind class strings in JSX),
  and the web build is clean (`✓ Compiled successfully`); this is not a full regression
  run. **The changes are uncommitted** on top of `a9c161d`, and the rebuild kit at
  `C:\Users\Venj Young\rebuild-kit\` is still one commit behind (`03a1465`) — regenerate
  it against the new HEAD once this lands.
- **2026-10-14 — the `Modal` primitive could not be scrolled, and is fixed.**
  Reported from use: *"the modal shows but it can't be scrolled when inputting
  details."* It was **one bug in the primitive**, not 34 — `Modal` is used by 34
  components. The overlay was `flex items-center justify-center` with **no
  `overflow-y-auto`**, and the panel had **no `max-h`** and no internal scroll, so
  a tall form was centred and stranded at **both** ends. Measured with the new
  probe: `/faculty/tasks` "New task" renders a **1087px panel at `top=-183` in a
  720px window — title and first fields off-screen above, submit button below, and
  zero scrollers anywhere inside the overlay.** `/admin/users` "New account" (648px)
  fitted at 900/720 and therefore *looked* fine, but stranded the same way at 600px
  (`top=-24`, submit button off-screen) — which is the "or a new users" half of the
  report.
  **The fix** caps the panel (`max-h-[calc(100vh-2rem)]`), makes it a flex column
  with `shrink-0` header and footer and a `min-h-0 flex-1 overflow-y-auto` body,
  and puts the panel inside an `overflow-y-auto` overlay + `min-h-full` centring
  wrapper. That is **two independent mechanisms and both are load-bearing** —
  removing only the cap still leaves the modal usable, because the wrapper scrolls.
  `100vh`, not `100dvh`: a browser that rejects the calc drops `max-h` entirely and
  silently restores the bug.
  **New harness: `scripts/verify/browser-pass/modals.mjs`** — the pass screenshots
  routes but never opens a modal, so this class of bug was invisible to it. It opens
  the modal and scrolls to the top and the bottom, checking the title, first field,
  last field and submit button are each reachable — measuring by scrolling and
  reading rects back, never by `scrollHeight` arithmetic. **`--break` reinstates the
  pre-fix layout and must FAIL**; without that the probe's OK proves nothing.
  Verified 2026-10-14: **8/8 usable** (2 forms × 1440×900 / 720 / 600 / 400×720),
  `--break` **5/5 overflowing modals detected**, and the **17/17 route pass still
  clean** — no regression across the 34 components.
- **Found while doing the above, fixed 2026-10-14:** `/admin/users` **scrolls
  sideways at 400px with no modal open** (measured: page already scrolls before the
  modal; the honest scroll-and-read-back test, not `scrollWidth`). Real and
  pre-existing — `/admin/users` is simply **not one of the 17 routes `shots.mjs`
  covers**, so the "no horizontal scroll at 400px" claim never applied to it. **The
  fix is one word — `TableWrap` now carries `relative`** — which puts the `sr-only`
  "Actions" span back inside the wrapper's clip; see the top of this checkpoint for
  the mechanism and the proofs.
- **When:** 2026-10-13 — **Phase 2 (attendance 2.0) is COMPLETE, backend and web,
  and verified live: 106/106 checks** (`scripts/verify/attendance.mjs`) against a
  freshly reseeded database. **That closes the fourth and last of the four Phase 2
  subsystems.** Schema (3 models) + the `002-indexes.sql` partial uniques + the
  scan algorithm + `modules/attendance` extensions + `/scan` kiosk + the faculty
  Sheet/Live tabs + `/admin/attendance` oversight + the `/account` My-attendance
  card.
- **State:** Phases 0, 1, 2 and 3 are **all complete and green**. `npm run build`
  (shared + api + web) clean — **63 web routes**; `npx tsc --noEmit` clean for both
  `apps/api` and `apps/web`; `npm test` **152/152** across 6 suites; RLS
  **37/37** `campusId` tables enabled + forced, 38 policies.
- **Next action:** nothing left to build. **The browser pass is DONE — 17/17 routes
  render clean** in real headless Chrome 155 via
  `node scripts/verify/browser-pass/shots.mjs <outDir>`: 0 uncaught exceptions, 0
  error boundaries, 0 broken images, and no horizontal page scroll at 1440px or
  400px — **the 400px half of that is only true as of 2026-10-14**, when
  `mobile: false` replaced `mobile: true` in the viewport emulation; before that the
  check could not fail and had been hiding two real overflows (see the top of this
  checkpoint).
  Covered: `/admin/elections`, `/admin/elections/[id]`, `/admin/attendance`,
  `/faculty/tasks`, `/faculty/tasks/[id]` (+ `/grading`, `/questions`),
  `/faculty/attendance`, `/scan`, `/student/tasks`, `/student/tasks/[id]`, `/vote`,
  `/vote/[id]`, `/vote/[id]/ballot`, `/vote/[id]/results`, `/account`, and
  **`/parent/children/[id]`** — the last route owed, added 2026-10-13. It is the only
  route that asserts on **content** rather than only on the absence of failure: the
  parent Tasks panel could be missing while the page still rendered cleanly, so that
  step declares an `expect` regex and fails if the panel is gone.
  **The 2026-10-14 overflow changes are uncommitted** on top of `a9c161d`, and the
  rebuild kit at `C:\Users\Venj Young\rebuild-kit\` is still one commit behind
  (`03a1465`) — commit this work, then regenerate the kit against the new HEAD. The
  one thing still owed **before release** is **moving the build off this host**
  (see Known risks) — the machine is compromised. Plan:
  `~/.claude/plans/squishy-conjuring-shell.md`.
- **What that pass corrected — read this before trusting any older "verified"
  claim.** The previous wording here, *"proven through the API it calls and a 200 on
  the route shell"*, **measures nothing**: Next serves the route shell and returns
  **200 whether or not the client bundle then crashes**. On the first real run **15
  of 16 routes were dead behind 200s**, every one from a single uncaught
  `TypeError: (0 , l.campusHasFeature) is not a function`, while the one surviving
  route served 200 too. Two rules came out of it:
  - **Never rebuild `apps/web` under a running `next start`.** The stale process
    serves a chunk set whose module-id space no longer matches the webpack runtime
    the browser loads, and every route dies. **Only a server restart clears it — a
    rebuild alone reproduces it**, and the rebuilt chunk comes back *byte-identical*
    (same content hash) with a statically correct module graph, so it looks like a
    bundle bug and is not one.
  - **Measure phone overflow by actually scrolling**, never by
    `documentElement.scrollWidth - clientWidth`. That expression reports the content
    width of a `<table>` inside a `TableWrap` (which is *supposed* to scroll
    internally) and invented 703px of phantom overflow on a page whose
    `body.scrollWidth` is exactly the viewport and which does not scroll at all.
- **Docs owed:** nothing. Phase 2's record landed 2026-10-13 in this file, in
  `SHARED-MEMORY.md`'s activity log, and in the root `README.md` (which now carries
  the attendance-integrity note beside the elections-integrity and
  task-to-gradebook ones). The design contract already covers Phase 1's two named
  exceptions, the `/scan` kiosk exception, and the 78-icon set.

## Phase 2 — build state (started 2026-10-13)

Four new subsystems over one foundation. The plan is
`~/.claude/plans/squishy-conjuring-shell.md` (approved); the recommended order
is **Phase 0 → 1 (elections) → 3 (tasks) → 2 (attendance 2.0)**. **All four are
now done.**

| Phase | Scope | State |
|---|---|---|
| **0 — Foundation** | feature flags · 14 icons · media pipeline · `modules/profiles` · `/account` | ✅ **DONE + verified live** |
| **1 — Elections** | schema + RLS + hash-chain integrity + `modules/elections` | ✅ **backend DONE + verified live (86/86)** |
| **1 — Elections (web)** | `/vote` portal + `/admin/elections` | ✅ **DONE + re-verified live (57/57)** |
| **3 — Academic tasks** | schema + `modules/tasks` + `/faculty/tasks` + `/student/tasks` + the gradebook bridge | ✅ **DONE + re-verified live (129/129)** |
| **2 — Attendance 2.0** | schema + `002-indexes.sql` + scan algorithm + `/scan` kiosk + staff attendance | ✅ **DONE + verified live (106/106)** |

### Phase 2 — attendance 2.0, what landed

- **3 models** (`AttendanceSession`, `AttendanceScan`, `StaffAttendance`) and two
  **additive** extensions to what already existed: `AttendanceRecord` gains
  `timeIn` / `timeOut` / `minutesLate` / `source` / `sessionId`, and `User` gains
  `employeeNo` (unique) + `workSchedule` (the same `[{day,start,end}]` shape as
  `SectionSubject.schedule`, so `scheduleEntries()` / `matchesDay()` /
  `dayTokens()` work on it unchanged). **Offline/paper attendance is core, not
  premium:** the existing faculty sheet is untouched and still works.
- **`scripts/db/002-indexes.sql`** — the partial uniques Prisma's schema language
  cannot express, now wired into the existing `db:rls` script as a second `-f`
  (one command, so nobody has to remember a second one). Both indexes are
  `IF NOT EXISTS`, so re-running is safe, and the live DB now carries all three:
  Prisma's own `AttendanceSession_sectionId_loadId_date_key` plus
  `AttendanceSession_homeroom_section_date_key` (`… WHERE "loadId" IS NULL`) and
  `AttendanceSession_load_date_key` (`… WHERE "loadId" IS NOT NULL`).
- **`attendance-scan.util.ts`** — the pure decision core, **20 unit tests, no DB**:
  `windowFor(dateOnly, schedule)`, `meetingMinutes()`, `judgeScan()` (→ PRESENT /
  LATE / TOO_EARLY against the window plus a configurable grace), and
  `dedupKeyFor()`. Defaults are `DEFAULT_EARLY_MINUTES = 60` and
  `DEFAULT_GRACE_MINUTES = 15`. Pure and separately tested for the same reason
  `elections.integrity.ts` is: the decision that matters can be proven without a
  request in the way.
- **`attendance-scans.service.ts`** — the hot path, and the home of the one
  non-obvious design in the subsystem (**`DedupRaceLost`**, below).
- **`attendance-sessions.service.ts`** — open / close / list / board / scan-log /
  `staffMonth` / **`staffDay`**.
- **Ten entry points now call `assertFeatureEnabled(prisma, campusId,
  'attendance.idScan')` first**, before any tenant work — ten routes over ten gated
  service methods: `POST /attendance/sessions`, `PATCH /attendance/sessions/:id/close`,
  `GET /attendance/sessions/:id`, `GET /attendance/sessions`, `POST /attendance/scan`,
  `GET /attendance/scans/recent`, `GET /attendance/scan-log`, `POST /attendance/staff/scan`,
  `GET /attendance/staff/me`, `GET /attendance/staff`. The flag existed in the seed from
  Phase 0 but **nothing read it** — a module that was advertised as optional and was in
  fact always on. `scripts/verify/attendance.mjs` section 8 now *proves* the wiring
  rather than the presence.
- **`GET /attendance/staff` + the `ATTENDANCE_OVERSIGHT` role list** —
  `[SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR, PRINCIPAL, DEAN]`, deliberately **without
  `FACULTY`**. A teacher reads their own record through `staff/me` and has no
  business reading the rest of the faculty's; the plan's permission matrix says
  "View staff attendance: network / own campus / own only", so the narrower list
  is the matrix, not a shortcut. This route did not exist before — `staff/me` was
  self-only, so a campus-wide staff view was impossible without new API surface,
  and faking it from the ledger was not an option.

### Phase 2 — the one design that will look wrong until you know why

**A `P2002` caught *inside* a Prisma interactive transaction poisons it.** PostgreSQL
aborts the whole transaction on any failed statement, so "try the insert, catch the
unique violation, then read the existing row" does not work: the catch runs, and every
statement after it fails with `25P02 current transaction is aborted`. The obvious
`try/catch` implementation is therefore *silently* broken — it works in a single-threaded
test and fails exactly when two scans race, which is the case it exists for.

So `AttendanceScansService` uses `DedupRaceLost`: the losing insert **throws out of
`withTenant`**, and the recovery read + `DUPLICATE` reply happen in a **fresh
transaction**. The rule to carry forward is general, not attendance-specific: *never
catch a unique violation and keep using the same transaction.*

Deduplication itself is the `dedupKey String? @unique` column the plan chose over
`@@unique([sessionId, studentId, kind])` — because `sessionId` and `studentId` are both
nullable (a gate scan has no session, a staff row has no student), and Postgres treats
NULLs as distinct, so that constraint would have failed to deduplicate exactly the two
cases it most needed to. NULLs stay distinct on purpose: a scan with no key is
deliberately free-form. **Do not "simplify" this back to `upsert`.**

### Phase 2 — verified live (106/106 checks)

`node scripts/verify/attendance.mjs`, eight sections, against a **freshly reseeded**
database (see the gotcha below — the script verifies the seed's own fixtures). What the
106 actually pin down:

- **One scan, once.** A second scan in the same session is `DUPLICATE` — recorded, not
  applied, and *not* an error — for a learner and for staff alike, with exactly one
  record written each time. The staff half was the one that could silently have been
  missing.
- **Every refusal is a normal answer, and is kept.** `UNKNOWN`, `NOT_ENROLLED`,
  `WRONG_SECTION`, `TOO_EARLY` each land in the ledger with the raw ID that was read,
  and a refusal **names nobody it could not resolve** — the ledger does not invent a
  person for an ID it failed to match.
- **The clock.** A late scan is `LATE` with `minutesLate`; IN then OUT sets `timeOut`;
  a scan far outside the window is `TOO_EARLY`, recorded but not applied.
- **The homeroom guard is the partial index, not luck.** Opening a second homeroom
  session for the same section/day is refused.
- **Cross-tenant, role and gate refusals**, including that a teacher gets **403 on
  `/attendance/staff`** while a campus admin gets 200, that no learner or parent leaks
  into the staff list, and that the summary counts the same rows it returns.
- **Section 8, the gate**: with `attendance.idScan` flipped to `false`, all ten
  routes answer **403**. Three deliberate choices make that section honest rather than
  decorative — the flag is **read back** after the `jsonb_set` (a silently-failed update
  cannot fake the whole section), the refusal **message** must match `/not enabled/i`
  (a role-guard 403 cannot masquerade as the gate), and the oversight route is probed as
  the **campus admin** (it is 403-by-role for a teacher, so a teacher probe would have
  passed for the wrong reason). The flag is restored in a `finally` and the restoration
  is itself asserted; `hr-north` is checked to be unaffected, proving the flag is
  per-campus.
- The summary still prints **`Reseed before demoing: npm run db:seed && npm run db:rls`**.

### Phase 2 — the web surfaces

| Route | What it is |
|---|---|
| `/scan` | The kiosk station. Oversized single focused input, huge last-scan card, audible + visual accept/reject, live roster ticker, recent scans. Wears the caller's **own** portal shell (`portalForRole`), not a station-specific one, so a registrar can still reach their nav. |
| `/faculty/attendance` | Two tabs — **Sheet** (the pre-existing manual attendance, unchanged) and **Live session** (open/close a session, watch the board). The tab only appears when the campus has `attendance.idScan`. |
| `/admin/attendance` | Oversight: Sessions · Staff · Ledger. The **Ledger** is the tab that answers complaints, which is why it keeps refusals and shows the raw ID in mono. |
| `/account` | A **My attendance** card for staff — own month, own time in/out, own work schedule. |

Four nav entries were added (`lib/portals.ts`): **Attendance** under admin →
Governance, **Scan station** under admin → Campus life, and **Scan station** in the
faculty and registrar sections. All four are `feature: 'attendance.idScan'`, so a campus
without the module sees no link — and the API gates the same key, which is what actually
keeps it closed.

Design decisions recorded here because a future pass would otherwise "tidy" them:

- **The wedge input is a text box, and accepts Tab as well as Enter.** A USB barcode
  reader *is* a keyboard, so there is nothing to integrate — but readers are configured
  either for Enter-terminated or spreadsheet-style Tab-terminated entry, and accepting
  both costs one line and saves a support call per site.
- **Scanning is a queue, not a click.** Reads are serialised through a single drain loop
  and never dropped. Two learners scanning back-to-back is the normal case at a gate, and
  a dropped read loses the second one *silently* — the worst possible failure for an
  attendance record.
- **A refusal renders through the same card as an acceptance**, only with a different
  tone, and both are sized for reading at two metres. A learner sent away by an amber
  card must not read as red in the office an hour later, which is why the station and
  the board share `components/attendance/bits.tsx` rather than each styling their own
  badges.
- **The camera is an explicit backup, not a parallel path.** It decodes to the identical
  string and calls the identical `submit()`, with `unsupported` and `denied` states
  surfaced honestly (`BarcodeDetector` is not everywhere). One code path, two input
  devices — which is what makes the user's "1 and 2, because 2 is backup" answer safe.
- **`(scan)/layout.tsx` IS role-gated, unlike `(vote)`.** A station writes attendance
  records, so it mirrors the API's `ATTENDANCE_SCAN` list exactly — same six roles,
  **deliberately without `HR_OFFICER`**, because adding a role the controller does not
  admit would render a page whose every read is a 403.
- **`/faculty/attendance`'s poll cadence is two rates on purpose.** The board ticks at
  3 s because it is the thing being watched; the session list refreshes only when the
  board's marked count moves, so a class of forty scanning in does not cost forty list
  queries.

### Phase 2 — the gap, CLOSED 2026-10-13

**Was the same gap as Phases 1 and 3: no browser pass.** `/scan`, `/admin/attendance`,
`/faculty/attendance` (both tabs) and the `/account` card are proven through the API
they call (the 106-check matrix), the web build typechecks clean and all four routes
serve **HTTP 200** — but at the time **no browser had rendered them.** *(Closed
2026-10-13: all four render clean, 0 exceptions — see Last checkpoint.)*
`ScanStation` is the most
likely to hold a presentational defect only a render would show: it is the one page in
the product designed for a viewing distance, a two-metre glance and an audio cue, none
of which a 200 status says anything about. **Owed before release**, together with the
Phase 1 and Phase 3 browser walks. *(Closed 2026-10-13: all four render clean, and
`ScanStation` — the highest-risk of the set — renders correctly. See Last checkpoint.)*

### Phase 1 — what landed (backend)

- **7 models, 5 enums** (`Election`, `ElectionPosition`, `ElectionCandidate`,
  `ElectionVoter`, `ElectionBallot`, `ElectionOfficer`, `ElectionReaction`). The
  plan estimated 8 models; `ElectionReaction` was **added** for the user's
  "reactions" requirement, and `Election.tier` was **deliberately omitted** in
  favour of the campus feature flag (`elections.tier`), so "what a campus bought"
  has exactly one home.
- **`elections.integrity.ts`** — the pure core, **48 unit tests**, no DB. Ballot
  canonicalisation, the `sha256(seq | electionId | prevHash | canonical |
  receiptHash | castDay)` recipe, `verifyChain`, receipt generation (128 bits,
  base64url), `validateSelections`, `matchesLearnerScope`, `safeEqualHex`. The
  spec builds its fixtures with the **production** hash functions, so it proves
  the writer and the verifier agree rather than that the verifier agrees with
  itself.
- **The one-vote guarantee is the database's**, not the service's: a conditional
  `updateMany({ where: { id, hasVoted: false } })` — a match of **0 rows** is the
  409 — backed by `@@unique([electionId, voterKey])`.
- **`cast()` order is load-bearing:** lock → status → window → roll → validate →
  claim → chain → write. The `SELECT ... FOR UPDATE` on the election row is what
  serialises concurrent casts; without it two voters read the same `MAX(seq)` and
  one gets a spurious `P2002`.
- **`ElectionPosition`'s scope discriminators are `String @default("")`, never
  NULL** — the nullable-unique trap's third instance. `@@unique([electionId,
  title, levelType, gradeLevel, program])` would not constrain the common
  campus-wide case at all if they were NULL. The service maps `""` ↔ `null` at
  the DTO boundary (`scopeValue` / `scopeOut`).
- **No `@Roles()` anywhere on the elections controller, deliberately.** "May this
  person administer *this* election?" depends on an `ElectionOfficer` row that
  static metadata cannot read, so authorisation happens in the service, inside
  the tenant transaction — the same place `resolveScope()` already does this for
  attendance and grading. A `@Roles()` list here would be a second, weaker guess.
- **`AuditService` is deliberately NOT injected** into `ElectionsService`: its
  `write()` opens its **own** transaction, which would break atomicity with the
  cast. Elections writes `auditLog` rows through `auditIn(tx, …)` inside the
  caller's transaction instead. Do not "fix" this back.
- **Route order:** `GET /elections/mine` and `GET /elections/admin` are declared
  **before** `GET /elections/:id` (Nest matches in declaration order).

### Phase 1 — what landed (web)

- **`/vote`** (route group `(vote)`, `AppShell portal="vote"`): list, the branded
  page, the ballot, the one-time receipt, receipt verification, and results. The
  voter-facing contract lives in `components/vote/types.ts`, mirrored from real
  responses and written as `interface`s on purpose — the web app ships separately
  from the API, so a shape change should be a compile error rather than a silent
  `undefined`.
- **`/admin/elections`** — list + `ElectionConsole` over `/admin/elections/[id]`:
  Overview / Ballot / Roll / Audit tabs, the pre-open blockers checklist, the
  polled turnout panel, and the lifecycle menu in the operator's words.
  `canManage = MANAGER_ROLES.includes(user?.role)` with
  `MANAGER_ROLES = ['SUPER_ADMIN','CAMPUS_ADMIN','REGISTRAR']` — which is a *hint*
  for the UI, never the gate; the service decides.
- **Routes are declared in `elections.controller.ts` in a load-bearing order** —
  `GET /elections/mine` and `GET /elections/admin` come **before** `GET /elections/:id`,
  because Nest matches in declaration order and `:id` would otherwise swallow them.
- **`getBallot()` now carries the three scope discriminators** (`levelType`,
  `gradeLevel`, `program`), matching its sibling `getPage()` mapping. Two
  same-titled positions — a campus-wide "President" and a Grade 7 "President" —
  must be distinguishable on the ballot. The fields carry no tally information, so
  the "no results on this payload" guarantee is untouched.
- **The Advanced tier is a rendering decision.** `elections.advanced` gates the four
  surfaces named in `FEATURE_DESCRIPTIONS`: the branded banner, candidate photo
  galleries, live turnout, and CSV export. The **API enforces only
  `assertFeatureEnabled(…, 'elections')`** — the tier is not enforced server-side
  anywhere, deliberately, because hiding a panel is not a security boundary. Both
  campuses get identical build quality; everything that makes an election *fair* is
  in STANDARD.

### Phase 1 — verified live (86/86 checks)

Against the running stack, not asserted. The matrix is grouped:

| Group | What was proven |
|---|---|
| reads | `/mine`, `/:id`, `/:id/ballot` return **no** vote counts, tally, percent or rank |
| validation | unknown position, wrong-position candidate, over-voting → **400**, and **zero** ballots written |
| window | before `startsAt` → **403**; after `endsAt` → **403**; both restored afterwards |
| one vote | cast → **201** + 22-char receipt; the receipt is **not** stored in plaintext; second cast → **409**; roll marked `hasVoted` |
| receipt | real receipt → seq + the voter's own selections; **forged → 404** |
| **concurrency** | **two simultaneous casts by ONE voter → exactly one 201, one 409, one ballot**; **3 distinct voters concurrently → 3 ballots, `seq` 1..N with no gaps, no duplicates, no `P2002`** |
| eligibility | off-roll accounts (`parent@`, `accounting@`) → **403**, and cannot even fetch the ballot |
| tenancy | hr-north admin → hr-main election **404**; campus account naming a foreign `x-tenant-id` **403**; network role with no header **400**, with the header **200** |
| **tamper evidence** | chain verifies clean and its head matches the sealed `tallyHash`; a **direct-SQL edit of ballot 2** → `valid:false`, `brokenAtSeq: 2`; restoring the row restores the verdict |
| audit | `agrees` true; `eligibleWithoutLogin` = 1 (Bianca); `ballotHasVoterColumn` false; the residual `castAt` risk disclosed |
| **roll build** | opening the DRAFT materialises **exactly** Maria + Bianca (the two Grade 7 learners) and nobody from G11 or College; the no-login learner is sealed but unreachable |
| paid tier | `elections.enabled = false` → **every** route 403s (not 404), the other campus unaffected, re-enabling restores |
| engagement | reaction accepted; an emoji outside the allow-list → **400**; `/live` and `/results` served |

### Phase 1 — seed (three elections, on hr-main)

| Election | State | Why it exists |
|---|---|---|
| Supreme Student Government 2026 | **OPEN**, `LIVE`, 3 positions, 6 candidates, 6 on the roll, 2 officers, 6 reactions | voting is demoable immediately; roll includes one learner with **no login** |
| Student Council President 2026 | **PUBLISHED**, 3 ballots, sealed `tallyHash` | a finished contest; its chain is built with the **production** hash functions, so it verifies on a pristine seed |
| Grade 7 Class Officers 2026 | **DRAFT**, narrowed to G7, roll **not** seeded | opening it runs `buildRoll()` + `matchesLearnerScope` + the roll seal for real |

Demo imagery is written as **real PNG bytes at true dimensions** by
`prisma/demo-image.ts` (a minimal encoder), so the branded page and candidate
gallery render on a fresh seed and `MediaAsset.width/height` match the bytes.

### Phase 1 — deviations from the plan, recorded

- **7 models, not 8** — the plan's count was an estimate; `ElectionReaction` was
  added for the "reactions" requirement.
- **`Election.tier` deliberately absent** in favour of the campus feature flag.
- **A third seeded election** (the DRAFT) was added beyond the plan's two, so the
  eligibility filter is exercised live rather than only asserted.
- **`AuditService` deliberately not injected** — see above.

### Phase 1 — re-verified end to end, 2026-10-13 (`scripts/verify/elections.mjs`)

The durable, re-runnable matrix — **57 passed, 0 failed**, written as a test rather
than a transcript so it can be run again after any change. It covers the console
path a browser walk would have covered, which is the point: there was no browser
driver on this host, so the interface was proven through the API it actually calls.
*(Since 2026-10-13 there is one, and the pages themselves render clean — see Last
checkpoint. A matrix passing is still not a render, which is exactly what the
browser pass then demonstrated by finding 15 dead routes behind 200s.)*

| § | What it proves |
|---|---|
| 1 | cross-tenant isolation — a hr-north caller cannot see or touch a hr-main election |
| 2 | roll-based eligibility — off-roll accounts are refused at the ballot and the cast |
| 3 | one ballot, one receipt — and the plaintext receipt is nowhere in the database |
| 4 | a double vote is a **409**, not a second ballot |
| 5 | invalid selections → **400** with **zero** ballots written |
| 6 | concurrent casters → contiguous `seq`, no gaps, no `P2002` |
| 7 | receipt verify — the real one returns the voter's own selections; a forged one is **404** |
| 8 | close-and-seal — `tallyHash` matches the recomputed head |
| 9 | **SQL tamper → chain `valid:false`; restore → valid again** (the actual guarantee) |
| 10 | `publish()` refusals — from OPEN, and from a state with no sealed head |
| 11 | the whole console path: create → candidate → edit → appoint officer → **officer can manage but cannot create** → open/seal → eligibility frozen while the title stays editable → re-open refused → ballot fixed → remove officer → officer loses access → close → publish |
| 12 | opening refusals — no positions, a position with no candidates, an empty roll |
| 13 | the window is **server-enforced** — an election opened ahead of `startsAt` reports `open:false` and refuses the cast with **403** |
| 14 | no tally leaks before it is public |

Two failures during the first run were **harness** bugs, not product bugs, and both
are worth not re-introducing:

- `psql -c "SET …; SELECT …"` **prints the `SET` command tag**, so capturing stdout
  without `-q` and taking the first line wrote the literal string `SET` into a hash
  column during the "restore the tampered row" step. The API's tamper detection was
  correct both times. **Add `-q` and take the last non-empty line.**
- The "no tally on the public payload" probe originally used a **CANCELLED**
  election, where the caller has no roll entry — so the **404** stood in for the
  conclusion instead of proving it. It now probes an OPEN election the caller is
  eligible for, so a **200** is the API answering a real voter.

**The matrix is destructive by design** (it mutates the roll, the chain, and the
lifecycle). Restore afterwards:

```bash
node scripts/verify/elections.mjs
npm run db:seed && npm run db:rls
```

### Phase 1 — the browser walk is the one gap, stated plainly

`/admin/elections` prerenders statically and the build proves it does not throw;
`/admin/elections/[id]` and the five `/vote` routes are **dynamic (`ƒ`)** and were
never rendered in a browser. What stands in for that walk is the API-contract probe
above plus a live probe of every endpoint the console calls (`/elections/admin`,
`/:id/admin`, `/roll`, `/audit`, `/chain`, `/live`) against a seeded database. Two
real details were found that way: `/chain` also returns a `ballots` array the
console's local interface ignores, and the audit's `publicChainExposes` string names
`selections` as exposed — so the UI renders honest copy rather than a softer
paraphrase. **A browser pass is still owed before release.** *(Closed 2026-10-13: all
six of these routes render clean, 0 exceptions — see Last checkpoint.)*

### Phase 3 — Academic tasks (M17), what landed

Teacher-authored coursework: **assignments, activities, projects and online
quizzes**, scoped to the caller's own loads, with a submission board whose job is
to answer *"who hasn't handed in, and what still needs marking?"* without a second
click.

**Backend** (`modules/tasks`, 6 models / 6 enums + RLS)

- **`Task`, `TaskQuestion`, `TaskOption`, `TaskSubmission`, `TaskAnswer`,
  `TaskStudentOverride`.** All five `@@unique`s are on **non-nullable** columns
  (`[taskId, studentId, attempt]`, `[submissionId, questionId]`, `[taskId,
  studentId]`, …), so the nullable-unique trap that caught three tables in this
  plan **does not recur here** — recorded rather than assumed. `writeAnswers`
  therefore uses `upsert` on `submissionId_questionId` legitimately.
- **No `@Roles()` anywhere on the tasks controller, deliberately** — same reasoning
  as elections. "Is this my class?" is a row-level fact, so authorisation is
  `resolveLoad(tx, caller, loadId, 'author' | 'read')` inside the tenant
  transaction: `FACULTY` is restricted to `load.facultyId === caller.sub`, which is
  a **reuse of the existing ownership check**, not a second one. A teacher cannot
  read or write another teacher's class by changing an id.
- **`Grade` is `@@unique([enrollmentId, subjectId, termId, component])`, so a task
  can never be its own grade row.** Task scores are the granular record;
  `POST /tasks/:id/push-to-gradebook` writes the **component aggregate** onto the
  **existing** `Grade` row and **refuses with 409 when `Grade.lockedAt` is set**.
  Any change that writes one `Grade` row per task is a regression, not a feature.
- **The clock is the server's.** `SubmitDto` has **no timestamp field** at all, so a
  client cannot supply an excuse for itself; `startAttempt` computes `expiresAt`
  from the server's `startedAt`; `submit` stamps either now or, for an attempt
  whose clock already ran out, the **expiry that was set when it started**
  (`moment = autoSubmitted ? expiry : now`). The student's countdown is decoration.
- **Answer-key hygiene.** The learner projection strips `isCorrect` and
  `explanation` and sends options through `orderOptions`, which shuffles per
  submission id — so the served array *is* the display order and a page must never
  sort it. `tolerance` is the one piece of `meta` a learner may see.
- **`sumAwarded` returns `null` if *any* answer is unmarked**, and a null total is
  stored as `score: null` — so a partially-marked save records status `GRADED` with
  no score. The grading UI refuses to save until every question carries an explicit
  mark (including a conscious zero), and says why.

**Web**

| Route | Purpose |
|---|---|
| `/faculty/tasks` | the teacher's task list, with per-task board numbers inline |
| `/faculty/tasks/[id]` | the **submission board** — every *enrolled* learner, not every submission |
| `/faculty/tasks/[id]/grading` | the grading queue: one submission at a time, ← / → to page, save advances |
| `/faculty/tasks/[id]/questions` | the question builder (choice buttons + typed answers) |
| `/student/tasks` | the learner's to-do list, bucketed by the server |
| `/student/tasks/[id]` | read · start · answer · autosave · hand in · see the mark |
| `/parent/children/[id]` | a read-only **Tasks** section, above attendance |
| `/student` · `/faculty` | "pending tasks" and "to grade / missing" strips, reusing `StatCard` |

- **The board lists the class, not the submissions.** Rows come from `Enrollment`,
  so a learner who never opened the task is **present by construction** rather than
  inferred from the absence of a row — which is what makes "missing" trustworthy.
- **`GET /student/tasks/:id` returns `submission: null` once a task is handed in**,
  because the open attempt is gone. The runner falls through to
  `GET /student/tasks/:id/submission` for the learner's own record, and both are
  read on load. Proven live: a handed-in task returns `submission: null` with
  `attempts: 1`.
- **`LearnerTasksPayload` and `LearnerTasksViewPayload` are deliberately different
  shapes.** The learner's own call carries `toDo`; the parent/teacher read of
  somebody else's work carries none, because a reader is not the person with
  something to do. Live-confirmed: `/tasks/learner/:id` has **no `toDo` key**.
- **The dashboard strips suspend their request when the campus lacks the module**
  (`useApi(feature ? path : null)`) and render nothing on failure — an optional
  module that is not loading is not worth an error banner over a whole dashboard.

**Verified live — `node scripts/verify/tasks.mjs` → 129 passed, 0 failed**

Re-run against a freshly rebuilt API on 2026-10-13 after the `listTasks` change
(see below); the database was reseeded and RLS re-applied afterwards. The matrix
covers cross-tenant isolation, "a draft is invisible", a teacher locked out of
another teacher's class on create/board/grading, the server-stamped submission
time (a client-sent 2020 timestamp is ignored), a hard-closed task refusing a new
attempt, timed-quiz auto-marking with per-question marks persisted, the excused
learner leaving the denominator, magic-byte upload validation, the duplicate-file
flag, a parent reading only their own child (**404, never 403**), and the load
picker offering only the caller's own classes.

Post-reseed smoke test of the shapes the new pages read:

```
GET /tasks            → 200, counts {total:5, draft:1, published:4, overdue:2,
                        awaitingGrading:1, missing:3}, every row carrying
                        enrolled/submitted/missing/toGrade/excused/overdue
GET /student/tasks    → 200, toDo {overdue:0, dueSoon:0, upcoming:0, submitted:2}
GET /student/tasks/:id→ 200, submission:null (handed in), no `isCorrect` anywhere
GET /tasks/learner/:id→ 200, {student, tasks}, no `toDo`
```

### Phase 3 — `listTasks` now computes the board numbers in one pass

`GET /tasks` gained `enrolled` / `excused` / `missing` / `toGrade` per row plus a
`counts` block, so the faculty dashboard strip and the task list can answer "what
still needs marking" without opening each task. Two things about it are
load-bearing:

- **`enrolled` comes from `Enrollment`**, grouped once for every section on the
  page — not from submission rows, and not one query per task. "Missing" therefore
  means *enrolled, not excused, nothing handed in*, the same construction the board
  uses, so the strip and the board cannot drift.
- **`missing` is floored at zero**: a learner can be enrolled *after* a task is
  set, and a negative count would read as a bug rather than as new intake.

### Phase 3 — the gap, CLOSED 2026-10-13

Same gap as Phase 1: **no browser pass** *(at the time — closed 2026-10-13; see Last
checkpoint)*. There was no browser driver on this host,
so `/faculty/tasks/**` and `/student/tasks/**` were proven through the API they
call (the 129-check matrix plus the shape smoke test above), and the web build
typechecks clean — but the pages themselves were never rendered. `TaskGrading`
and `QuestionBuilder` are the two most likely to have a presentational defect that
only a render would show. **A browser pass on `/faculty/tasks/**`,
`/student/tasks/**` and the parent Tasks section is owed before release.**
*(Closed 2026-10-13. `/parent/children/[id]` was the last route added, on 2026-10-13,
precisely because this sentence named it — and it is the one route the pass asserts on
content, since a parent page can render cleanly with the Tasks panel absent. See Last
checkpoint.)*


### Phase 0 — what landed

- **Feature flags are now real.** `Campus.featureFlags` existed and was **never
  written by anyone** — the whole flag system was dead. The canonical catalog now
  lives in `packages/shared/src/feature-flags.ts` (`CampusFeatureFlags`,
  `ElectionTier`, `FeatureKey`, `FEATURE_KEYS/LABELS/DESCRIPTIONS`, `isFlagRecord`,
  `campusFeatures`, `hasFeature`, `campusHasFeature`); `apps/api/src/common/feature-flags.ts`
  re-exports it and adds `assertFeatureEnabled(prisma, campusId, key)` → **403**,
  mirroring `assertFaithEnabled`. **All flags fail closed** (`isOn` requires the
  literal `true`), so an unset or malformed flag is OFF.
- **Both campuses seeded, equal access / tiered extras.** hr-main is
  `elections.tier = ADVANCED` + `tasks.onlineQuizzes` + `tasks.analytics`; hr-north
  is `STANDARD` core-only. **Both get `elections.enabled` and `tasks.enabled` = true** —
  the flag decides *what a campus bought*, never *what it's capable of*. The seed
  writes flags in both the `create` **and** `update` branch, so re-seeding an
  existing campus applies them.
  Verified live against the real seeded rows:
  `hr-main` → all six keys true · `hr-north` → `elections`/`tasks`/`attendance.idScan`
  true but `elections.advanced`/`tasks.onlineQuizzes`/`tasks.analytics` false ·
  unset and garbage → every key false.
- **Nav gating.** `NavItem.feature?: FeatureKey` beside the existing `faithOnly`;
  `AppShell` filters on it; `session.hasFeature(key)` resolves from the active campus.
  **Client-side gating is cosmetic only** — the API gates the same key server-side,
  and *that* is what keeps a module closed.
- **Icons: 78** (was 64, +14): `ballot, trophy, radio, hourglass, scan, qrCode,
  camera, fingerprint, userCheck, signature, image, timer, paperclip, target`.
  Verified 78 total, no duplicates.
- **Media pipeline** (`modules/media`) — the highest-risk new surface, since these
  are **minors' photographs**. Upload is authenticated; read is by a **15-minute
  HMAC-signed URL bound to one asset + campus** (a plain `<img>` cannot send an
  `Authorization` header and the web app keeps its token in `localStorage`, so a
  Next server route cannot read it either). Hardening, all mandatory:
  **magic-byte validation** (never `Content-Type`, never the filename),
  **SVG rejected outright** (script-bearing), 5 MB cap, uuid filename with the
  extension derived from the sniffed type, storage at
  `apps/api/uploads/<campusId>/<uuid>.<ext>` — **outside any web root** (no
  `apps/web/uploads` exists), served with `X-Content-Type-Options: nosniff`,
  `Content-Disposition: inline`, `Content-Security-Policy: default-src 'none'; sandbox`,
  `Cache-Control: private, max-age=900`. **Honest tradeoff:** a bearer token appears
  in a URL for this one route, so it can reach access logs; mitigated by the 15-minute
  expiry and campus binding, with fetch-as-blob the alternative if that is unacceptable.
- **`User.photoAssetId` was added** because **staff have no `Person` row at all**
  (the plan had assumed `Person` covered everyone). `findSelf` resolves "my photo"
  as `person.photo ?? user.photo`.
- **`modules/profiles`** — self-service `GET/PATCH /profiles/me` (photo + email,
  phone, address **only** — official identity is not writable there) and the
  registrar-managed `GET/PATCH /profiles/:personId`. `findSelf` deliberately does
  **not** call `requireTenantCampusId()` (network accounts have no campus); it
  captures the caller's own `campusId` from their account row and uses that for the
  Person lookup — **never the header**. `Person` is not RLS-scoped, so the
  campus-scoped Student/Guardian lookup is the real gate, which makes cross-campus
  reads **404 rather than leak**.
- **`/account`** — one page for every role, wearing the shell of whichever portal
  the role belongs to (`portalForRole`), reachable from the user menu.

### Phase 0 — verified live (39/39 checks)

Against the running stack, not asserted: SVG-renamed-as-JPEG **rejected by magic
bytes**; >5 MB **rejected**; forged / missing / **cross-campus** media tokens all
**404**; a student `PATCH /profiles/me` on an official field **refused**; registrar
official edit **allowed and audited**; a student hitting the official route **403**;
cross-campus profile read **404**; spoofed tenant header **403**. RLS re-audited
after the push: **21/21 tables** ENABLE + FORCE + exactly one policy.
`/account`, `/student`, `/admin` all serve 200.

### The `prisma db push` for Phase 0 was additive

Confirmed with `prisma migrate diff` **before** applying — 1 nullable column
(`User.photoAssetId`), 1 unique index on a column that is all-NULL, 1 FK. No
`DROP`, no `ALTER` of existing data. Verified rather than trusting Prisma's generic
warning. `npm run db:rls` was re-run afterwards, as always.

### Three gotchas — each cost real debugging time

**1. `node_modules/@aass/shared` is a COPY, not a symlink.** Editing or building
`packages/shared` alone does **nothing** for any consumer. The built `dist` must be
copied across:

```bash
npm run build -w packages/shared
rm -rf node_modules/@aass/shared/dist && cp -r packages/shared/dist node_modules/@aass/shared/dist
```

This surfaced as `Module '"@aass/shared"' has no exported member 'FeatureKey'` in
the web typecheck while the source was demonstrably correct. Root scripts run
`npm run build -w packages/shared` first, so a full root build hides the problem —
it only bites when building one workspace.

**2. class-transformer materializes every declared DTO property.** `Object.keys(dto)`
therefore lists keys holding `undefined`, not just the keys the client sent. The
audit trail was claiming changes that never happened (the *writes* were correct —
each guarded by `!== undefined` — but the meta was lying). Fixed with a
`changedFields()` filter that keeps `null` (clearing a field is a real change) and
drops `undefined`. Any handler that records a field list in audit meta needs this.

**3. Every `DateTime` column is `timestamp WITHOUT time zone`, so the process TZ
is a silent deadline skew.** Prisma's default mapping on PostgreSQL is
`timestamp(3)` with no zone, and this machine's Postgres runs at
**`Asia/Kuala_Lumpur` (UTC+8)**. Verified good on 2026-10-13: the API round-trips
a `startsAt` **byte-exact** (sent `2027-03-15T04:30:00.000Z` → stored
`04:30:00` → read back `04:30:00.000Z`, **0 ms drift**), and a fresh seed writes
UTC too (`daysFromNow(-2)` landed exactly on UTC-now − 2 days). **So nothing is
currently wrong.** But the safety depends entirely on every writer agreeing to
mean UTC, and `psql` does **not**: in a `Asia/Kuala_Lumpur` session
`SET "endsAt" = now() - interval '1 hour'` stores **local** wall-clock, which
Prisma reads back as an instant **8 hours in the future** — a vote that should
have been refused then succeeds. **When writing these columns by hand, use
`now() at time zone 'UTC'`.** This bit the Phase 1 verification harness and cost
an hour of chasing a phantom authorisation bug; the harness now carries a
round-trip drift assertion so the invariant cannot regress unnoticed. It matters
most for Phase 3, where a `dueAt` skew is a student's grade.

> A stale reading of `18:34` against a `10:34` UTC clock in the *previously*
> seeded rows was traced to a seed run whose process environment carried a
> non-UTC `TZ` — not to a live defect. Had it been real, every deadline in the
> product would have been 8 hours wrong. If elections ever look open when they
> should be shut, check the process `TZ` first.

## Runtime environment (restored 2026-10-13)

PostgreSQL had vanished; it is back as **portable binaries**, which is what the
repo always assumed:

- Binaries: `C:\pgsql\pgsql\bin\` — exactly the path `db:rls` hardcodes
  (`C:/pgsql/pgsql/bin/psql.exe`), so that script runs unchanged.
- Data dir: `C:\pgsql\data` (created with `initdb`). No admin rights required.
- Start: `C:/pgsql/pgsql/bin/pg_ctl.exe -D "C:/pgsql/data" -l "C:/pgsql/data/server.log" start`
  Stop: same with `stop`. Check: `pg_isready -h localhost -p 5432`.
- Roles: `aass_owner` (superuser, used by `db:rls`), `aass_app`
  (**NOSUPERUSER** — required, or RLS would be bypassed entirely).
- Auth: `scram-sha-256` by default; a loopback-only `trust` line for
  `aass_owner` was added to `pg_hba.conf` because `db:rls` passes no password by
  design. Everything else, including the app's `aass_app` connection,
  authenticates with a password.
- `apps/api/.env` → `DATABASE_URL=postgresql://aass_app:aass_app_pw@localhost:5432/aass`

## Verified end-to-end on 2026-10-13 (live, not asserted)

| Check | Result |
|---|---|
| `npm run build` (shared + api + web) | clean, 45 pages |
| `db:push` → `db:rls` → `db:seed` | clean, exit 0 |
| `GET /v1/health` | `{"status":"ok","db":"up"}` |
| `POST /v1/auth/login` | 200 + JWT |
| Tenant isolation (7 cases, see below) | correct |
| M11 faith gate: Catholic campus | 200 |
| M11 faith gate: non-Catholic campus | 403 |
| Role guard `GET /tenancy/organizations` | 403 campus roles / 200 superadmin |
| Seeded transmutation values | match DO 8 s. 2015 exactly |
| Web `/` and `/sign-in` | 200, Lucerne classes present |

## Security fix applied 2026-10-13 (was: cross-tenant data leak)

`TenantContextMiddleware` took `x-tenant-id` straight from the request header
and `withTenant()` pinned `app.tenant_id` to it. **Nothing checked the header
against the authenticated user**, so any signed-in user could read any campus's
students, grades and payments by changing one header. Proven live: a campus admin
spoofing the other campus's id received that campus's students.

Fixed in `common/tenant-context.ts` + `modules/auth/jwt-auth.guard.ts`:
`bindTenantToUser()` runs right after the JWT is verified and pins a
campus-bound account to its own campus, refusing a mismatched header with 403;
only network-scoped roles (`campusId === null`, i.e. SUPER_ADMIN / HR_OFFICER)
may select a campus. A missing header for a network role is now a 400, not a 500.

This matches what the client already intended (`apps/web/src/lib/session.tsx`
pins campus users) — the policy existed only in the UI.

### `User` RLS policy added 2026-10-13

`User` was the last table carrying `campusId` with no policy. It could not take
the standard pattern, because accounts are read *before* a campus is known:
`auth.controller.ts` resolves a user by email at login, and `UsersController`
queries outside `withTenant`. A fail-closed policy would have returned zero rows
and broken authentication outright, so `user_tenant_isolation` deliberately
differs from every other policy in `001-rls.sql`:

- **Unset `app.tenant_id` is admitted** — login and the users directory keep working.
- **`campusId IS NULL` is readable** — network accounts (SUPER_ADMIN, HR_OFFICER)
  legitimately have none, and five relations resolve to `User` from *inside* a
  tenant transaction (`Grade.lockedBy`, `Payment.receivedBy`, `Section.adviser`,
  `SectionSubject.faculty`, `ServiceHourLog.reviewedBy`). Excluding them would
  have silently rendered those names blank.
- **`WITH CHECK` is stricter than `USING`** — a tenant-pinned session may only
  write rows for its own campus, so it cannot mint a network-wide account.

Verified live: unset tenant → 17 users (all); tenant `hr-main` → 15 (13 own + 2
network, zero `hr-north`); tenant `hr-north` → 4 (2 own + 2 network, zero
`hr-main`). Write probes under `hr-north`: moving a user to NULL campus → blocked,
to `hr-main` → blocked, to its own campus → allowed. All five relation joins
resolve 100% (`resolvable == total_fk`). Login for all roles, `GET /users` for
campusadmin (13, own campus only) and superadmin (17), `GET /academic/faculty`,
and the spoofed-header 403 probe all still pass.

**Residual limitation, stated plainly:** because an unset tenant must be
admitted, an endpoint that bypasses `withTenant` still sees every campus's users.
This is a second layer over the conventional path, not a replacement for
`UsersController.scopeWhere`. Making it fail closed would require a separate
session variable for auth/bootstrap contexts and touching login — not worth the
risk to a working auth path.

### Tenant-scope escalation closed 2026-10-13 (was: same impact as the leak above)

Found while fixing the `PATCH /users/:id` gap below, and **worse than that gap**:
it restored the full cross-tenant read the earlier fix had closed, without any
role change. `bindTenantToUser` decided "is this caller network-scoped?" from
`campusId === null` — a **mutable column** — rather than from the role. Combined
with `PATCH /users/:id` accepting `campusId: null` for *any* role, a campus admin
could mint a `CAMPUS_ADMIN` on its own campus, clear its campus, log in as it,
and select any campus.

Reproduced live before fixing: after that three-step chain, the probe account
read `GET /students` with `x-tenant-id: hr-north` → **200, hr-north's roster**.

Fixed in three layers, each independently sufficient:

1. **`bindTenantToUser` keys off the role, never the column.**
   `NETWORK_SCOPED_ROLES = [SUPER_ADMIN, HR_OFFICER]`. A campus-scoped role with
   no campus is a data-integrity failure and now **fails closed (403)** instead
   of being promoted to network scope. This alone makes the chain inert.
2. **`PATCH /users/:id` validates `dto.campusId`.** A `CAMPUS_ADMIN` may not move
   a user to another campus or to `null`; its own campus remains a no-op 200.
3. **`create`/`update` enforce one role↔campus invariant.** A campus role must
   hold a campus; a network role must not (assigning one clears the campus, as
   `create` now does too). Without it an update could orphan a campus account —
   which, before fix (1), was exactly the escalation.

Verified on the rebuilt binary (PID 26640): the stranded probe account now 403s
on **both** campuses; campus admin → `null` 403, → other campus 403, → own campus
200; even SUPER_ADMIN cannot orphan a campus role (403) while a legitimate
cross-campus move still returns 200. Promotion `FACULTY → HR_OFFICER` auto-clears
the campus; demotion back is refused (403) unless a campus is named. All 17 demo
logins still succeed, `/users` returns 13 (campusadmin) / 17 (superadmin), the
spoofed-header probe is still 403, and superadmin with no header is still 400.
All probe accounts were deleted; the demo data is back to 17 users.

The admin user form (`components/admin/user-form.tsx`) listed *every* campus to a
`CAMPUS_ADMIN` — it was offering an action the API now correctly refuses — so its
campus selector is locked to the caller's own campus for that role.

### Payment paths hardened 2026-10-13 (mock gateway + overpayment)

Two defects in how money moves, both closed at every entry point. Shared helpers
live in `modules/portal/tenant-helpers.ts` so finance and portal cannot drift.

**1. The mock gateway ran unconditionally.** `POST /portal/me/payments` minted a
`MOCK-` reference and let the payer confirm *their own* payment — and a CONFIRMED
payment is exactly what reduces a balance. On a demo host that is the point; on a
real one it settles a genuine balance for free. Now `assertMockGatewayEnabled()`
runs first in both portal handlers and throws **503** unless `PAYMENTS_MOCK` says
otherwise: an explicit `true`/`false` wins, and with the flag unset it is on
outside production and **off in production**. The endpoints refuse to serve rather
than quietly fake a payment. Verified live: 503 with `PAYMENTS_MOCK=false`.

**2. Overpayment was permitted, at four separate entry points.** A mistyped amount
drove the balance negative, and because a PENDING row was never counted, several
pending payments could be stacked and confirmed one by one past the total.
`outstandingBalance()` (assessed total − CONFIRMED payments, per assessment or per
account) is now checked before every write that settles money:

| Entry point | Guard |
|---|---|
| `POST /finance/payments` (records CONFIRMED immediately) | rejects with **400**, unless `allowOverpayment: true` |
| `POST /finance/payments/:id/confirm` | rejects with **400** — this is what closes pending-stacking |
| `POST /portal/me/payments` | rejects with **400**, never overridable (the payer types the amount) |
| `POST /portal/me/payments/:id/confirm` | rejects with **400** — re-checked, since the balance moves here |

An intentional advance is still expressible: `allowOverpayment` is an explicit,
audited opt-in on the staff route, and the error message names it. The epsilon is
`MONEY_EPSILON` (0.005) so a payment of exactly the outstanding balance passes.

Verified live, both sides. **Finance:** 40,000 against 30,500 → 400; exactly
30,500 → 201; 5,000 with `allowOverpayment` → 201. **Portal:** 40,000 → 400;
5,000 → created; a 35,500 pending opened ahead of a partial payment then blocked
on confirm → 400; 100 against a negative balance → 400.

> **Demo data restored.** All seven runtime-created payments (`2026-0004` …
> `2026-0010`, incl. the two created while verifying this) and their audit rows
> were deleted; the seeded three (`2026-0001`…`0003`) remain and every balance is
> positive again.

## Authorization audit (2026-10-13, live)

After the tenant leak, every route and every row-level ownership check was
audited. **84 routes across 14 controllers.** Only four carry no `@Roles`, and
three of those are correct by design (`POST /auth/login`, `GET /auth/me`,
`GET /health`); the fourth, `GET /tenancy/campuses`, is needed by the client to
bootstrap and exposes only campus names/slugs/level types.

Row-level ownership — the layer a role guard does *not* cover — was probed live:

| Probe | Result |
|---|---|
| Parent requests a child that is not theirs | 404, no data |
| Parent requests their own child | 200 |
| Student's `/portal/me/grades` | own grades only |
| `campusadmin` lists `/users` | own campus only, no cross-campus rows |
| Faculty reads another faculty's gradebook | 403 |
| Faculty **writes scores** to another's gradebook | 403, zero rows written |
| Faculty **finalizes/unlocks** another's gradebook | 403 |
| Faculty takes attendance for another's class | 403, zero rows written |
| Faculty reads an unassigned load | 404 (fails closed) |
| Student/parent confirms another student's payment | 404, status unchanged |

Ownership is enforced in `resolveScope()` in both `grading.service.ts` and
`attendance.service.ts`; attendance is the stricter of the two — it also
requires the class **adviser** for homeroom attendance.

## Open observations (not defects, but not release-ready)

- **`User` RLS is a partial layer, by necessity.** See the section above — an
  unset tenant must be admitted for login to work, so endpoints that bypass
  `withTenant` are still governed only by `UsersController.scopeWhere`.
- **A campus admin could move a user off its campus — FIXED 2026-10-13.** See the
  escalation section above; this was the enabler, and the fix covers it. The rule
  to preserve: a `CAMPUS_ADMIN` may only write users on its own campus, and a
  campus-scoped role must always hold a campus.
- **The portal payment flow is still a mock** (`mockReference()`, `mock: true` in
  the audit meta) — deliberate and labelled in `portal.module.ts`. It is now
  *gated* (below), so it cannot settle a balance on a deployment that has no
  gateway; a real GCash/Maya integration is still the outstanding work.
- **A negative balance is now only reachable deliberately.** The −1,500 previously
  recorded here turned out to be **test pollution, not a seeded state** — a mock
  payment left over from verification. Test artifacts were removed on 2026-10-13
  and every balance is positive again (Angel 35,500 · Juan 26,500 · Pedro 25,000 ·
  Maria 18,500). See the payment-hardening section below.
- **The elections tier is not enforced server-side, by design.** The API checks
  `assertFeatureEnabled(…, 'elections')` on every route; `elections.tier` only
  decides which optional surfaces render. A STANDARD campus calling an Advanced
  endpoint directly gets a 200. That is deliberate — hiding a panel is not a
  security boundary and the Advanced surfaces (banner, galleries, turnout, CSV
  export) expose nothing a voter could not already see. If a future Advanced
  feature ever carries data the campus did not buy, it needs its own gate rather
  than inheriting this one.
- **~~No browser has rendered~~ `/vote/**`, `/admin/elections/[id]`, `/faculty/tasks/**`,
  `/student/tasks/**`, `/scan`, `/admin/attendance` or `/faculty/attendance`.**
  **CLOSED 2026-10-13:** the browser pass ran and **all 17 routes render clean**
  (0 uncaught exceptions, 0 error boundaries, 0 broken images, no horizontal page
  scroll at 1440px or 400px) — see Last checkpoint. Re-run it with
  `node scripts/verify/browser-pass/shots.mjs <outDir>`. **Qualified 2026-10-14: the
  400px half of that was vacuous until then** — the check used CDP `mobile: true`,
  under which Chrome widens the layout viewport to the content width (`innerWidth 646`
  for a requested 400), so `scrollX` could never move and **every** page passed. The
  corrected config still gives 17/17, and a **49-route sweep at 400px — every static
  route, 49/49** (see Last checkpoint) is the wider claim. The earlier reasoning is
  kept because it was right about the risk and wrong about the proxy: the API
  contracts are proven and every route shell serves 200, **and neither of those says
  anything about the pixels** — 15 of the 16 were dead behind 200s on the first run.
  `ScanStation` was the highest-risk of them, and it renders correctly.
- **`AttendanceScan` is append-only and grows without bound.** It is the anti-dispute
  ledger, so nothing prunes it, and there is no retention policy or archival job. At
  school scale a campus adds a few hundred rows a day, which is nothing for years —
  but a term-time peak on a large campus is unbounded, and nobody has decided how
  long a refusal is worth keeping. **A retention decision is owed, not a bug fix.**
- **The scan station has no offline mode.** A read that cannot reach the API is a
  failure the operator sees and retries; there is no local queue that survives a
  network drop. The paper sheet on `/faculty/attendance` is the stated fallback, which
  is why it stayed in core rather than behind the flag.
- **Staff attendance has no leave or holiday calendar.** `workSchedule` is a weekly
  pattern, so a scheduled day that is a public holiday reads as "not timed in" rather
  than "not expected". The staff day view says **not in**, not absent, for exactly this
  reason — the data does not support a stronger claim.

## Known risks

- **Historical host-security warning and current owner direction (2026-11-30).**
  A NetSupport RAT was reported on this laptop on 2026-10-13; this file contains
  no independent forensic cleanup/rebuild report. On 2026-11-30, the repository
  owner explicitly confirmed that the current I-LEARN self-hosted runner is
  trusted and authorized continued use for development and functional
  verification. Follow that direction for routine work, avoid repeating the
  lengthy full test/build cycle when targeted checks are sufficient, and do not
  re-register or replace the runner. This records the owner's assurance; it is
  not a claim that a new forensic scan or rebuild was performed. No credential
  rotation is claimed by this entry.
- **Local Postgres is development-grade.** `trust` for `aass_owner` on loopback,
  `JWT_SECRET=dev-secret-change-me`, and the seeded `ChangeMe_123` password are
  all fine locally and must not survive to production.
- **Classifier outages** refuse Write/Bash/Agent but allow Read/Glob/Grep. The
  gate is per-tool and flaky.
- **Stale-process trap.** `TaskStop` kills the npm wrapper but not the `node`
  child, which keeps holding port 4000 and silently serves the old build. After
  rebuilding the API, confirm the listening PID actually changed before trusting
  a test result.
- **`scripts/verify/attendance.mjs` is not idempotent — reseed first.** It verifies
  the *seed's own fixtures* (an OPEN MAT-G7 session and a CLOSED SCI-G7 session for
  today), so a second run over the first run's residue aborts with
  `409 That class already has an open session today.` The recipe is
  `npm run db:seed && npm run db:rls` **then** the script, every time. This is by
  design — the script proves the seed as much as the code — but it means a red run
  that says `409` is usually a dirty database, not a regression. `tasks.mjs` and
  `elections.mjs` want the same treatment.
- **The task matrix's residue is PUBLISHED and parent-visible.** Reseeding matters more
  here than the `409` above suggests, because `tasks.mjs` leaves its fixtures at
  `PUBLISHED`, and a published task is readable by every enrolled learner *and* by their
  parents. Measured 2026-10-13 against a DB the matrix had run on: faculty saw **10
  tasks, 8 PUBLISHED**, of which **4 were titled `Verification …`** — and the parent
  Tasks panel on `/parent/children/[id]` listed them by name
  (`Verification closed 1791901544332`, `Verification late 1791901544208`,
  `Verification upload 1791901544768`). **This is demo-data hygiene, not a product
  defect** — the matrix is doing its job by creating real tasks. But reseed before
  demoing or screenshotting anything, and do not read a screenshot of a dirty database
  as evidence about the product. (The browser-pass harness used to carry a comment
  claiming this residue was `ARCHIVED`; that was wrong and is corrected in
  `scripts/verify/browser-pass/shots.mjs`.)
- **Rebuilding `apps/web` under a running `next start` breaks the server.** The
  rebuild replaces `.next/static` with new content hashes while the running process
  still holds the old manifest. **The symptom is worse than the "pages 404 on chunks"
  this bullet used to claim:** every route dies on a single uncaught
  `TypeError: (0 , l.campusHasFeature) is not a function` while still returning **HTTP
  200**, so nothing looks wrong from outside. **Only a restart clears it — a rebuild
  alone reproduces it**, and the rebuilt chunk comes back *byte-identical* (same
  content hash) with a statically correct module graph, so it reads as a bundle bug and
  is not one. Restart the web server after a build — the API
  (`node dist/src/main.js`) is immune, because it loads its code once at startup.

## Read order for a fresh session

1. `docs/agents/SESSION-STATE.md` (this file)
2. `docs/agents/SHARED-MEMORY.md` — protocol + per-agent scope
3. `docs/agents/DESIGN-SYSTEM.md` — binding visual contract
4. `README.md` — repo layout + conventions

## Current runner operating state — November 30, 2026

The older laptop/WSL handoff notes above describe an earlier setup stage and are
superseded by the observed current run: I-LEARN CI #1499 completed on the
self-hosted runner `i-learn-wsl-laptop` (host `WIN-64P48Q7CKGJ`) using the
`sfc-laptop-backend` label. The repository owner explicitly confirmed on
2026-11-30 that this current runner is trusted and authorized continued use for
development and functional verification. Keep its existing registration;
do not re-register or replace it. Use targeted verification when appropriate
and avoid repeating the full lengthy test/build cycle without a meaningful
code change. This is an owner assurance, not an independent forensic scan.
