# AASS — Wave 10 deep-gap analysis against real Philippine school pain points

Task 10-e (read-only analysis). Written 2026-10-15 against the live stack:
web `localhost:3000`, api `localhost:4000/v1`, Postgres 5432 (43 RLS policies armed).
Method: every claim below cites a file path or a read-only curl observation made on
2026-10-15 (`GET`/login only; no seeds, no verify matrices, no mutations). Live
observations are marked **[live]**.

Companion reading: `docs/DEEP-ANALYSIS-2026-10-14.md` (system anatomy),
`docs/agents/SESSION-STATE.md` (verification debt), `docs/agents/SHARED-MEMORY.md`
(conventions + data model quick reference).

---

## 1. System truth table

### 1.1 Inventory (verified by enumeration, not by doc trust)

| Dimension | Value | How verified |
|---|---|---|
| Prisma models | 47 + 32 enums | grep `^(model|enum)` on `apps/api/prisma/schema.prisma` |
| API route handlers | 183 `@Get/@Post/@Patch/@Delete/@Put` decorators across **20 controllers** in 19 modules | grep over `apps/api/src/**/*.controller.ts` (docs' "161 routes" predates M4 admissions: `admissions.controller.ts` +7, `admissions.public.controller.ts` +10) |
| Web pages | 68 `page.tsx` across 12 route groups + landing/sign-in/dashboard/error/not-found/global-error | Glob `apps/web/src/app/**/page.tsx` |
| `withTenant()` call sites | 209 in `apps/api/src` (docs said 184 — grew with admissions) | grep |
| Rate-limited endpoints | 5 call sites: login (`auth.controller.ts:59`), 3 election hot paths (`elections.service.ts:1436,1572,1955`), admissions public surface (`admissions.public.controller.ts:262`) | grep `RateLimiter.check` |
| Feature-flag keys | 6 (`elections`, `elections.advanced`, `tasks`, `tasks.onlineQuizzes`, `tasks.analytics`, `attendance.idScan`) — `packages/shared/src/feature-flags.ts:41-47` | read |
| Tests | 152 unit tests (docs claim; suites under `apps/api/src/**/*.spec.ts`) | not re-run this session |

### 1.2 Portal × routes × what actually works **[live-verified where marked]**

Every portal route below exists on disk and the API behind it responded 200 in the
sandbox on 2026-10-15 unless noted. "Stub" = UI or endpoint renders/answers but the
underlying capability is a placeholder; "missing" = no code at all.

| Portal (group) | Pages | What works today (evidence) | Stubbed / missing |
|---|---|---|---|
| **Admin** `(admin)` | 10 (`/admin`, `campuses`, `campuses/[id]`, `users`, `staff`, `announcements`, `audit`, `attendance`, `elections`, `elections/[id]`) | Campus detail/patch incl. `faithFormationEnabled` + `featureFlags` (`tenancy.controller.ts:93,115`); user CRUD with SoD blocks (`users.controller.ts`); audit query (`audit.controller.ts:48`); announcement composer (role-audience targeting via `Announcement.audience String[]`); attendance oversight + staff attendance (`attendance.controller.ts:176,193`); elections console with hash-chain audit (`elections.controller.ts:573,622`) | No organization-level views (GET `/tenancy/organizations` exists, no network dashboard); no campus provisioning wizard (roadmap P1-3); staff page = `StaffAttendance` only, no employee records (M10) |
| **Registrar** `(registrar)` | 9 (`/registrar`, `students`, `students/[id]`, `enrollment`, `academic`, `admissions`, `admissions/[id]`, `reports`, `announcements`) | Student directory search by name/LRN (`enrollment.service.ts:68`); student 360-lite profile with grades+attendance; enrollment console with section assignment, batch enroll, status moves to DROPPED/TRANSFERRED_OUT/GRADUATED (`EnrollmentConsole.tsx:59-64` **[live PATCH path exists]**); academic setup (years/terms/sections/subjects/loads **[live `GET /v1/academic/overview` returns AY+active term Q2]**); admissions queue + decision/reopen + campus-code rotate (`admissions.controller.ts:47-82`); **SF1 + SF2 print & CSV** (`ReportsPanel.tsx`; **[live `GET /v1/enrollment/sf1.csv?sectionId=…` returned DepEd-column CSV; `GET /v1/attendance/sf2?sectionId=…&month=2026-10` returned JSON matrix]**) | SF5/SF6/SF9/SF10 absent (grep proves only comments + landing-page claim, `apps/web/src/app/page.tsx:15`); no transferee credit evaluation; no credential issuance; no bulk student import; no section capacity waitlist |
| **Faculty** `(faculty)` | 10 (`/faculty`, `classes`, `attendance`, `gradebook`, `tasks`, `tasks/[id]`, `tasks/[id]/grading`, `tasks/[id]/questions`, `students`, `announcements`) | Load list with Manila-correct "today" schedule (`academic/loads` **[live: returned loads + today slots]**); homeroom+subject attendance take/live (`attendance.controller.ts:86-137`); gradebook with DO 8 s.2015 sheet **[live `GET /v1/grading/sheet?loadId=…` returned `weights:{WW:30,PT:50,QA:20}`, `isBasicEd:true`, lock state]**; tasks board with publish/archive/duplicate/push-to-gradebook/questions/analytics (`tasks.controller.ts:556-858`); roster tables with LRN columns | No curriculum/subject-area context; no seating charts; no grade-sheet export to Excel format; push-to-gradebook gated on `Grade.lockedAt` (by design, `tasks.controller.ts:724`) |
| **Student** `(student)` | 9 (`/student`, `schedule`, `grades`, `attendance`, `tasks`, `tasks/[id]`, `fees`, `faith`, `announcements`) | Portal payloads **[live `GET /v1/portal/me` → student+enrollment+section]**; schedule/grades/attendance/fees/faith/announcements feed from `portal.controller.ts:89-142` | No task-submission *upload* from portal? (exists via tasks API `POST :id/submit`); no corridor-pass/exam-permit concepts; faith panel correctly 403s off-campus **[live: `GET /v1/portal/me/faith` as `pedro@` (hr-north, M11 off) → 403 "Faith Formation is not enabled for this campus"]** |
| **Parent** `(parent)` | 5 (`/parent`, `children`, `children/[id]`, `payments`, `announcements`) | Multi-child switcher **[live `GET /v1/portal/children` → both children with balance, attendanceRate 66.7, gwa 93.5]**; mock GCash/Maya payment + confirm (`portal.controller.ts:163,217`, fail-closed via `assertMockGatewayEnabled`) | No real gateway (documented debt); no child-level announcement filtering (audience is role-keyed only); no consent/permission slips |
| **Finance** `(finance)` | 5 (`/finance`, `assessments`, `payments`, `fees`, `reports`) | Fee items CRUD, assessments, payments with OR-number uniqueness + refund (`finance.controller.ts:271-541`); collections + aging **[live `GET /v1/finance/overview` → receivables 80,500; `GET /v1/reports/aging.csv` → bucketed CSV]**; receipt print (`ReceiptModal.tsx`) | No installment plans/promissory notes; no scholarship/discount engine; mock gateway only; no BIR-formatted books |
| **Faith** `(faith)` | 5 (`/faith`, `sacraments`, `retreats`, `service`, `reports`) | Sacraments CRUD (restricted), formation events + attendance sheets, service-hour review workflow, reports CSV (`faith.controller.ts:225-573`) | No ministry rosters; no parent-visibility toggle (M11 §10 of docs/03); no annual report builder (reports = CSV only) |
| **Vote** `(vote)` | 6 (`/vote`, `[id]`, `[id]/ballot`, `[id]/receipt`, `[id]/results`, `[id]/verify`) | Complete integrity chain (roll flip, hash chain, receipt verify) — verified in `SESSION-STATE.md` 57/57 | — |
| **Apply** `(apply)` public | 4 (`/apply`, `/new`, `/submitted`, `/status`) | Campus-code resolve → draft → requirements (incl. DO 54-compliant SF10/Form 137 *deferral*, `admissions.levels.ts:143`) → submit → status lookup **[live controller set confirmed]**; RA 10173 consent fields on `Application` (`schema.prisma:1646-1654`); applicant-document retention promise (`documentsDeleteAfterDays`, `admissions.service.ts:652`) | No entrance-exam scheduling; no payment of application fee; no OCR |
| **Scan** `(scan)` | 1 | Kiosk in/out with append-only scan ledger, dedupKey, refusal recording | **No offline queue** (documented `SESSION-STATE.md` "Open observations") |
| **Account** `(account)` | 1 | Own profile, photo, student LRN display (read-only for `name/sex/birthDate/lrn` — `profiles.controller.ts:64`) | Students cannot set LRN themselves (deliberate); no password change self-service? (`PATCH /users/:id/password` is admin-issued) |

**Cross-cutting truths (all verified):**
- Auth: 12 h JWT, no refresh, `localStorage['aass.token']` (`auth.module.ts:20`, `apps/web/src/lib/api.ts:13-24`). Login rate-limited 20/min/IP (`auth.controller.ts:59`).
- Feature flags fail closed; API + sidebar resolve the same key (`lib/session.tsx:43-46`; `packages/shared/src/feature-flags.ts:127-142`).
- RLS is real: 43 policies on `aass_app` (NOSUPERUSER); `withTenant` is the only sanctioned write path (209 call sites).
- No middleware.ts on web; API is the enforcement boundary (`DEEP-ANALYSIS-2026-10-14.md §3`).
- Active-term resolution is **inferred, not configured**: `pickActiveTerm()` (`academic.util.ts:168-180`) picks the term containing "now" — and two endpoints disagreed in the same live session: `GET /academic/overview` reported active term **Q2** while `GET /academic/loads` reported **S1** (both contain 2026-10-15; tie-break differences + per-load term pools). There is no `Term.isActive` column.

### 1.3 Schema-freeze design levers (what next-wave agents can build on)

Schema is frozen (Wave 10 rule). The 47 models + these existing primitives are the
palette: `Campus.featureFlags Json`, `Announcement(audience, pinned, campusId? network-wide)`,
`Task/TaskSubmission` (incl. `submissionMode PAPER`), `FeeItem.amount Float` (sign
unconstrained), `AssessmentItem.amount Float`, `FormationEvent(kind) + RetreatAttendance`,
`Section.program/adviserId/capacity`, `Grade(lockedAt, transmuted)`,
`AuditLog.meta Json`, `MediaAsset` (kind enum closed), `AttendanceScan.dedupKey`
(unique — replay-safe). Anything needing a new column/table/enum value is marked
**[FROZEN]** in §2 and needs an orchestrator decision (note: `db push` drops RLS —
re-run `npm run db:rls`, per worklog 10-prep invariants).

---

## 2. PH pain-point coverage matrix

Coverage: **full** = live end-to-end today; **partial** = real code covers some of
the workflow; **none** = no code. Effort: S ≤1 agent-day, M 2–3, L >3.
Every "spec" below is executable under the schema freeze unless marked **[FROZEN]**.

| # | Pain point | Coverage | Current state in code | Risk to schools | Effort |
|---|---|---|---|---|---|
| 1 | Enrollment-season queues (June rush) | **partial→full** | Public apply wizard + campus code + windows + registrar queue + batch enroll + status moves (`admissions.*`, `enrollment.controller.ts:153-166`, `EnrollmentConsole.tsx` batch). No online application-fee payment; no slot/waitlist capacity guard beyond `Section.capacity` display | Long lines persist for walk-in payments; over-capacity sections decided by eye | S (see spec A) |
| 2 | Typhoon / suspension-of-classes broadcast | **none** | Only a module summary mention (`packages/shared/src/modules.ts:87`); `Announcement` exists with role-audience + pinned but no urgency semantics, no delivery confirmation, no SMS | Schools improvise in FB group chats; parents miss suspensions (a recurring, life-safety gap) | S (spec B) |
| 3 | DepEd SF1/SF2 | **full** | Print + CSV, DepEd headers, adviser signatures block (`ReportsPanel.tsx`, `enrollment.controller.ts:77-150`, `attendance.controller.ts:107`) | — | — |
| 4 | DepEd SF5/SF6 promotion reports | **none** | No code (grep). Data exists: `Grade(transmuted)` + `PASSING_MARK` (`grading.transmutation.ts:55-57`) + `EnrollmentStatus` | Q4 promotion day is hand-tallied — exactly what the product promises to kill | M (spec C) |
| 5 | SF9 report card | **none** | No code; `Grade` carries per-component + FINAL rows per quarter (`schema.prisma:667-695`) | Card day = handwriting | M (spec C) |
| 6 | SF10 permanent record / Form 137 | **none** | No code; admissions correctly *refuses* to collect SF10 (DO 54 rationale, `admissions.levels.ts:143`, `ApplicationReview.tsx:336`) but nothing issues SF10 on transfer-out | Transfer students wait days/weeks for hand-made SF10 | L (spec C; needs snapshot discipline per docs/05 §8.2) |
| 7 | DO 8 s.2015 transmutation + weights | **full** | Pure, tested, single-source `grading.transmutation.ts` (band table verified against seed bugfix note in SHARED-MEMORY); live sheet returns 30/50/20 **[live]** | — | — |
| 8 | Honor roll (DO 36 s.2016 awards) | **none** | No honors code (grep `honor` in apps/api = 0 hits) | Recognition day lists hand-computed → disputes | S–M (spec D) |
| 9 | LRN management | **partial** | Captured at admission, unique, 409 on clash (`admissions.service.ts:513-574`), surfaced in 60+ UI cells; self-service blocked for students (`profiles.controller.ts:64`) | No bulk import or LIS-format export; new Grade 1/7 learners have no LRN issuance workflow | M (spec E) |
| 10 | SHS strand/track scheduling (TVL/ABM/HUMSS/STEM/GAS) | **partial** | `Section.program` label + `Subject(gradeLevel)` + SF1 "Track/strand" meta (`ReportsPanel.tsx:281`); no per-strand curriculum sets, no specialization contact-time validation, no strand capacity allocation | SHS compliance (DO 21 s.2019 hours) unchecked; strand oversubscription invisible | M (spec F) |
| 11 | Section advisory & homeroom | **full** | `Section.adviserId` (`schema.prisma:464`), homeroom sessions via `loadId IS NULL` partial uniques (`002-indexes.sql`), SF2 homeroom-first day rule (`ReportsPanel.tsx:259` sub note) | — | — |
| 12 | Teacher overload / advisory load visibility | **partial** | `GET /academic/loads` returns all loads + schedule **[live]**; admin staff page shows staff attendance. No weekly-hours computation, no overload flag vs DepEd 6 h/day teaching norm | Overloads discovered on the first day of classes | S (spec G) |
| 13 | Tuition installments + promissory notes + PTA fees | **partial (fees only)** | `FeeItem(category TUITION/MISC/LAB/OTHER)` → `Assessment → Payment(orNumber UNIQUE, PENDING→CONFIRMED)`; aging buckets live **[live]**. No installment schedule, no promissory-note artifact, PTA fee = just a MISC/OTHER FeeItem | installment promises live in notebooks; "balance cleared" disputes | M (spec H; proper model **[FROZEN]**) |
| 14 | Textbook/property accountability | **none** | No model, no code | Property inventory stays on spreadsheets | **[FROZEN]** (needs table) — do not fake with Tasks |
| 15 | Guidance/counseling case notes (privacy) | **none** | M15/P4 by design (`packages/shared/src/modules.ts:105`); zero code | Sensitive case notes stay on paper — correct to defer, but flag the referral path from at-risk watchlist (spec I) | **[FROZEN]** for real storage |
| 16 | Health/dental records + deworming/vaccination consent | **none** | No code (M15 Clinic) | Clinic logbooks; med emergencies rely on memory | **[FROZEN]**; interim: allergies/conditions as registrar profile notes is NOT safe — recommend explicit orchestrator decision, not a hack |
| 17 | DRRM drill records | **none** | No code; `FormationEventKind` enum is closed (RETREAT/RECOLLECTION/MASS/SERVICE/FORMATION_TALK, `schema.prisma:128-134`) so reuse is not possible without an enum extension | Unified DRRM report (DO 53 s.2022 series) hand-made | **[FROZEN]** — additive enum + table; or interim: Announcement log of drill notices (weak, not recommended as records) |
| 18 | Learner privacy RA 10173 (consent + data-request workflow) | **partial** | Application consent captured with version/timestamp/name incl. minor-parent rule (`schema.prisma:1646-1654`); applicant docs auto-purge with stated retention (`apply/new/page.tsx:448`, `admissions.service.ts:652`); AuditLog on every mutation; field-level scoping in profiles (`profiles.service.ts:199` refuses name/sex/birthDate/lrn from self-service) | No DSAR register; no consent registry for *enrolled* learners; audit retention undefined (§3) | M (spec J) |
| 19 | Bullying / child protection reporting (DepEd CPC, DO 40 s.2012) | **none** | No code | Sensitive reports in personal chats — but storing them in a general-purpose table is worse; needs its own gated surface | **[FROZEN]**; spec sketch provided (K) for the decision memo |
| 20 | Failing-student early warning & intervention | **partial (data ready, zero product)** | All inputs exist and are live: `Grade.transmuted` FINAL rows, `AttendanceRecord`, `parent/children` payload already computes `attendanceRate` + `gwa` **[live]**. No watchlist endpoint/UI (grep `at-risk` = docs only) | Failures discovered at card day; the single highest-value analytic still missing | S (spec I) |
| 21 | Transfer-in/out credentials (Form 137 request tracking) | **partial** | Transfer-in: document deferral flow exists. Transfer-out: status move to TRANSFERRED_OUT exists (`EnrollmentConsole.tsx:63`) but no SF10 issuance, no request register, no follow-up tracking | Credential requests tracked in notebooks | S (spec L) |
| 22 | M11 ministries (altar servers, lectors, choir) | **partial** | `FormationEvent` + `RetreatAttendance` can carry a practice as an event with a roster; no ministry entity, no recurring roster view | Ministry scheduling stays in group chats | S (spec M) |
| 23 | Parent-teacher conference scheduling | **none** | No code | Card-day queues; PTC = paper sign-up sheets at the gate | **[FROZEN]** for a proper `PtcSlot` model; interim pattern in spec N |
| 24 | Scholarship/voucher (ESC/TSS) billing | **none** | No discount/scholarship model. **Schema-free convention available:** `FeeItem.amount`/`AssessmentItem.amount` are unconstrained floats — a negative-amount FeeItem named "ESC Voucher (G11)" composes into assessments today, and the aging CSV will net it | Private schools lose track of ESC/TSS billing cycles vs DepEd reimbursements | S for the convention (spec O; proper `ScholarshipAward` **[FROZEN]**) |
| 25 | Alternate delivery modes / offline tolerance | **partial (by design)** | Tasks `submissionMode: PAPER` **[live in `GET /v1/tasks` payload]**; paper attendance fallback kept in core (SESSION-STATE); scan kiosk has **no** offline queue | Weak-internet campuses can still operate — but the scan console silently fails | S (spec P) |
| 26 | Multilingual UI (Filipino/English) | **none** | All strings inline English; `Intl` locales are `en-PH` (`lib/format.ts`); no dictionary layer | Parents'-portal adoption suffers; DepEd forms must stay English anyway | L (start extraction, spec Q) |
| 27 | Barangay/LGU coordination (certificates, letters) | **none** | No letter/certificate generator | Registrars hand-type barangay letters | S (print-HTML template reuse from `ReportsPanel` pattern) |
| 28 | Attendance threshold alerts to parents | **none** | No channel exists at all (no email/SMS code — grep `nodemailer|twilio|smtp|semaphore` = 0). Parent portal shows attendance only on open/poll | Truancy caught days later; the M6 promise ("same-day alert", docs/03 M6 #5) unmet | S for in-app (spec R); real push needs channel infra decision |

### 2.1 Implementation specs (schema-freeze-compliant)

**A. Enrollment capacity guard (S, API+web).** In `EnrollmentService.batch()` and the
enrollment PATCH path, count `ENROLLED` rows for the target section and refuse with
409 `"Section <name> is at capacity (<n>)."` when `count >= Section.capacity` —
reuse the existing read-then-write pattern (nullable-unique rule; no upsert).
Surface the count in `GET /academic/sections` rows (already returns `enrolled` on
`EnrollmentConsole.tsx:188` consumer side). Waitlists stay out of scope until a
model exists **[FROZEN]** — the 409 message tells the registrar what to do next.

**B. Suspension/typhoon broadcast (S, mostly web).**
1. Shared: add `'comms.emergency'` to `FeatureKey` + `FEATURE_LABELS`/`DESCRIPTIONS`
   (`packages/shared/src/feature-flags.ts`) — additive, fails closed.
2. API: in `AnnouncementsController.create()`, when `dto.emergency === true` require
   role ≥ CAMPUS_ADMIN, force `pinned: true`, and stamp the title with the shared
   constant `EMERGENCY_PREFIX = '[SUSPENSION]'` (title is the only free-text channel
   without a schema change; store `emergency: true` in nothing — derive from prefix
   via a shared helper `isEmergencyAnnouncement(title)`). Rate-limit the route with
   the existing `RateLimiter` (5/min/author).
3. Web: admin/registrar announcement composer gets an "Emergency" toggle that previews
   the prefixed title; `portal/shell.tsx` already polls — extend the existing
   announcements fetch to render any pinned announcement published in the last 24 h
   (campus or network scope) as a full-width amber banner above the page header.
4. Delivery honesty: no SMS/email exists, so the UI must say "Posted to all portals"
   — do not claim SMS delivery. Real channels are an enterprise decision (§3.2).
Acceptance: a CAMPUS_ADMIN can post `[SUSPENSION] Classes are suspended today…` and
every portal (student/parent/faculty) shows the banner within one poll (≤3 s, `usePoll`
already pauses when hidden); a TEACHER cannot (403).

**C. SF5/SF6/SF9/SF10 (M each for SF5/SF6/SF9; L for SF10, shared machinery).**
- New controller `apps/api/src/modules/reports/` (or extend `enrollment`/`grading`)
  with `GET /grading/sf9?enrollmentId=` and `GET /grading/sf5?sectionId=&termId=`,
  `@Roles(REGISTRAR|PRINCIPAL|DEAN|CAMPUS_ADMIN)`.
- SF9 payload = `Grade` rows for the enrollment's 4 terms grouped by subject with
  `transmuted` FINAL (never recompute — the column is already DO 8-correct), plus
  `Person` demographics from the SF1 row builder (`enrollment.service.ts:554-564`).
- SF5 = per-section matrix of FINAL per subject per learner + promotion decision:
  `passed = every FINAL ≥ PASSING_MARK (75)`; SF6 = the same rolled up by grade level
  (`GROUP BY section.gradeLevel`).
- Web: new tabs in `ReportsPanel.tsx` reusing the existing print-CSS block
  (`ReportsPanel.tsx:181-194`) and `downloadCsv` (`lib/api.ts:129`).
- SF10: render across ALL enrollments of the student (`Enrollment.studentId` list),
  with a **generation snapshot rule**: because there is no snapshot table
  **[FROZEN]**, v1 must (a) render only from `Grade.lockedAt != null` rows, and
  (b) write an `AuditLog` row `entity='SF10', entityId=studentId, meta={ay, terms, sha256-of-payload}`
  so issuance is evidenced. Flag for the orchestrator: the docs/05 §8.2
  checksum+generation-log contract needs a `SfDocument` table eventually.
Acceptance (SF9): registrar prints Maria Santos' report card with Q1 FINALs matching
`transmute()` output; (SF5): a section sheet where every failing subject cell is
flagged and the promoted/retained column sums to the enrollment count.

**D. Honor roll (S–M, API+web).** `GET /academic/honors?termId=` — for each Basic-Ed
enrollment of the active AY, average the term's FINAL transmuted grades (plain mean,
per DO 36 s.2016 as adopted in docs/03 M7 #11) and classify: ≥98 Highest Honors,
≥95 High Honors, ≥90 With Honors. Exclude any subject FINAL < 75 (award disqualification).
Render in the registrar student profile and as a printable list (ReportsPanel pattern).
No write path, no schema change. Acceptance: a seeded 93.5-GWA learner **[live parent
payload shows gwa 93.5]** appears as "With Honors"; a learner with one 74 is excluded
with the reason shown.

**E. LRN bulk import + learner masterlist CSV (M, API+web).**
`POST /v1/enrollment/import` (REGISTRAR+) taking `{rows: [...], academicYearId,
sectionId}`: validate header set (No., Last, First, Middle, Sex, Birth date, LRN,
Address, Guardian…, mirroring `sf1.csv` columns **[live]**), then per row: LRN uniqueness
check (`Student.lrn @unique`; pre-check with `findUnique`, never upsert — repo rule),
duplicate-name+birthdate fuzzy check within campus (read-then-write), create
`Person+Student+Enrollment` in one `withTenant` tx per row; return
`{created, errors: [{row, message}]}` — the roadmap P1-7 error-report contract.
Web: drop-in uploader on `/registrar/enrollment`. Also add `GET /enrollment/masterlist.csv`
(all sections, LIS-ish column order) reusing `sf1.csv` machinery.
Acceptance: a 10-row CSV with 2 bad rows creates 8 learners and returns 2 precise
errors; re-running the same file returns 10 duplicate errors, zero new rows.

**F. SHS strand set check (M, API).** Conventions on existing columns: subjects carry
`code` prefixes (seed uses `SCI-G7`, `ORALCOM-11`, `IT-101` — **[live loads payload]**).
Add `GET /academic/strand-audit?gradeLevel=G11` returning per-section: enrolled count,
capacity, subject list vs a *declarative* strand map delivered as a seed-free JSON in
`Campus.featureFlags['academics.strandMap']` (additive flag key; `campusFeatures()`
ignores unknown keys today — extend the narrowing in `packages/shared/src/feature-flags.ts`).
The audit compares required-vs-offered subject codes and flags missing specializations;
no scheduling engine. Acceptance: a G11-STEM section missing a specialization subject
is listed with the missing code; a complete section passes.

**G. Teacher load & overload flag (S, API+web).** In `GET /academic/loads` (controller
at `academic.controller.ts:134`), compute `weeklyMinutes` from `scheduleEntries()`
(`academic.util.ts:59-72`) per faculty; expose `faculty[]` summary with
`overload: weeklyMinutes > 1800` (DepEd 6 h/day × 5) and `advisoryOf: Section[]`
where `adviserId = facultyId`. Render a small table on `/admin/staff` and on the
faculty overview. Acceptance: Liwayway Cruz **[live: adviser of Amethyst + 4+ loads]**
shows her real minutes and an overload flag when the fixture exceeds 30 h/week.

**H. Installment & promissory-note convention (S–M, API+web; proper model [FROZEN]).**
- Convention: encode the plan in FeeItem names — `Tuition · Installment 1 of 10 · due 2026-08-05`
  created by a new finance endpoint `POST /finance/fee-items/split` that clones a TUITION
  FeeItem into N dated ones (`dueDate` parsed out of the name by convention
  `due YYYY-MM-DD`), each `amount = total/N`.
- The aging report (`finance.controller.ts:621-628`) already buckets by assessment age;
  add a due-date column parsed from the name where present.
- Promissory note = an `Announcement`-free, print-only artifact: `GET /finance/promissory?studentId=`
  renders a print-HTML note (amount, dates, signature blocks) from the assessment
  balance — no persistence **[FROZEN note: needs a model to track notes as records]**.
Acceptance: splitting ₱18,500 into 4 produces 4 FeeItems whose sum equals the original;
the student fees page shows the dated lines; the printed note carries the balance.

**I. At-risk watchlist (S, API+web).** `GET /academic/at-risk?sectionId=` (PRINCIPAL/
REGISTRAR): for the latest locked term, return rows where any `Grade.FINAL.transmuted < 75`
or `attendanceRate < 0.85` (reuse the exact rate computation already shipped in the
parent payload builder `portal-data.ts`). Response includes per-subject failures and
absence counts. UI: a new card on `/registrar` overview with "Refer to guidance" as a
dead-end until M15 exists (render as note text, not a fake button). Acceptance: every
learner with a seeded failing grade appears with the failing subject code; counts
reconcile with the gradebook.

**J. DSAR & consent register (M, API+web).** v1 on existing tables: a
`GET /admin/dsar` is not possible without a case table **[FROZEN]** — instead ship the
**consent register**: `GET /admin/consents` = projection of `Application.consent*`
fields (schema.prisma:1646-1654) joined to students, with CSV export; and document the
DSAR intake as a printable form (§2 #27 pattern) until a model exists. Acceptance:
registrar can produce the consent register CSV for an audit inspection in one click.

**K. Child-protection reporting — decision memo only (no code this wave).**
If the orchestrator unfreezes schema: dedicated `SafeguardingReport` model, FFC/
Principal-only RLS role pair, no student-visible surface, audit on read. Until then,
**do not** store bullying reports in Announcements/Tasks/ServiceHourLog — note it in
the campus feature editor as "not available".

**L. Transfer-out credential checklist (S, web mostly).** On the enrollment status
move to TRANSFERRED_OUT (`EnrollmentConsole.tsx:63`), extend the confirm modal with a
checklist: ☐ SF10 printed (deep-link to spec C print) ☐ Form 137 request logged ☐
accounts cleared (finance balance shown — payload exists in `portal-data.ts`). Record
the checklist result in `AuditLog.meta` via the existing PATCH audit. Acceptance:
transferring a learner requires the modal and produces one auditable log row.

**M. Ministry rosters on FormationEvent (S, web).** Filter `/faith/retreats` list by
kind using the closed enum (MASS/FORMATION_TALK serve as practice venues) and add a
"Ministries" tab that lists events whose title starts with a shared
`MINISTRY_PREFIX = 'Ministry:'` convention + their `RetreatAttendance` rosters.
Honest label in UI: "lightweight roster — proper ministry tracking arrives later."
Acceptance: FFC creates "Ministry: Altar servers — Sunday 9am", marks 6 attendees,
and the tab shows the roster with LRNs.

**N. PTC interim (S, web).** Use announcements: composer preset "PTC day" that stamps
`title = 'PTC: <section> — <date>'`, audience `['FACULTY','PARENT']`, and renders a
dedicated "Parent-teacher conference" block on `/parent` reading exactly those
announcements. Slot booking stays impossible **[FROZEN]**. Acceptance: a parent sees
the PTC notice for their child's section; faculty see the same notice in their feed.

**O. ESC/TSS voucher convention (S, API+web).** Finance fee-item form: allow a
negative amount only when the name starts with `Voucher:` (server-side check in
`finance.controller.ts:286-309`), and the assessments page shows negative lines in
the same table (they already compose into `Assessment.total` arithmetic). Add a
`GET /finance/reports/vouchers.csv` listing all negative FeeItems per AY for the
DepEd billing claim. Acceptance: creating a `Voucher: ESC G11` line of −₱9,000 on an
assessment reduces the balance visibly and appears on the voucher CSV.

**P. Scan-console offline outbox (S, web).** The scan POST is replay-safe by
construction: `AttendanceScan.dedupKey` is unique and deterministic
(`attendance-scans.service.ts`; `${sessionId??'gate'}:${personId}:${kind}`). In
`ScanStation.tsx`, queue failures in `localStorage['scan.outbox']` (id + payload +
timestamp), retry on `online` event and on next scan, and show "3 scans queued — will
sync" in the operator header. Never queue older than 12 h (JWT lifetime). Acceptance:
with the API stopped, 3 scans queue; after restart they land as ACCEPTED with no
duplicates (dedupKey absorbs the replay).

**Q. i18n first slice (L overall; S this wave).** Do not introduce a framework; take
one step: create `apps/web/src/lib/i18n.ts` with `const STR = { en: {...}, fil: {...} }`
covering ONLY the parent portal's chrome (nav labels in `lib/portals.ts` parent section
+ 10 empty states listed in §5) and a `lang` toggle stored in `localStorage['aass.lang']`.
DepEd form output stays English (docs/03 cross-cutting rule). Acceptance: a parent can
flip to Filipino and see the parent nav + empty states translated; nothing else changes.

**R. In-app absence alert to parents (S, API+web).** With no SMS channel, the honest
v1: when a homeroom session closes with ≥1 ABSENT, reuse the task-publish pattern —
write nothing new; instead the parent child page computes "absent today" from
`GET /portal/children/:id` (already returns attendance) and shows a red banner
"Juan was marked absent today — contact the adviser". This is polling, not push —
label it as such. Acceptance: after marking Juan absent, the parent's next visit
shows the banner the same day.

---

## 3. Enterprise-quality gaps (the unknown-problems sweep)

### 3.1 Auth & sessions
- **12 h JWT, no refresh, localStorage** (`auth.module.ts:20`; `lib/api.ts:13-24`).
  XSS steal-the-token is the standing risk; docs/05 §1's Keycloak+MFA plan is P1-roadmap,
  not next-wave. **Compatible next-wave move (no breaking change):** add
  `POST /v1/auth/refresh` — accepts the current valid token, re-issues with a fresh
  12 h window *only* if it was issued within the last 11 h (sliding), returning the
  same shape `{accessToken, user}`. `lib/api.ts` retries once on 401 via a module-level
  in-flight guard. localStorage stays for this wave (cookie migration breaks
  same-origin kiosk assumptions and needs an orchestrator decision).
- **No password self-service**: `PATCH /users/:id/password` is admin-issued
  (`users.controller.ts:378`); there is no email service in the stack (grep: no mailer).
  Forgotten password = ask the admin. Document it; fix belongs to the email-infra decision.
- **Login limiter is per-process and IP-keyed** (`auth.controller.ts:44-55` states the
  tradeoff honestly) — behind same-origin proxy all campus staff share one IP; 20/min
  is the ceiling for an entire campus lab. Acceptable; add retry-after UI on 429.

### 3.2 Rate limiting & abuse surface
- Only 5 rate-limited call sites (§1.1). Unprotected hot paths worth adding:
  `POST /v1/media` (upload, 5 MB cap), `POST /v1/announcements`, `POST /v1/finance/payments`
  (idempotency is handled by balance checks, but volume is not), student
  `POST /tasks/:id/submit`. Same `RateLimiter` class, same "brake not lockout" doctrine.
- **Vercel caveat**: per-instance limiter = multiplier under scale (already documented
  in `elections.rate-limit.ts:11-16`). Ingress-level limiting is the real answer.

### 3.3 Backups / DR
- **Nothing exists**: no dump script, no PITR doc, no restore drill. `scripts/db/`
  holds only RLS + indexes. This is the single largest operational gap for a school
  whose SF10s live here. Next wave: `scripts/db/backup.mjs` (pg_dump via the same
  embedded-postgres bin used in recovery, worklog 10-prep) + `docs/DR-RUNBOOK.md`
  (restore steps + weekly restore drill + where PITR lives per host: Neon PITR /
  RDS snapshots). Effort S. Blocked by nothing.

### 3.4 Observability
- `main.ts` has no logging middleware, no helmet, no compression (read: 20 lines, none
  present). Errors surface to users via `ErrorNote`; to operators via… nothing. There
  is no APM, no log drain, no request IDs. Minimum viable next wave: a global
  interceptor logging `method path status ms userId campusId` (one file), and a
  request-id header echoed in error responses so a teacher's screenshot is traceable.
  AuditLog stays the business-event record (it is not an ops log).
- `/v1/health` exists **[live]** and is the only probe. Add `/v1/health/deep` (checks a
  `withTenant` round-trip + RLS armed) so a "policies dropped after db push" incident
  is detected by the monitor, not by a data leak.

### 3.5 i18n & localization
- Zero translation layer (§2 #26). `Intl` calls hard-code `en-PH` (`lib/format.ts:4-43`)
  — money "₱1,234.00" and dates "Oct 15, 2026" are consistent everywhere (66
  `formatPeso` call sites).
- Timezone-correct but English-only; DepEd forms must remain English (docs/03
  cross-cutting). Filipino strings for parent surfaces = spec Q.

### 3.6 Timezone correctness
- Deliberate and well-documented: date-only values pinned to UTC midnight
  (`academic.util.ts:18-25`), Manila instants offset-correct (`:151-163`). **But
  `today()` at `:27-31` uses the server's local date.** On any UTC server (Vercel, this
  sandbox) between 16:00–24:00 UTC (Manila 00:00–08:00), `today()` returns *yesterday's*
  Manila date. Concrete impact: a gate scan or homeroom session opened at 07:30 Manila
  stamps the previous calendar day and SF2 shows attendance on the wrong column.
  **P0 fix:** `manilaToday() = new Date(Date.now() + 8*3600_000)` truncated to UTC date,
  applied in `today()` callers (attendance sessions, scan judge, finance "day" bucket —
  the finance overview's `day.date` **[live]** uses the same clock).
- Term inference disagreement (§1.2, `pickActiveTerm`): Q2 vs S1 on the same day.
  Add `Term.isActive Boolean @default(false)` **[FROZEN]** as the real fix; interim:
  prefer the level-type-matching term (QUARTER for JHS/SHS, SEMESTER for COLLEGE) in
  `pickActiveTerm` consumers.

### 3.7 Data retention
- `AuditLog`: unbounded (schema has no pruning; docs/05:294 promises 90 d hot + archive).
  No job exists. Decision owed (orchestrator): retention policy + a nightly prune or
  archive-to-CSV script.
- `AttendanceScan`: unbounded by design (SESSION-STATE "Open observations"; refusals are
  evidence). Same decision owed: e.g. keep ACCEPTED forever (anti-dispute), prune
  `UNKNOWN/DUPLICATE` after 1 term.
- `Applicant documents`: the only implemented retention — purge after window's
  `documentsDeleteAfterDays` (`admissions.service.ts:652`; UI states it, `apply/new/page.tsx:448`).
  Good model for the rest.
- SF10 permanence: not yet built (§2 #6) — when it is, it must satisfy docs/05:425
  (permanent, exportable on exit).

### 3.8 CSV import/export
- Exports: SF1 **[live]**, aging **[live]**, task board (`tasks.controller.ts:640`),
  faith reports, collections. Good coverage for a v1.
- Imports: **none**. Real campuses arrive with Excel masterlists; this is the #1
  onboarding blocker (roadmap P1-7 expects it). Spec E is the 1-day slice.

### 3.9 Print/PDF surfaces
- Browser-print CSS only (`ReportsPanel.tsx:181-194`, `ReceiptModal.tsx`,
  finance/faith report pages). No server-side PDF. Schools need: SF9/SF10 (spec C),
  assessment/registration forms, promissory notes (spec H), PTC notices. The
  print-CSS pattern is proven — the work is layout fidelity to DepEd specimens
  (docs/06 P0-3 spike exists for this).
- Landscape `@page` is already set for SF sheets; add a generic `PrintFrame` wrapper
  component so new forms don't copy-paste the CSS block (DRY, S).

### 3.10 Accessibility (WCAG 2.1 AA quick wins)
- `lang="en"` present (`layout.tsx:13`). Unknowns: focus trap in `Modal` (ui.tsx:436
  area), table headers vs `TH` component usage, contrast is token-driven (ink on white —
  likely passing). Quick wins for next wave: (1) audit icon-only buttons for
  `aria-label` (grep-able sweep), (2) `:focus-visible` ring token exists in the design
  system — verify on every primitive, (3) modal `role="dialog"` + `aria-modal` +
  Escape-to-close + focus restore, (4) form errors linked via `aria-describedby`.
  One agent-day for the sweep; no API.

### 3.11 Performance on 2G/3G
- Zero runtime web deps (web `package.json` — react/next only) and 78 hand-drawn SVG
  icons in one file: good. Risks: (a) the API sets **no compression** (`main.ts`) —
  JSON payloads go uncompressed on local/direct deployments (Vercel edge gzips for
  free; a long-running host won't); enable `compression` middleware, S. (b)
  `usePoll(path, 3000)` on open dashboards multiplies requests per open tab across a
  school lab — acceptable now, but raise to 10 s for non-live surfaces (attendance
  live view keeps 3 s). (c) Portal payloads are single-shot fat JSON (parent children
  **[live]** carries grades+finance+attendance per child) — fine at pilot scale; note
  for later field-projection.

### 3.12 Concurrent-edit conflicts
- Grades are protected: `Grade` unique constraint + `lockedAt` refusal (`SESSION-STATE`
  invariants; tasks push refuses on lock). Sections/subjects/fee-items PATCH are
  last-write-wins with no version column — two registrars can silently overwrite each
  other. Acceptable for pilot; document the rule ("last save wins outside gradebook"),
  and keep grade locks as the only formal concurrency control until a `updatedAt`-
  based ETag check is worth the churn.

### 3.13 Offline tolerance
- Scan console: none → spec P (dedupKey makes replay safe — this is the cheapest big
  win available).
- Attendance/tasks: paper fallback is deliberate and in-core (feature-flags.ts:16-18
  states the policy). Preserve it.

---

## 4. Prioritized next-wave backlog

Each item ≤ 1 agent-day. "API" touches `apps/api`; "web" is pure frontend;
"[FROZEN]" needs an orchestrator decision before work starts. File-ownership note:
10-b owns student/parent/faculty routes, 10-c owns registrar/admin/finance, 10-d owns
faith/vote/scan/account — the assignments below respect that split.

| # | Pri | Item | Kind | Acceptance criteria |
|---|---|---|---|---|
| 1 | **P0** | `manilaToday()` fix in `academic.util.ts` (+ finance day bucket) | API | Unit test: at 2026-10-14T20:00Z the function returns 2026-10-15; attendance session creation + finance overview use it; no other behavior change |
| 2 | **P0** | SF9 report card (print + CSV) per enrollment | API+web (10-c) | Registrar prints SF9 for any learner with locked Q1 FINALs; rows render `transmute()`-correct grades; header carries DepEd block + adviser signature line |
| 3 | **P0** | At-risk watchlist card | API+web (10-c) | `GET /academic/at-risk` lists every learner with a FINAL < 75 or attendance < 85 % in the latest locked term; card on /registrar; zero writes |
| 4 | **P0** | Suspension/typhoon emergency broadcast (spec B) | API+web (10-b: banner; 10-c: composer) | CAMPUS_ADMIN posts prefixed pinned announcement; all portals render amber banner within one poll; FACULTY 403 on the emergency flag; UI says "Posted to portals", never claims SMS |
| 5 | **P0** | Scan-console offline outbox (spec P) | web (10-d) | With API down, scans queue in localStorage; on recovery they land ACCEPTED exactly once (dedupKey); operator sees queue count |
| 6 | P1 | Honor roll computation + print list (spec D) | API+web (10-c) | DO 36 s.2016 thresholds; learner with any FINAL < 75 excluded with reason; printable list matches manual example |
| 7 | P1 | SF5/SF6 promotion reports (spec C subset) | API+web (10-c) | Section SF5 renders per-subject FINALs + promotion column summing to enrollment count; SF6 rolls up by grade level |
| 8 | P1 | Student masterlist CSV import (spec E) | API+web (10-c) | 10-row mixed CSV → 8 created + 2 row-precise errors; re-run creates zero duplicates |
| 9 | P1 | JWT sliding refresh | API+web (10-b) | `POST /auth/refresh` re-issues within 11 h window; `lib/api.ts` single-flight retry on 401; sessions no longer die mid-semester-day |
| 10 | P1 | API compression + request-log interceptor + `/v1/health/deep` | API (10-c/10-b pairing) | JSON gzip on; every response carries `x-request-id`; deep health fails when RLS policies count ≠ 43 |
| 11 | P1 | Teacher load/overload table (spec G) | API+web (10-c) | Weekly minutes per faculty from schedule JSON; overload flag at >30 h; advisory sections listed |
| 12 | P1 | Transfer-out credential checklist (spec L) | web (10-c) | TRANSFERRED_OUT move shows checklist modal; one AuditLog row with results |
| 13 | P1 | In-app absent-today parent banner (spec R) | web (10-b) | Parent sees red "absent today" banner for the affected child on visit day |
| 14 | P1 | Backup script + DR runbook (§3.3) | scripts | `npm run db:backup` produces a restorable dump; runbook doc includes a timed restore drill |
| 15 | P2 | Modal a11y sweep (§3.10) | web (10-a owns ui.tsx) | role="dialog", aria-modal, Escape, focus restore; icon-only buttons labelled; manual screen-reader pass notes |
| 16 | P2 | Parent-portal Filipino chrome (spec Q) | web (10-b) | Toggle switches nav + 10 empty states; persists; everything else unchanged |
| 17 | P2 | Voucher negative-fee convention + CSV (spec O) | API+web (10-c) | `Voucher:`-prefixed negative FeeItems compose into balances; voucher CSV for DepEd billing |
| 18 | P2 | Enrollment capacity 409 (spec A) | API+web (10-c) | Over-capacity enroll rejected with clear 409; sections table shows seated/capacity |
| 19 | P2 | SF10 v1 from locked grades + audit-log issuance (spec C tail) | API+web (10-c) | Multi-year print for one learner; issuance writes an AuditLog with payload hash; blocked-flag noted for snapshot table |
| 20 | **Blocked [FROZEN]** | Installment model, promissory-note records, PTC slots, safeguarding reports, guidance/clinic/DRRM records, `Term.isActive`, `Announcement.kind`, scholarship model | decision | Each needs a table/enum/column; prepare a one-page decision memo listing additive `db push` cost (RLS re-run) per item |

**Orchestrator decisions to take this week (from #20):** the highest-leverage unfreeze
is `Term.isActive` + `Announcement.kind` + an `Installment`/`PromissoryNote` pair —
all additive, all re-armed by `npm run db:rls` after push. Everything else in §4 ships
without them.

---

## 5. Cross-portal consistency matrix

Verified by grep across `apps/web/src` + `apps/api/src`. "Consistent" rows are the
conventions to preserve; "inconsistent" rows are the fixes.

| Dimension | State | Evidence |
|---|---|---|
| Money format | **Consistent**: `formatPeso`/`formatPesoCompact` (`en-PH`, PHP) — 66 call sites; CSVs use raw `toFixed(2)` (correct for data files) | `lib/format.ts:3-13`; `finance/reports/page.tsx:54` |
| Date format | **Consistent in UI** (`en-PH` short/long via `formatDate*`), **inconsistent in CSV**: SF1 CSV prints raw ISO `birthDate` while the HTML table formats it | `ReportsPanel.tsx:119` (CSV) vs `:329` (table) |
| GWA/rates | Consistent: `toFixed(2)` for GWA, `toFixed(1)+'%'` for attendance rate | `parent/ChildCard.tsx:30`; `faculty/RosterTable.tsx:223` |
| Empty-state tone | **Systematically consistent** — sentence case, "No X yet/for…" + a next action in body. 55+ instances surveyed, zero alarm styling | e.g. `EmptyState title="No announcements yet"` (`student/AnnouncementFeed.tsx:58`), `"No sections to report on"` (`ReportsPanel.tsx:171`) |
| Empty-state noun drift | **Inconsistent LRN phrasing** (6 variants): "No LRN on record" (`faculty/TaskBoard.tsx:1523`), "No LRN recorded" (`registrar/StudentProfile.tsx:164`), "No LRN" (`faith/AttendanceSheet.tsx:145`), "No LRN given" (`registrar/admissions/ApplicationReview.tsx:264`), "—"-only in most tables, label drift "Learner Reference Number (LRN)" (`account/page.tsx:291`) vs "learner reference number (LRN)" (`apply/_components/steps.tsx:101`) | Fix: one shared constant + copy pass |
| Error text pattern | **Consistent**: thrown API message → `ErrorNote` inline; boundary = quiet card "Something went wrong" + retry (`error.tsx:33-45`); never `alert()` (DESIGN-SYSTEM §rule 76) | `lib/api.ts:51-54`; `error.tsx` |
| Nav case | **Inconsistent by system**: sidebar labels are Title Case ("DepEd Reports", "Fee Structure", "My Classes") while page headers are sentence case ("DepEd reports") — the design system's sentence-case rule is applied to pages but not nav | `lib/portals.ts:148,246` vs `ReportsPanel.tsx:198` |
| Portal naming | Consistent: one name per portal in `PORTAL_NAME` ("Finance Office", "Registrar", "Student Portal"…) | `lib/portals.ts:79-88` |
| Status badges | Consistent: `Badge` + `statusTone()`-style helpers per domain (`enrollmentTone`, election tones) | `EnrollmentConsole.tsx:470` |
| LRN as identity | Consistent: LRN is the second identity column in every roster table (faculty, registrar, parent, faith, finance, elections candidate picker) | grep §LRN above |
| Term semantics | **Inconsistent**: "active term" differs between `academic/overview` (Q2) and `academic/loads` (S1) **[live same-day observation]**; UI shows both without reconciliation | `academic.util.ts:168-180` + §1.2 |
| Poll cadence | Consistent: `usePoll(path, 3000)` pauses on hidden, never two in flight (stated in DEEP-ANALYSIS §3) | `lib/session`/hooks |
| Filipino content | Consistent absence — everything is English (§2 #26) | whole tree |

---

## 6. Method note & what this analysis did NOT do

- Did not run any destructive verify matrix, seed, or mutation (task rules). All live
  evidence is `GET` + login (`POST /auth/login` is stateless credential verification).
- Did not re-run jest (152/152 claim carried from docs; not re-verified this session).
- Did not measure bundle size (dev-mode only server running; a `next build` was not
  performed per session rules — flagged as a measurement debt for the next build pass).
- Honesty on the two doc-vs-reality deltas found: route count 161→183 and `withTenant`
  184→209 (both grew with M4 admissions); the landing page (`app/page.tsx:15`) claims
  SF9/SF10/SF5/SF6 "produced from live data" — none of those exist yet (§1.2/§2 #4-6).
  That is marketing-copy debt, not a code bug, and it sets an expectation the next
  wave should either meet (spec C) or soften.
