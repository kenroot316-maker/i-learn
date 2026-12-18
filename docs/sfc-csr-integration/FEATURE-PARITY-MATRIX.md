# SFC-CSR (AASS) → I-LEARN Feature-Parity Matrix

**Baseline compared:** legacy SFC-CSR/AASS monorepo (sandbox working tree `/home/z/my-project/apps/`) vs `kenroot316-maker/i-learn` @ `83dcd51` (2026-12-15).
**Scope:** 11 roles × 3 campuses (JHS / SHS / COLLEGE), all modules.
**Method:** evidence-based enumeration, not doc trust — every row cites file paths or decorator-level greps on both codebases. Where a claim comes from the repo's own `docs/WAVE10-ANALYSIS.md` (dated 2026-10-15), it was re-verified against HEAD because ~50 commits landed since.

## 0. Verified inventories

| Dimension | Legacy SFC-CSR/AASS | I-LEARN @ 83dcd51 | Delta |
|---|---|---|---|
| Web pages (`page.tsx`) | 94 | 71 | −23 |
| Web route groups | 13 | 11 | (enroll), extra admin pages |
| API modules | 31 | 22 + 4 portal bundles | −9 module dirs |
| Controller endpoints | 351 | 229 | −122 |
| Prisma models | 67 | 52 | −15 |
| RLS posture | 43 tables forced (WAVE10) | 48 tables forced in prod + 4 shared tables guarded by tenant-scoped resolution (`docs/production-readiness.md` §3) | prod verified 2026-11-18 |
| Unit tests | 152 suites-era | 26 suites / 411 tests | grown |

Legacy-only Prisma models (all 15, grep-verified): `AssessmentDiscount`, `AssessmentInstallment`, `CrashReport`, `DeviceReport`, `Discount`, `EnrollmentEvent`, `EnrollmentPeriod`, `IdCard`, `LearningMaterial`, `NotificationTemplate`, `OutboundBatch`, `OutboundMessage`, `PaymentPlan`, `PushSubscription`, `SmsGatewayState`.

## 1. Classification legend

- **P1 — Already implemented**: present in i-learn with comparable or stronger code; evidence cited.
- **P2 — Implemented but hidden**: code exists in i-learn but is not reachable from navigation or is flag-gated; distinguish carefully from P4.
- **P3 — Incomplete**: partial backend or UI; needs completion.
- **P4 — Missing**: no i-learn code at all (grep-verified).
- **P5 — Should be improved**: present on both sides, but the legacy or real-school use case demands better.
- **P6 — Should NOT carry forward**: legacy-only artifact intentionally dropped; reason stated.

## 2. Domain-by-domain matrix

### 2.1 Tenancy, organizations & network administration

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority / note |
|---|---|---|---|---|---|
| A1 | Organization create/list | `tenancy` `@Post('organizations')`, `@Get('organizations')` | same, `apps/api/src/modules/tenancy` — and the create hardening (duplicate name/slug refuse with an honest 409 + P2002 race backstop) landed with item #10 (`d5e6e5a`); legacy's P21 E2E hardening ported | P1 | Multi-org verified in PR #28 |
| A2 | Organization edit (PATCH) | `@Patch('organizations/:id')` | **implemented** on `feat/sfc-csr-parity-integration` (commit `d5e6e5a` — SUPER_ADMIN rename audited as a network row with the before/after pair the audit drawer renders as a diff), awaiting merge — record in `ITEM-10-ORGANIZATIONS-FLAGS-COPY.md` | ~~P3~~ **done pending merge** | |
| A3 | Campus CRUD + detail + feature flags | `tenancy.controller.ts` | parity incl. `featureFlags` patch | P1 | Flags editable per campus; prod flags must never be overwritten |
| A4 | Feature-flag copy between campuses | `@Post('campuses/:id/flags/copy')` | **implemented** on `feat/sfc-csr-parity-integration` (commit `d5e6e5a` — same-org fence in tenancy.rules.ts as pure functions, VERBATIM replace never merge, null source copies as DbNull and fails closed; spec pins `50d1954b`; campus-detail picker `c788593`), awaiting merge — record in `ITEM-10-ORGANIZATIONS-FLAGS-COPY.md` | ~~P4~~ **done pending merge** | The source must be same-org — cross-org copies would leak configuration between organizations |
| A5 | Network dashboard `/admin/network` | page + endpoints | 374-line page; verified PR #28 | P1 | |
| A6 | Network operations overview `/admin/network-overview` (active learners per campus, campus-pulse) | `admin/network-overview/page.tsx`; API `@Get('campus-pulse')`, `@Get('campus-pulse.csv')` in legacy academic | **implemented** on `feat/sfc-csr-parity-integration` (commits `d988ad6` mapWithConcurrency + CampusPulseService, `eb844a9` controller wiring, `8f434ad3` spec pins, `a312ff20` §5.5 NetworkOverviewService/controller/module + spec, `eb2f9686`+`9aec3202` `/admin/network-overview` page + nav — the second lands the portals.ts nav entries the first's push omitted), awaiting merge — record in `ITEM-09-NETWORK-OVERVIEW-LEARNERS.md` | ~~P4~~ **done pending merge** | The pulse (per-campus leadership aggregate + accreditor CSV) rides ACADEMIC_READ; the §5.5 ops comparison is SUPER_ADMIN-only with per-campus RLS legs, 4-lane fan-out, failing-leg tolerance and a 60s org-keyed cache. Port adaptation named in the record: Campus.status/ARCHIVED filter dropped — this repo's Campus carries no status column |
| A7 | Cross-network learner movement console `/admin/learners` ("where is this learner enrolled network-wide" + move) | `admin/learners/page.tsx` | **implemented** on `feat/sfc-csr-parity-integration` (commits `5ad61050`+`90e0c2e0` directory + transfer API + `aass_network_transfer_student` SECURITY DEFINER SQL + apply-rls third file — the second lands the controller wiring the first's push omitted, `bdbfd4c7` apply-rls registration, `eb2f9686`+`9aec3202` `/admin/learners` console + nav), awaiting merge — record in `ITEM-09-NETWORK-OVERVIEW-LEARNERS.md` | ~~P4~~ **done pending merge** | SUPER_ADMIN only. Student's fail-closed RLS makes any Prisma-level cross-campus rewrite impossible — the narrowly-scoped audited SQL function is the sanctioned door (re-validates existence/cross-org/same-campus inside the database, moves ONE row). Enrollments close as TRANSFERRED_OUT in the source tenant; the learner's STUDENT login follows, guardian logins deliberately stay; one audit row + destination notification. `campus_archived` refusal dropped (no Campus.status here). Owed to the browser-pass route list |
| A8 | Server desk `/admin/server` (maintenance mode, OTA, SMS-gateway state) | `admin/server/page.tsx`; modules `maintenance` (7), `ota` (2), `meta` (1) | absent | P4* | *Bundle with §2.8 mobile infra decision |
| A9 | Devices console `/admin/devices` + push-delivery health | `admin/devices/page.tsx`; module `devices` (4) + `DeviceReport` | absent | P4* | *Same bundle |
| A10 | Organizations management UI `/admin/organizations` | page exists | **implemented** on `feat/sfc-csr-parity-integration` (commit `8d12003` — org cards with campuses grouped underneath, inline rename wired to the A2 PATCH, CreateOrganizationModal with slugify auto-fill; portals.ts nav entry placed exactly where legacy puts it), awaiting merge — record in `ITEM-10-ORGANIZATIONS-FLAGS-COPY.md` | ~~P3~~ **done pending merge** | Port adaptation named in the record: the Status column is dropped — this repo's Campus carries no status column |

### 2.2 Public enrollment funnel

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| B1 | Public application pages `/apply`, `/new`, `/submitted`, `/status` | `(apply)` 4 pages | 4 pages; admissions at parity + guardian provisioning ahead | P1 | |
| B2 | Public self-enrollment funnel `/enroll` + `/enroll/[campusSlug]` | `(enroll)` 2 pages ("public network landing … walks into campusSlug") | absent (route group missing) | P4 | High value for 3-campus rollout; must respect campus codes/admission windows; will gate on OPEN enrollment periods (C9, now on-branch) |

### 2.3 Academic & registrar

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| C1 | Years / terms / grading schemes / sections / subjects / loads setup | academic module | years/terms/sections/subjects/loads present; `grading-scheme` PATCH absent (string exists in grading code) | P3 | Scheme config via API gap |
| C2 | Departments CRUD + link-sections + officers + department-students | `@Get/@Post/@Patch('departments…')`, `officers`, `department-students`; page `/faculty/department` | **implemented** on `feat/sfc-csr-parity-integration` (commits `5d1584b` shared officers catalog, `3bf3d0d` API trio + module registration, `44e8dc6` activeYearId convention fix, `88639ef` RLS + `/faculty/department` web, `c68cae7`+`9da8211` schema: OfficerScope/Department/Course/ClassOfficer + wire columns — `9da8211` corrects four transcription drifts in `c68cae7`, `33304148` record), awaiting merge — record in `ITEM-08-DEPARTMENTS-COURSES-OFFICERS.md` | ~~P4~~ **done pending merge** | Registrar-grade roles run structure; a faculty records only their own class's slate. Legacy's mount-less `ClassOfficers.tsx` deliberately not ported (ITEM-08 scope note). Page keeps the legacy URL-only reachability (no nav entry) — a one-line follow-up if the owner wants it discoverable |
| C3 | College courses CRUD | `@Get/@Post/@Patch('courses')` | **implemented** on `feat/sfc-csr-parity-integration` (same commit set as C2: `3bf3d0d` carries `GET/POST /academic/courses` + `PATCH /academic/courses/:id`; `c68cae7`+`9da8211` the `Course` model + `Section.courseId` wire), awaiting merge | ~~P4~~ **done pending merge** | COLLEGE campus requirement; `linkSectionsToCourses` is the one-click idempotent wiring for program-label rows |
| C4 | SF1 + SF2 print & CSV | enrollment/attendance controllers | parity (live-verified WAVE10; SF2 scoped to faculty sections in `882237e`) | P1 | |
| C5 | SF9/SF10 report cards + SF5/SF6 | legacy academic: `sf9.csv`, `sf9/:enrollmentId`, `sf9-batch*`, `sf10*`, `sf5*`, `sf6*` | **present @ HEAD** (added after WAVE10): same endpoint set | ~~P1 (API) / P3 (UI)~~ **done pending merge** | Whole-section batch print UI implemented on `feat/sfc-csr-parity-integration` (commit `ebfdaf8`, record in `ITEM-03-DEPED-REPORTS-PRINT.md`): `/registrar/reports/print` route + entry card mounted on `/registrar/reports`. The legacy dedicated `/registrar/reports/sf9-sf10` page is **superseded, not ported**: `/registrar/reports` on this branch already renders SF9/SF10 print-ready via the shared sheets and API-rendered CSVs, and the legacy page is an older generation (pre-rename `/reports/*` endpoints, duplicated inline renderers, client-built CSV) — see ITEM-03 for the coverage verdict |
| C6 | Honors — DO 36 / DO 15 award sheet | `@Get('honors')` | `62925e7` (#66) | P1 | |
| C7 | At-risk early warning + CSV | `@Get('at-risk')`, `@Get('at-risk.csv')` | **implemented** on `feat/sfc-csr-parity-integration` (commits `09dc1d7` AtRiskService + frozen wire shape, `e7b433c` dto repair + rosterName made local, `1c192bd` EarlyWarningController routes + module wiring, `b1a5a92` 10 spec pins, `8fb79c1` web card + reports-page mount, `e4b7363f` record), awaiting merge — record in `ITEM-13-AT-RISK-EARLY-WARNING.md` | ~~P4~~ **done pending merge** | High value for advisers; legacy's `/academic/faculty-loads` half of the EarlyWarningController deliberately out of scope (named follow-up); mount moved from the legacy registrar home panel to `/registrar/reports` beside the honors sheet — adaptation corrected in the record |
| C8 | Remarks suggestion engine | `@Get('remarks-suggestion')` | present @ HEAD | P1 | |
| C9 | Enrollment periods (opening/closing windows) | `EnrollmentPeriod` model + enrollment endpoints (21 total) | **implemented** on `feat/sfc-csr-parity-integration` (commits `30ca944c` promote helpers+spec, `82d55306` RLS, `98629771`+`5659e27e` schema, `e806ae9b` seasons service+DTOs, `ca19f0ef` spec pins, `86f93725` endpoints+module, `bd8c7410`+`390d4c48` web), awaiting merge — record in `ITEM-07-ENROLLMENT-PERIODS-EVENTS.md` | ~~P4~~ **done pending merge** | Blocks controlled enrollment windows; B2's public funnel will gate on OPEN periods when it lands |
| C10 | Enrollment event history (audit trail) | `EnrollmentEvent` model | **implemented** on `feat/sfc-csr-parity-integration` (schema `98629771`+`5659e27e`; ENROLLED/SECTION_ASSIGNED/STATUS_CHANGED ledger writes at the movement sites `ff1d0641`; PROMOTED events in the promote flow `e806ae9b`), awaiting merge | ~~P4~~ **done pending merge** | Pairs with C9 |
| C11 | Student directory, 360 profile, batch enroll, status moves (DROPPED/TRANSFERRED_OUT/GRADUATED) | enrollment module | parity (`EnrollmentConsole`, `69dfa18`/`464ee2c` serialization fixes) | P1 | |
| C12 | Transferee credit evaluation | WAVE10 noted absent | still absent | P4 | |
| C13 | Bulk student import | WAVE10 noted absent | still absent | P4 | High-value for onboarding |
| C14 | Credential issuance / ID cards | `IdCard` model | absent | P5 | Later; registrar credential issuance |

### 2.4 Tasks & learning (handoff priority domain)

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| D1 | Task board: publish/archive/duplicate/push-to-gradebook/questions/analytics | tasks module 39 endpoints | 33 endpoints; decorator diff shows the **only** delta is the 5 material endpoints below | P1 | Full parity otherwise |
| D2 | **Learning materials** per load (list/create/edit/archive/unarchive) | `@Get/@Post('loads/:loadId/materials')`, `@Patch('materials/:id')`, `@Post('materials/:id/archive'\|'unarchive')`; `LearningMaterial` model; `materials.spec.ts` | **implemented** on `feat/sfc-csr-parity-integration` (commits `c09eeb7`/`6176cc1`/`105ce2e`), awaiting merge — record in `ITEM-01-LEARNING-MATERIALS.md` | ~~P4~~ **done pending merge** | Handoff: Tasks/Learning first. Additive schema; faculty + student surfaces |
| D3 | Online quizzes | `tasks.onlineQuizzes` flag, quiz endpoints | parity incl. learner projection stripping `isCorrect`, deterministic shuffle | P1 | |
| D4 | Task analytics | `tasks.analytics` flag | parity | P1 | |
| D5 | Paper submission mode | `submissionMode PAPER` | parity | P1 | |

### 2.5 Grading

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| E1 | Gradebook + DO 8 s.2015 transmutation + sheet + locks | grading module 12 | 11; MAPEH advisory + rollup serialization hardened (`fa20518`…`fa2f16e`) | P1 | Invariants preserved (unique grade row, push-to-gradebook respects `lockedAt`) |
| E2 | Grading-scheme editor per year | `@Patch('years/:id/grading-scheme')` | absent endpoint | P3 | |

### 2.6 Attendance

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| F1 | Homeroom + subject take, live roster, scan kiosk, oversight, My-attendance, SF2, append-only ledger + dedup | attendance module | parity; authz tightened (`6bb492e` scan logs oversight-only) | P1 | idScan flag untouched |
| F2 | Offline scan queue (kiosk) | documented open item (SESSION-STATE) | absent | P5 | Belongs with sfc-connect-android integration |

### 2.7 Finance

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| G1 | Fee items, assessments (incl. bulk-preview/bulk), payments (OR-number uniqueness, confirm/refund/void, idempotency `e0904a1`, `f48e4ba`), statement, collections/aging reports | finance 33 | 19 endpoints, core parity | P1 | |
| G2 | **Payment plans + installments** | `PaymentPlan`, `AssessmentInstallment`; `@Get/@Post('payment-plans')`, `@Patch('payment-plans/:id')`, `@Post('assessments/:id/regenerate-plan')`; page `/finance/plans` | **implemented** on `feat/sfc-csr-parity-integration` (commits `f020a67` engine+spec+RLS, `98609b3` schema, `d7016fd` statement blocks, `b1b91852`+`e3d8b8b` endpoints incl. the bulk-plan parity fix, `2f718424`+`3ffde65b`+`376b0b9e` web), awaiting merge — record in `ITEM-05-PAYMENT-PLANS.md` | ~~P4 — high~~ **done pending merge** | Real-school need; additive schema. Deliberate splits: discounts → G3 (item #6); overdue/SMS → the G4 provider decision (item #11) |
| G3 | **Discounts / scholarships** | `Discount`, `AssessmentDiscount`; `@Get/@Post('discounts')`, `@Patch('discounts/:id')`; page `/finance/discounts` | **implemented** on `feat/sfc-csr-parity-integration` (commits `d15cd4ef` engine restore incl. the discount applier, `6e72f121` value guard, `8cb47930` spec pins incl. the discount sections, `4eb3b5dc` RLS, `20265889` schema, `19f68eb7` endpoints+create flow, `7ac3f29d` statement blocks, `6df75a51` vocabulary+definitions desk, `e2a78ea8` composer picker, `d506c1fc` detail rendering+nav), awaiting merge — record in `ITEM-06-DISCOUNTS.md`. NOTE: `d15cd4ef`/`8cb47930` also REPAIR the branch tip (the item-#5 engine file had not persisted; the tree could not typecheck without it — disclosure in ITEM-06) | ~~P4 — high~~ **done pending merge** | Additive schema; joins the G2 engine file + statement blocks + composer pickers exactly as planned |
| G4 | Overdue collections + SMS reminders | `@Get('overdue')`, `@Post('reminders/send')`; page `/finance/overdue` | absent | P4 | Depends on SMS decision (§2.9); the G2 engine already computes `firstOverdueInstallment` |
| G5 | Parent fee breakdown page `/parent/fees` | page exists (statement under `assessment`) | **implemented** on `feat/sfc-csr-parity-integration` (commit `648fa8d`): `/parent/fees` renders one FeeStatement (SOA) per linked child; `/parent/payments` re-scoped to the legacy ChildFinanceSection view; "Fees" nav entry added — awaiting merge, record in `ITEM-04-PARENT-FEES.md` | ~~P4~~ **done pending merge** | The parent-scoped statement endpoint proved **pre-existing**: `@Roles(...FINANCE_ROLES, Role.STUDENT, Role.PARENT)` + `assertStatementAccess` (STUDENT self-only, PARENT GuardianStudent-link clamp inside the tenant tx) |
| G6 | Mock GCash/Maya gateway | legacy portal payment flow | present but **fail-closed disabled in prod** (`assertMockGatewayEnabled`; NEXT-STEPS Step 8) | P1 + P6 (honesty rule: never report mock money as received) | |
| G7 | Live payment provider | none in legacy (docs honest) | none; documented debt | P6 until verified provider + webhooks + sandbox reconciliation | Never claim live processing |

### 2.8 Notifications & messaging

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| H1 | In-app notifications | notifications module (24 endpoints legacy) | 5 endpoints; `/notifications` page parity | P1 (core) | |
| H2 | Notification templates | `NotificationTemplate` model + endpoints | **implemented** on `feat/sfc-csr-parity-integration` (commits `18aca00` schema + Guardian consent pair, `8b2fac0` RLS, `043786d` rules + 40 spec pins, `d652bfe` provider adapters, `42f81bd` DTOs + module, `89ca05e` controller + service, `078d689` web console, `6b2161c` nav), awaiting merge — record in `ITEM-11-OUTREACH-TEMPLATES.md` | ~~P4~~ **done pending merge** | Console fallback is the honest default (legacy's own design); live providers (Semaphore/Brevo) activate by env key only |
| H3 | Push delivery (web push) | `PushSubscription`, `OutboundBatch/Message`, devices health UI | absent | P4 | |
| H4 | SMS gateway + outbound queue | `SmsGatewayState`, outreach page, reminders | absent | P4* | *Decide provider before building |
| H5 | Account preferences page `/account/settings` (appearance, security, notifications) | page exists | **implemented** on `feat/sfc-csr-parity-integration` (commits `d01a2bb` version stamp + settings page, `003b743` shell UserMenu Settings entry, `7460421` record), awaiting merge — record in `ITEM-12-ACCOUNT-SETTINGS.md` | ~~P3~~ **done pending merge** | Two named adaptations: the Security section is a pointer (the session-destroying password form stays on /account — no second drifting copy) and legacy's Appearance card is deliberately not ported (Lucerne ships light-only — a theme switch would offer a choice with nothing behind it) |

### 2.9 Mobile & device infrastructure (legacy `devices`, `crashes`, `ota`, `meta`, push)

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Reason |
|---|---|---|---|---|---|
| M1 | Device registration + health, crash reports, OTA updates, meta | modules `devices` (4), `crashes` (2), `ota` (2), `meta` (1); models `DeviceReport`, `CrashReport`, `PushSubscription` | absent | P6 → re-classified later | i-learn is web-first; the Android companion is `sfc-connect-android` (separate repo, owns encrypted offline mode + role dashboards). Carry these endpoints into i-learn API **only** when the Android client is pointed at `i-learn-api.vercel.app`. Track in the Android-integration issue. |

### 2.10 Elections

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| N1 | Full integrity chain (roll flip, hash chain, receipts, verify, results) + admin console + vote portal | elections 32 | 27; identical integrity design (`elections.integrity.ts` + spec) | P1 | **PRODUCTION SAFETY: 4 real elections are untouchable; ADVANCED tier flag never overwritten** |
| N2 | `/vote/admin` wayfinding page | page ("a wayfinding page, not a destination") | absent | P6 | Cosmetic; admin console lives in `/admin/elections` on both |
| N3 | vote-5000 gamified vote + `/api/vote5000` | `vote-5000/page.tsx` (custom CSS engine), `api/vote5000` | absent | P6 | Novelty artifact, not school operations; risks confusion with real elections |

### 2.11 Faith formation

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| O1 | Sacraments, retreats, service hours, reports, coordinator workflows | faith 14 / 5 pages | faith 14 / 5 pages | P1 | Flag-gated per campus (M11), fail-closed |

### 2.12 Admissions

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| Q1 | Application pipeline, review queue, campus codes, RA 10173 consent, document retention | admissions 22 | 22; **ahead of legacy**: guardian provisioning + status reporting (`84f98ec`, `0eea201`), inactive-guardian rejection (`b8ca71b`), registrar-owned placement (`0723111`) | P1 | i-learn is the reference implementation now |
| Q2 | Entrance-exam scheduling, application-fee payment, OCR | WAVE10 gap | absent | P5 | Enhancement both sides lacked |

### 2.13 Portals (student / parent / faculty / account) & cross-cutting

| # | Feature | Legacy evidence | I-LEARN evidence | Class | Priority |
|---|---|---|---|---|---|
| R1 | Student portal (schedule/grades/attendance/tasks/fees/faith/announcements) | 9 pages | 9 pages — **`/student/excuse` implemented** on `feat/sfc-csr-parity-integration` (`ff9071a` API roles+clamp, `a39b7ca` page+nav), awaiting merge — record in `ITEM-02-STUDENT-EXCUSE-PAGE.md` | ~~P3~~ **done pending merge** | |
| R2 | Parent portal (children, per-child view, fees, payments, announcements) | 5–6 pages | 5 pages — **`/parent/fees` implemented** on `feat/sfc-csr-parity-integration` (`648fa8d`, statement-of-account page + payments re-scope + nav), awaiting merge (G5) | ~~P3~~ **done pending merge** | |
| R3 | Faculty portal (classes, attendance, gradebook, tasks, students, announcements) | 11 pages incl. `/faculty/classes/[loadId]`, `/faculty/department` | 9 pages | P3 | loadId detail may be folded into `/faculty/classes`; department page is C2 |
| R4 | Registrar portal | 10 pages incl. reports/print + sf9-sf10 | 8 pages — **`/registrar/reports/print` implemented** on `feat/sfc-csr-parity-integration` (`ebfdaf8`, whole-section batch print; the legacy `sf9-sf10` page is superseded per `ITEM-03-DEPED-REPORTS-PRINT.md`), awaiting merge → 9 | P3 | C5 UI — done pending merge |
| R5 | Scan kiosk | 1 page | 1 page | P1 | |
| R6 | Vote portal | 6 pages | 5 pages (N2) | P1 | |
| R7 | Account (profile, photo, LRN read-only, password self-service) | 1–2 pages | 1 page + password change + session revocation (PR #27) | P1 | |
| R8 | `/access` gate page | page (task 20 "curtain phase") | absent | P5 | Evaluate UX intent before porting |
| R9 | `/offline` PWA page | page | absent | P5 | Only if PWA/service worker ships |
| R10 | Separate `/landing` marketing page | page | `/` serves landing | P1 (equivalent) | |
| R11 | Announcement composer with role-audience targeting (network-wide + campus) | admin/faculty/registrar composers | parity (`Announcement.audience`, campusId null = network-wide) | P1 | |

## 3. Security review (evidence so far; deep review continues per-domain during implementation)

Verified at HEAD `83dcd51`:

1. **RLS posture** — prod: 48 campus-scoped tables ENABLE+FORCE, app role `i_learn_app` without superuser/BYPASSRLS; 4 shared tables (`Campus`, `Organization`, `Person`, `GuardianStudent`) deliberately unguarded but reached only via tenant-scoped Student/Guardian resolution — matches the handoff requirement. Any new tables (D2/G2/G3/C9/C10) **must** be added to the RLS script after `db push` (`scripts/db/apply-rls.mjs`), with tenant-scoped resolution if they touch Person. **G2 done on-branch:** `PaymentPlan` + `AssessmentInstallment` added to the standard campusId pattern (`f020a67`). **G3 done on-branch:** `Discount` + `AssessmentDiscount` added to the standard campusId pattern (`4eb3b5dc`). **C9/C10 done on-branch:** `EnrollmentPeriod` + `EnrollmentEvent` added to the standard campusId pattern (`82d55306`), and the `EnrollmentEvent` ledger rows are written inside the same tenant transaction as the movement they describe (`ff1d0641`) — RLS is the only tenant boundary they need. **Item #8 (college structure) done on-branch:** `Department` + `Course` + `ClassOfficer` added to the standard tenant-isolation array (`88639ef`); the two additive wire columns (`Section.courseId`, `Subject.departmentId`) are nullable and carry no new tenant surface. **Item #9 (network ops + learners) done on-branch:** NO new tenant table and NO policy change — the item's SQL surface is `scripts/db/003-network-learner-transfer.sql`, one SECURITY DEFINER function (`aass_network_transfer_student`) that is the single sanctioned door through Student's fail-closed policy for the cross-campus row move: it re-validates existence/cross-org/same-campus inside the database and moves ONE row (`5ad61050`+`90e0c2e0`); `apply-rls.mjs` now applies it as the third file (`bdbfd4c7`), and every aggregate read added by the item (campus-pulse, network-overview legs, learner probes) runs inside `withTenant` per-campus sessions — the only tenant-less reads remain the Campus list and the caller's organization lookup. **Item #10 (org PATCH + flags copy) done on-branch:** no new tenant table and no policy change — Organization/Campus carry no tenant policy in either repo and every write is SUPER_ADMIN-gated CRUD on those two tables plus one network-row audit write; the flags-copy rules live as pure functions in tenancy.rules.ts (`d5e6e5a` implementation, record `689c6ed5`). **Item #11 (outreach H2) done on-branch:** `NotificationTemplate` + `OutboundBatch` + `OutboundMessage` added to the standard tenant-isolation array (`8b2fac0`) — all three carry campusId, and OutboundMessage's batchId is a PLAIN string (no FK) so RLS is the only tenant boundary the delivery ledger has, the same convention as the plain-string governance tables; `Guardian` gains the DPA consent pair (default TRUE — opted in until an opt-out is recorded) and recipients are masked on every API projection (`89ca05e`); every outreach mutation audits after commit. **Item #13 (at-risk C7) done on-branch:** NO new tenant table and NO policy change — the item is a purely additive read surface: AtRiskService reads enrollment/grades/attendance rows inside `withTenant` (`09dc1d7`), the EarlyWarningController mounts under the module's JwtAuthGuard + RolesGuard with the legacy five-role audience verbatim (SUPER_ADMIN/PRINCIPAL/REGISTRAR/DEAN/CAMPUS_ADMIN, `1c192bd`), and every projection exposes only what those registrar/principal desk roles already hold (learner name, LRN, failing subject finals, month-window rate) — no schema push, no RLS script change.
2. **Authz hardening since Oct** — scan logs restricted to oversight roles (`6bb492e`), faculty SF2 scoped to assigned sections (`882237e`), parent-link rechecked before payment confirm (`281ae86`), duplicate/cross-student reissue prevention (`7767649`), superadmin expansion (#29) — the last one **needs a least-privilege re-audit** during Phase 4 (it is exactly the kind of change that can silently widen reach).
3. **Elections** — hash chain intact, `ElectionBallot` has no voter column, receipts SHA-256 only; integrity spec present. Do not modify while real elections exist.
4. **Payments honesty** — mock gateway fail-closed in prod; no claim of live processing anywhere in docs (`NEXT-STEPS.md` Step 8, `production-readiness.md`). G2 keeps the rule: plan schedules are descriptive, money still only settles through the ledger. G3 keeps the same rule: discount snapshots are descriptive money records; charges freeze NET and only the ledger settles. C9 keeps its own honesty rule: `gradeCaps` is a planning surface never trusted for capacity math — sections own capacity.
5. **Known hardening debt to preserve** — nullable-unique Postgres traps, transaction-poisoning rule (`P2002` out of `withTenant`), partial unique indexes re-applied after every `db push`.

## 4. UI/UX consistency plan (handoff §8–10)

- No placeholder pages: every new page (R1 excuse, R2 parent fees, C5 report prints, G2 plans, G3 discounts, A6/A7 admin consoles, B2 enroll funnel) ships with real data paths from the API, loading/error/empty states, and role-gated navigation consistent with `lib/session.tsx` flag filtering.
- No blurred-text backgrounds; follow `docs/agents/DESIGN-SYSTEM.md` (Lucerne) primitives; action groups must wrap (the `flex-wrap` lesson in `SESSION-STATE.md`); tables sit in positioned `TableWrap` to avoid the `sr-only` overflow bug.
- Consistent nav + mobile drawer behavior across all 11 roles (PR #67 baseline); sticky-foot layout rules per system conventions.
- Verification: extend `scripts/verify/browser-pass/shots.mjs` route list for every new route (49→N), run `overflow.mjs` + `modals.mjs` on new modals. **Owed now:** `/finance/plans`, `/parent/fees`, `/student/excuse`, `/registrar/reports/print`, `/finance/discounts`, `/registrar/enrollment` (season banner + stats/masterlist tabs + promote wizard + new-season modal), `/admin/network-overview` (§5.5 comparison table + campus-row switch), `/admin/learners` (directory filters + transfer modal), `/admin/organizations` (org cards + inline rename + create modal), `/registrar/outreach` (compose tab + reach preview + confirm modal, log list + detail drawer + flush, templates desk + edit/create modals), `/registrar/reports` (at-risk watchlist card — section picker, honest basis line, CSV twin + its error/empty states).

## 5. AI-integration architecture (handoff §11–12) — plan, no code yet

Principles: **backend-enforced scoped authorization; never prompt-only.**

- New `apps/api/src/modules/ai` module: every AI endpoint resolves the caller's role/tenant through the same `JwtAuthGuard` + `withTenant` path as all other modules, then calls a per-role retrieval layer:
  - student → own enrollment/grades/attendance/tasks/materials only;
  - parent → linked children only (recheck `GuardianStudent` link per request, same as `281ae86`);
  - faculty → assigned loads/sections only (same scoping as `882237e`);
  - finance/registrar/admin → module-scoped aggregates already authorized by their roles.
- The LLM never receives raw SQL or cross-campus data; retrieval is composed of existing authorized service calls; answers cite the returned records; every AI call writes an `AuditLog` row.
- Campus feature flag `ai.enabled` (additive to `packages/shared` feature-flag catalog) so rollout stays per-campus and fail-closed.

## 6. Consolidated workplan (ordered)

| Order | Item | Refs | Effort class |
|---|---|---|---|
| 1 | ~~Learning materials API + faculty UI + student visibility~~ **DONE** — see `ITEM-01-LEARNING-MATERIALS.md`; commits `c09eeb7` (API+RLS), `6176cc1` (schema), `105ce2e` (web) | D2 | Additive schema + endpoints + pages |
| 2 | ~~Student excuse page (API exists)~~ **DONE** — see `ITEM-02-STUDENT-EXCUSE-PAGE.md`; commits `ff9071a` (API: STUDENT role + server clamps — the "API exists" half-truth is corrected there), `a39b7ca` (page + nav) | R1 | Page only (+small API grant) |
| 3 | ~~SF9/SF10 print UI on existing endpoints + verify /registrar/reports coverage~~ **DONE** — see `ITEM-03-DEPED-REPORTS-PRINT.md`; commit `ebfdaf8` (whole-section batch print route + entry card + mount). Coverage verdict recorded: `/registrar/reports` already renders all six forms on-screen (shared sheets, API-rendered CSV); legacy dedicated `sf9-sf10` route superseded, deliberately not ported | C5 | Pages only |
| 4 | ~~Parent fees page + parent-scoped statement path~~ **DONE** — see `ITEM-04-PARENT-FEES.md`; commit `648fa8d` (web: `/parent/fees` + payments re-scope + nav; the endpoint half proved pre-existing — PARENT grant + GuardianStudent clamp verified during scoping) | G5, R2 | Page only (endpoint half pre-existing) |
| 5 | ~~Payment plans + installments (schema + API + UI)~~ **DONE** — see `ITEM-05-PAYMENT-PLANS.md`; commits `f020a67` (engine + spec + RLS), `98609b3` (schema), `d7016fd` (statement blocks), `b1b91852` + `e3d8b8b` (endpoints; the second corrects the bulk-plan parity gap with the correction named in its message), `2f718424` (types/status/FeeStatement), `3ffde65b` (composer picker), `376b0b9e` (plans page + PaymentPlanModal + detail upgrade + nav). NOTE (recorded in ITEM-06): the engine + spec files recorded here did not persist to the branch; `d15cd4ef`/`8cb47930` under item #6 restored them | G2 | Additive schema |
| 6 | ~~Discounts / scholarships (schema + API + UI)~~ **DONE** — see `ITEM-06-DISCOUNTS.md`; commits `d15cd4ef` (engine restore incl. the discount applier + branch-tip repair), `6e72f121` (`assertDiscountValue`), `8cb47930` (spec pins incl. the discount sections), `4eb3b5dc` (RLS), `20265889` (schema), `19f68eb7` (endpoints + create flow + requireDiscounts), `7ac3f29d` (statement blocks), `6df75a51` (web vocabulary + definitions desk), `e2a78ea8` (composer picker), `d506c1fc` (detail rendering + nav) | G3 | Additive schema |
| 7 | ~~Enrollment periods + events (schema + API + console integration)~~ **DONE** — see `ITEM-07-ENROLLMENT-PERIODS-EVENTS.md`; commits `30ca944c` (promote helpers + spec pins), `82d55306` (RLS), `98629771` (schema) + `5659e27e` (branch-tip repair — TaskOption.campusId transcription, named in the commit), `e806ae9b` (seasons service + Wave 6 DTOs + ageOf export), `ca19f0ef` (service spec pins), `86f93725` (8 endpoints + module wiring), `ff1d0641` (movement ledger writes), `bd8c7410` (write-roles gate), `390d4c48` (console: season banner + stats/masterlist tabs + promote wizard + new-season modal), `eb267818` (ITEM-07 record). Named follow-up before merge: the admissions provisioning stamp (Application.enrollmentPeriodId lookup at approval time) | C9, C10 | Additive schema |
| 8 | ~~Departments/officers/courses + faculty department page~~ **DONE** — see `ITEM-08-DEPARTMENTS-COURSES-OFFICERS.md`; commits `5d1584b` (shared officers catalog), `3bf3d0d` (API trio + module registration), `44e8dc6` (activeYearId convention fix), `88639ef` (RLS + `/faculty/department` web), `c68cae7` + `9da8211` (schema; the second corrects four transcription drifts in the first), `33304148` (record) | C2, C3 | Additive endpoints + pages |
| 9 | ~~Network overview (campus-pulse) + learners console~~ **DONE** — see `ITEM-09-NETWORK-OVERVIEW-LEARNERS.md`; commits `d988ad6` (mapWithConcurrency + CampusPulseService), `eb844a9` (pulse controller wiring), `8f434ad3` (pulse spec pins), `a312ff20` (network-overview trio + module + spec), `5ad61050` (learner directory + transfer API + SECURITY DEFINER SQL), `eb2f9686` (web: both pages), `90e0c2e0` + `bdbfd4c7` + `9aec3202` (branch-tip repairs — the `5ad61050`/`eb2f9686` pushes omitted users.controller.ts, apply-rls.mjs and portals.ts; landed verbatim after the record's fetch-back checks caught the omissions, disclosure in each commit), plus the same-day docs commits (record + this matrix, and the repair citations) | A6, A7 | Read endpoints + pages + one SQL function |
| 10 | ~~Org PATCH + flags copy + organizations UI~~ **DONE** — see `ITEM-10-ORGANIZATIONS-FLAGS-COPY.md`; commits `d5e6e5a` (API: PATCH org + flags copy + rules + the A1 409 hardening named), `50d1954b` (rules spec pins), `8d12003` (organizations page + form + nav), `c788593` (campus-detail copy picker), plus the record `689c6ed5`. Same-day branch-tip repairs found during verification and landed with disclosure: `6b10180` (users spec constructor), `106b3e52` (campus-pulse injectable-now), `0978d4f9` (finance api import); the EnrollmentConsole repairs are prepared but pending landing (disclosed in the record) | A2, A4, A10 | Small |
| 11 | ~~Notification templates (H2 half)~~ **DONE** — see `ITEM-11-OUTREACH-TEMPLATES.md`; commits `18aca00` (schema), `8b2fac0` (RLS), `043786d` (rules + 40 spec pins), `d652bfe` (provider adapters), `42f81bd` (DTOs + module), `89ca05e` (controller + service), `078d689` (web console), `6b2161c` (nav), `5790121` (record). **H3 (web push) + H4 (live SMS: Semaphore-vs-own-gateway; email: Brevo-vs-SMTP) remain the provider decision with the owner** — the console fallback ships today and any live provider activates by env key only, no code change (adapters' interfaces exported and stable) | H2 | Additive schema + endpoints + page |
| 12 | ~~Account settings page~~ **DONE** — see `ITEM-12-ACCOUNT-SETTINGS.md`; commits `d01a2bb` (version stamp + `/settings` page), `003b743` (shell UserMenu Settings entry), `7460421` (record). Named adaptations recorded: Security section is a pointer to /account (the password form lives where the session-destroying API contract ends the session), and the Appearance card is not ported until the dark-mode design work lands (Lucerne ships light-only) | H5 | Page only |
| 13 | ~~At-risk early warning~~ **DONE** — see `ITEM-13-AT-RISK-EARLY-WARNING.md`; commits `09dc1d7` (AtRiskService + frozen wire shape), `e7b433c` (branch-tip repair: full dto restored + rosterName made local, disclosed), `1c192bd` (EarlyWarningController routes + module wiring; legacy's `/academic/faculty-loads` half deliberately out of scope), `b1a5a92` (10 spec pins on the transaction-boundary mock), `8fb79c1` (web AtRiskCard + `/registrar/reports` mount), `e4b7363f` (record). Named follow-ups: portal-data.ts's buildAttendancePayload still folds EXCUSED into its denominator (align to summarizeAttendanceWindow); mount moved from the legacy registrar home panel to `/registrar/reports` beside the honors sheet — adaptation named in the record | C7 | Read endpoint + CSV + page |
| 14 | Bulk student import, transferee evaluation, credential/ID | C12–C14 | Larger follow-ups |
| 15 | Enroll public funnel | B2 | Public pages, campus-code gated |
| 16 | Android/OTA/device bundle decision with sfc-connect-android | M1, A8, A9, F2 | Cross-repo issue |

**Hard production rules carried through every step:** no destructive SQL, no schema push to production without documented authorization, preserve `featureFlags` in prod (`tasks.enabled/analytics/onlineQuizzes`, `elections.ADVANCED`, `attendance.idScan`), never touch the 4 real elections, no force-push, no merge/deploy without explicit approval.
