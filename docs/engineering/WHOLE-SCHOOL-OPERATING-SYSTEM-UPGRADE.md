# I-LEARN Whole-School Operating System Upgrade

Status: engineering blueprint and acceptance contract  
Base: `fix/tenant-scope-campus-directory-2026-11-19` at `164049c05b8ee503b1cd3c5f4d51c2c7b460e333`  
Scope: all 11 roles, all existing modules, end-to-end workflows, records, controls, and operational UX.

## Product outcome

Evolve I-LEARN from a collection of role portals into one coherent school operating system. Every record has an owner, campus, academic-year/term context where applicable, lifecycle, permissions, history, and an explicit next action. Every role sees the same underlying source of truth through a workspace appropriate to its responsibilities.

This is an upgrade programme, not permission to fabricate school data or silently change live policy. Work against isolated fixtures and preview environments; production rollout requires reviewed migrations, approved policy values, exact-head preview checks, and an explicit release decision.

## Non-negotiable engineering invariants

1. **Tenant isolation:** every tenant-owned read and write is scoped by the authenticated actor and enforced by PostgreSQL RLS. Network-wide access is an explicit role capability, never inferred from a missing campus ID.
2. **Least privilege:** UI visibility is not authorization. Every API mutation checks role, permission, tenant, record ownership, lifecycle state, and feature entitlement.
3. **Traceability:** every consequential mutation records actor, role, campus, entity, action, timestamp, correlation/request ID, reason where required, and before/after field diff with sensitive values redacted.
4. **No destructive workflow shortcuts:** holds, denials, reversals, voids, corrections, and reopenings are explicit lifecycle transitions. Preserve the original record and append the correction event.
5. **Academic integrity:** grades, attendance, enrollment, and assessment outcomes have submission, review, approval, publication, lock, and correction states. A privileged override requires a reason and is visible in the audit history.
6. **Privacy by relationship:** students see their own records; guardians see only linked children and permitted fields; faculty see assigned classes; staff see only their job scope.
7. **One academic engine:** JHS and SHS use quarter-based workflows and their approved component-grade rules; College uses semester/summer, units, and college grading. Never hard-code one level's assumptions into another.
8. **No invented institutional policy:** academic-year dates, grading weights, deadlines, fees, voting rules, retention, and approval chains must be configured by authorized school officers and versioned.
9. **Accessible, responsive UX:** keyboard-operable controls, clear focus, readable tables on phones, predictable loading/empty/error states, and no horizontal page overflow.
10. **Evidence before claims:** a route returning HTTP 200 is not proof of a working workflow. Verify rendered UI, authenticated API behavior, persistence, authorization denials, audit events, and cross-tenant boundaries.

## Shared interaction and data architecture

### Every operational list

Use a consistent data-table contract:
- Search across explicitly documented fields; filters for campus (where authorized), academic year, term, level, section, status, date range, and owner as relevant.
- Server-side pagination, stable sorting, total counts, saved views, and URL-backed filters.
- Column chooser, density preference, sticky header, responsive card fallback, bulk selection with permission-aware actions, and CSV export with an export audit event.
- Row click opens a real detail route. Row actions are contextual and never rely on hidden state.
- Loading skeleton, useful empty state, recoverable error state, and explicit stale-data/refetch feedback.
- Bulk actions preview the affected count and consequences, require confirmation for consequential changes, and report per-row success/failure.

### Every record detail

Provide a consistent detail layout:
- Identity and lifecycle status.
- Key facts and related records.
- Current owner/assignee and next required action.
- Activity timeline with actor, timestamp, reason, and linked evidence.
- Attachments with safe preview/download rules.
- Permission-aware actions and a complete history view.
- Version/correction history for high-integrity records.

### Workflow engine pattern

Represent each important process as a state machine with:
- Named states and allowed transitions.
- Role/permission required for each transition.
- Preconditions and blocking reasons.
- Required evidence and reason fields.
- Due dates, escalation, reminders, and SLA timestamps.
- Append-only transition history and correlation ID.
- Optional approval chain, delegation, and policy version.
- Idempotency and concurrency protection for API mutations.

Do not introduce a generic workflow engine that weakens domain-specific invariants. Start with shared transition/audit primitives and domain-owned state machines.

## Role workspace upgrade matrix

### SuperAdmin — network governance and operations
- Network overview: campus health, enrollment/retention indicators, pending approvals, overdue queues, module availability, integration status, and audit alerts.
- Campus directory and drill-down: academic configuration, level offerings, enabled modules, policy versions, authorized staff, aggregate operational indicators, and configuration history.
- Global control plane: permission templates, role grants, campus policy inheritance/overrides, module/feature switches, workflow holds, maintenance notices, and emergency access controls.
- Workflow command center: search all permitted process instances; inspect state, owner, blocker, SLA, evidence, and full history; approve, reject, return, pause, resume, or escalate only where policy permits.
- Data governance: controlled exports, import jobs, retention schedules, correction requests, data-quality exceptions, and export/access logs.
- Security operations: user/session inventory, forced sign-out, account suspension/reactivation, access review, privileged-action review, and anomaly queues.
- Audit explorer: filter by campus, actor, role, module, entity, action, date, outcome, and correlation ID; export immutable audit evidence.
- Guardrails: no direct editing of grades, payments, ballots, or attendance through a global bypass. Corrections route through the owning module's audited workflow.

### Campus Admin
- Campus dashboard, calendar, policy/configuration, staffing and role assignment within delegation limits.
- Monitor enrollment, attendance, academic completion, finance collection, service queues, and exceptions.
- Approve delegated requests and manage campus-owned announcements, resources, and facilities as modules permit.
- Campus-wide records and reports remain tenant-scoped.

### Registrar
- Student master records, admissions pipeline, document checklist, identity/duplicate checks, enrollment and re-enrollment, section placement, transfer/withdrawal/graduation, and official record requests.
- Bulk import with mapping preview, validation report, duplicate resolution, dry-run, commit, and rollback/correction workflow.
- Student 360 view with enrollment history, academic standing, approved grades, attendance summary, requirements, and official document history.
- Queue management: incomplete applications, deficiencies, pending approvals, expiring windows, and records requiring verification.

### Principal (JHS/SHS)
- Basic Education academic calendar and quarter readiness.
- Section/class coverage, teacher assignment oversight, attendance exceptions, grade submission and approval queues, at-risk learner follow-up, and compliance report readiness.
- Policy-controlled intervention plans and documented parent conferences.
- No access to College-only records unless separately authorized.

### Dean (College)
- Program and curriculum oversight, course offerings, faculty load, advising queues, prerequisites, enrollment capacity, section schedules, semester/summer readiness, grade approvals, and program-level analytics.
- Track curriculum versions, substitutions, overload/underload exceptions, and graduation evaluation.

### Faculty
- My teaching load, class/section roster, subject resources, weekly schedule, attendance sessions, assessments, tasks, gradebook, feedback, and communication.
- Class records: roster changes, attendance ledger, assessment plan, grade components, computed totals, missing/excused work, and submission status.
- Assignment workflow: draft → scheduled/published → submissions → grading/moderation → returned/finalized; rubrics, question banks, randomized quizzes, accommodations, late policies, attachments, resubmission rules, and per-student overrides.
- Gradebook: configurable category/component weights governed by approved campus policy, validation for missing marks, class statistics, draft submission, correction request, approval, publication, and lock.
- Faculty workload and HR profile: assigned loads, schedules, attendance, leave/availability, professional documents, and review history as permitted.
- Bulk grade/attendance entry must validate each row and return an error report; never silently skip invalid rows.

### Student
- Student home: today's schedule, tasks due, announcements, attendance status, grade progress, fee notices, and action reminders.
- Academic workspace: timetable, enrolled courses/subjects, class materials, assessments, submissions, feedback, published grades, academic standing, and official record requests.
- Task center: due-date calendar, draft/save, upload validation, submission receipt, resubmission status, late/extension request, feedback, rubric breakdown, and accessible quiz experience.
- Personal records: profile update requests, enrollment history, attendance detail, report cards/transcripts when published, and privacy controls.
- Student services: election eligibility/ballot, approved events, service/formation records when enabled, and support requests.

### Parent/Guardian
- Linked-child switcher with strict relationship checks and no cross-child leakage.
- Child overview: attendance alerts, published grades, schedule, task status, teacher notices, enrollment requirements, and academic progress.
- Finance: itemized assessments, statements, payment history/receipts, due dates, and payment-plan requests.
- Communication: acknowledge notices, submit absence explanations/documents, conference requests, and track requests.
- Guardians never see draft grades, private staff notes, another child's information, or election choices/ballots.

### Accounting/Cashier
- Fee schedules, assessments, student ledgers, receivables aging, cashier sessions, payment capture, official receipt issuance, reconciliation, refunds/voids, discounts/scholarships, payment plans, and collection reports.
- Every money movement has a unique reference, idempotency protection, amount/balance validation, maker-checker separation where configured, and immutable reversal trail.
- Reconciliation queues distinguish unmatched, duplicate, pending, confirmed, refunded, and voided entries.

### HR Officer
- Staff directory, contracts/appointments, credentials and expiry reminders, position history, faculty workload oversight, leave/absence records, onboarding/offboarding, account provisioning requests, and HR reports.
- Restrict sensitive HR fields by explicit permission; network visibility does not imply unrestricted personal-data access.

### Faith Formation Coordinator
- Feature-gated workspace for sacramental records, retreats/recollections, service-hour logs, participation, consent, review queues, and reports.
- Record consent and access purpose; keep sensitive formation details out of general student/parent views unless explicitly approved by policy.

## Priority domain upgrades

### Academic management and records
- Canonical academic-year/term/level/grade/strand/program/subject/curriculum/section/room/teacher-load structures with effective dates and version history.
- Scheduling workspace with conflict detection for teacher, room, cohort, and section; draft timetable, review, publish, and change log.
- Enrollment checks for prerequisites, capacity, duplicate active enrollment, term eligibility, and financial/administrative holds where policy requires.
- Academic record ledger: source assessment marks, computed component totals, final result, approval state, publication state, correction reason, and grade version.
- JHS/SHS quarter report cards and College semester/summer transcript/GWA paths remain level-specific.
- Academic standing, deficiency tracking, completion checks, transfer/withdrawal and graduation audit.
- Official reports are generated from verified source records with template version, generation timestamp, and sign-off status.

### Faculty, tasks, assessments, and gradebook
- Task templates, recurring schedules, class-wide announcements, differentiated instructions, rubrics, question banks, quiz pools, time limits, attempt rules, accommodation settings, plagiarism/originality review hooks, and safe file handling.
- Submission inbox with filters (missing, submitted, late, needs grading, returned), bulk feedback, rubric grading, moderation, regrade requests, and full version history.
- Student-facing calendar and clear status language; notification preferences and reminders.
- Gradebook supports draft calculations, policy validation, locked periods, approval workflow, controlled correction, and audit.
- Avoid exposing answer keys, correctness flags, internal rubrics, or other learners' work before the configured release point.

### Elections and voting
- Election setup wizard: scope, positions, eligibility source, nomination window, candidate review, campaign period, voting window, ballot design, quorum/threshold rules, and publication plan.
- Candidate portal: profile, platform, photo, supporting documents, eligibility verification, withdrawal, and approval/rejection history.
- Voter roll snapshot: eligibility criteria and snapshot timestamp; controlled challenge/appeal process; freeze before opening.
- Ballot integrity: one eligible voter/one accepted ballot per position or configured rule, server-side validation, idempotent cast, concurrency safety, anonymous ballot secrecy, and separation of voter identity from ballot choices.
- Election officers: scoped assignments, conflict-of-interest declaration, access separation, and audited actions.
- Lifecycle: draft → nomination → candidate review → ready for seal → sealed → open → closed → tally verified → results approved → published → archived. Exceptional cancel/reopen requires dual authorization and a reason.
- Results: turnout, valid/blank/invalid counts, quorum status, position tallies, tie resolution per configured rule, recount workflow, signed result report, and publication controls.
- Integrity console: eligibility snapshot hash, ballot receipt verification, chain/ledger verification, anomaly flags, and audit export. Never expose a voter's choices to administrators.
- Student UX: accessible ballot, candidate comparison, clear confirmation, non-revealing receipt, duplicate-vote protection, and post-publication results.
- Parent/staff voting access is explicitly determined by election scope; do not assume all portal roles are eligible.

### Student, family, and service records
- Student 360 profile with identity, guardian links, enrollment, class placement, academic record, attendance, documents, billing summary, interventions, and activity timeline under field-level permissions.
- Guardian relationship verification and change history.
- Service request tracking with category, priority, assignee, due date, attachments, status, and resolution.
- Data correction requests preserve original values and approval trail.

### Finance and campus operations
- Student account ledger, fee schedules by level/program/term, scholarships/discounts with approval, receivables, payment allocation, receipts, reversals, reconciliation, and aging.
- No overpayment, refund, void, or write-off without explicit policy and reason; respect existing balance checks and mock-payment gate.
- Reports reconcile totals back to source ledgers; exported reports include filters and generation metadata.

## SuperAdmin policy and workflow controls

Implement a **Policy & Workflow Control Center** in layers:

1. **Role and permission catalogue:** module/action/resource/scope permissions; inherited role templates; campus-specific overrides; effective-permission preview for a selected user.
2. **Feature/module registry:** enabled/disabled/maintenance state per campus, dependency checks, change reason, scheduled activation, and server-side enforcement. Disabling a feature must not destroy its data.
3. **Workflow policy registry:** per-process approval steps, eligible approvers, delegation, required evidence, deadlines, escalation, and exception rules. Policy changes are versioned and apply prospectively unless explicitly migrated.
4. **Operational holds:** place a hold on a process instance or a defined transition (e.g. grade publication, enrollment confirmation, election opening) with scope, reason, owner, start, expiry/review date, and release authority. Show the block to the affected user with next steps.
5. **Emergency controls:** suspend a compromised account/session, freeze a specific workflow, or disable an integration. Require reason, narrow scope, expiry, notification, and post-incident review.
6. **Approval inbox:** approvals, rejections, returns for correction, escalations, overdue items, and delegated tasks; no self-approval for configured maker-checker actions.
7. **Audit and trace:** append-only audit events, entity history, actor timeline, process correlation, before/after diffs, export/access logs, and privileged-action review.
8. **Data operations:** imports, exports, correction requests, data-quality checks, retention and legal-hold queues. Bulk actions are previewed and have per-record outcomes.

Controls must be deny-by-default, scoped, time-bound where possible, and tested for bypass through direct API calls. SuperAdmin cannot bypass RLS, erase audit history, reveal secret ballots, or access restricted personal data without a separately approved purpose-bound permission.

## Delivery sequence and release gates

### Track 0 — inventory and contract
- Inventory all routes, API controllers, DTOs, Prisma models, role guards, feature gates, audit coverage, and existing tests.
- Map every nav item to an implemented route and every route to its API dependencies and role permissions.
- Identify orphaned controls, dead buttons, duplicated data sources, missing table capabilities, and lifecycle gaps.
- Produce role × module × action × scope permission matrix and workflow state diagrams.
- No schema or production data changes in this track.

### Track 1 — shared operating foundations
- Shared table/query/filter/export patterns, detail timeline, activity feed, notification inbox, bulk-action framework, form validation, error handling, empty/loading states.
- Shared audit metadata and transition helpers with tests.
- Add route/permission coverage assertions and UI interaction tests.
- Preserve existing Lucerne design-system tokens and primitives.

### Track 2 — academic and faculty core
- Academic setup and curriculum records; class/subject/section and teaching-load management.
- Faculty workspace and roster; attendance; tasks and assessments; gradebook submission/approval/publication.
- Validate both Basic Ed quarter and College semester/summer paths.

### Track 3 — student and parent experience
- Student home, timetable, tasks, submission history, published grades, attendance, services, and fees.
- Parent child overview, attendance explanations, teacher communication, documents, statements, and receipts.
- Test relationship boundaries and unpublished-data privacy.

### Track 4 — elections and campus life
- Election wizard, nominations, eligibility snapshot/freeze, ballot UX, anonymous cast, officer console, tally/recount, result approval/publication, and integrity evidence.
- Verify duplicate/concurrent casts, privacy separation, lifecycle gates, and audit history.

### Track 5 — SuperAdmin governance
- Network dashboard, campus drill-down, permission explorer, feature/policy registry, workflow holds, approval inbox, audit explorer, data operations, and security controls.
- Validate every control against direct API access and tenant boundaries.

### Track 6 — other role completion and reporting
- Campus Admin, Registrar, Principal, Dean, Accounting, HR, FFC, communications, compliance reports, and operational analytics.
- Complete role-based workflow and exception matrices.

### Track 7 — rollout hardening
- Accessibility and keyboard checks; desktop/tablet/phone layout; performance and pagination; API rate limits; idempotency; concurrency; audit completeness; data retention; backup/restore evidence.
- Exact-head CI and preview tests; production smoke tests using approved non-destructive test records only.
- Release notes, rollback plan, migration verification, and owner sign-off.

## Definition of done for every feature

A feature is not complete until all applicable checks pass:

- Role permission: allowed actor succeeds; unauthorized role is denied.
- Scope: own campus/section/child succeeds; cross-campus/section/child is denied.
- Lifecycle: invalid transition is rejected; valid transition records state and history.
- Persistence: refresh/relogin returns the saved state; concurrent writes do not duplicate or overwrite silently.
- Audit: actor, action, reason, scope, entity, timestamp, correlation ID, and redacted diff are present.
- UX: loading, empty, validation, success, failure, and recovery states are usable on desktop and phone.
- Data integrity: constraints, duplicate detection, idempotency, and correction/reversal behavior are tested.
- Privacy: no draft grades, secret ballots, other students' records, restricted HR/formation fields, or internal answer keys leak.
- Reporting: totals reconcile to source data; filters and export metadata are accurate.
- Operations: logs/metrics expose failures without leaking credentials or sensitive data.

## Immediate implementation order

1. Finish and validate the open tenant-directory PR before depending on it in a release.
2. Generate the actual route/API/role inventory from the current source and compare it with this contract.
3. Start with shared tables, record timelines, permission/audit assertions, and workflow transitions; these improve every module without inventing policy.
4. Upgrade academics + faculty tasks/gradebook as the first end-to-end domain vertical.
5. Upgrade elections with the complete nomination-to-publication lifecycle and ballot privacy.
6. Add student/parent surfaces and then SuperAdmin governance controls against the same audited workflow primitives.
7. Ship each vertical behind preview verification and explicit release gates; never merge or deploy a broad untested rewrite.

## Known constraints and cautions

- Existing docs and code include historical milestone counts; regenerate inventory from current source rather than treating dated counts as current truth.
- Existing CI fixtures are synthetic and isolated; they do not prove production school records or live payment provider behavior.
- Do not run schema push, seed, broad data updates, or production mutations as part of feature work without a reviewed migration and explicit approval.
- Do not promise automatic recovery, backup guarantees, external integrations, or regulatory compliance without evidence.
- Existing Vercel Hobby deployment quota may delay preview builds. Keep changes in GitHub/CI until exact-head preview deployment is available; do not upgrade or incur charges without approval.

## Concurrency controls added during the 2026-11-19 hardening pass

These locks are transaction-scoped and intentionally local to the resource whose lifecycle they protect. Keep lock acquisition before the state read that authorizes a mutation, then re-read state after the lock. When adding a new mutation, preserve the relevant lock order and add a concurrent-request test.

| Domain | Lock scope / order | Protected behavior |
| --- | --- | --- |
| Elections | Parent Election row `FOR UPDATE` before child/configuration or lifecycle reads and writes | Configuration edits, roll sealing/open, close, result publication, cancellation, and officer appointment/removal serialize on one election lifecycle. |
| Elections reactions | PostgreSQL transaction advisory lock keyed by election + user + emoji | Concurrent toggles of the same reaction serialize; a pair of rapid clicks cannot both observe an absent row and collide on the unique constraint. |
| Tasks | Parent Task row before question/option/configuration/lifecycle reads; Task before TaskSubmission when grading | Publish/archive/configuration and question edits serialize; grading sees a stable question set; attempt start and bulk actions cannot race lifecycle changes. |
| Task attempts | Active TaskSubmission row lock for autosave/submit; task/learner advisory lock for attempt allocation | Completed attempts stay immutable and simultaneous starts do not allocate duplicate attempt numbers. |
| Attendance | Advisory lock keyed by campus + section + homeroom/subject scope + day before daily-save/session-open reads | Nullable homeroom load IDs cannot produce duplicate daily rows or concurrent duplicate sessions. |
| Attendance sessions | AttendanceSession row `FOR UPDATE` before close/scan status checks | Scans cannot be accepted after a serialized close; concurrent closes do not duplicate close transitions. |
| Admissions | Application row `FOR UPDATE` before draft edits/uploads/deferrals/submission/document verdicts; then AdmissionWindow row before shared capacity check | Draft mutations cannot land after submission; document review serializes with final decisions; distinct applicants cannot oversubscribe a shared submission cap. |
| Enrollment | Section row `FOR UPDATE` before capacity count/insert for single, batch, and reassignment; Enrollment row before reassignment/status read | Concurrent registrar actions cannot consume the same final seat or overwrite a stale enrollment assignment. |
| Gradebook | SectionSubject row `FOR UPDATE` before score writes, task aggregate pushes, finalization, review, lock/unlock, and unlock-request create/decision | Grade edits and governance transitions serialize per teaching load; duplicate unlock requests cannot both pass the pending-request check. |
| MAPEH gradebook family | All component SectionSubject rows for the same section/term, locked in sorted ID order before family-sensitive gradebook mutations and review transitions | Sibling component edits, parent FINAL rollups, and family-wide approval invalidation cannot interleave under independent per-component locks. |
| Finance | Payment row `FOR UPDATE`, then student-ledger lock before balance-sensitive transitions | Confirm/refund/void serialize on the receipt and ledger, protecting allocation and outstanding-balance calculations across multiple receipts. |

Do not reverse these orders in future code. In particular, finance mutations must not acquire the student ledger and then wait for a payment row, and admission submissions must not lock the shared window before their application row. These changes have been committed on the upgrade branch, but exact-head CI, preview build, and seeded integration verification remain release gates; the table records implementation intent, not a claim that the latest head has passed those gates.

### Additional lifecycle race coverage (2026-11-19)
- The election integration matrix now races `publish` against `cancel` on the same CLOSED election. It requires exactly one successful terminal transition, one conflict, and a persisted final state matching the winning response.
- This exercises the election parent-row lock across competing lifecycle transitions. The test has been committed but has not yet run against the current PR head; exact-head CI and preview remain release gates.

- Election configuration race coverage now also races adding a candidate against opening/sealing the roll. It requires the opening transition to succeed, the candidate write to either commit before sealing or conflict after sealing, and the persisted sealed roster to match that outcome. Commit: `54918493d9d8b7951da0368eae1be6187e96a63d`. This test is committed but not yet executed on the current PR head.


### Enrollment capacity race coverage (2026-11-19)
- Single, batch, and reassignment writes now serialize on the destination Section row before reading capacity; reassignment also locks and re-reads its Enrollment row before applying status/section changes.
- The academic/grading integration matrix now races two independent batch-enrollment requests against a one-seat synthetic section and requires exactly one enrollment plus one `Section is full` skip. The test is committed but has not run on the current PR head.


### Gradebook governance race coverage (2026-11-19)
- Gradebook mutations now take a shared `SectionSubject` row lock before reading grade or governance state. This includes manual score saves, task-to-gradebook aggregate pushes, finalization, review, lock/unlock, and unlock-request creation/decision.
- The academic integration matrix now races two unlock-request submissions for the same locked class record and requires exactly one PENDING request plus one conflict. It also races two approvals against one pending request and requires exactly one successful approval plus one conflict; the service locks and re-reads the request row before checking its status.
- Commits: `af3cc364c94007768c5a319c33fc8981f3be4f62`, `9c378c68ca5e13a3df82563b2eb1ea1371717876`, `6587a098f40cc103e5c709539123ab36e5fdc7e9`, `58fe56555f14422ae95511f69d4aab32be153936`, `71fe55cb535a5bf573d3c70a2f29331598693707`. The new test is committed but has not run on the current PR head; exact-head CI and preview verification remain release gates.


### Admissions intake-window management (2026-11-19)
- Added registrar/campus-admin/super-admin `POST /admissions/windows` and `PATCH /admissions/windows/:id` endpoints. Both derive campus scope from authenticated tenant context; faculty and read-only leadership cannot mutate windows.
- Creation and updates validate the date range and verify academic-year and banner references belong to the same campus. Updates lock the AdmissionWindow row before re-reading capacity/lifecycle state, reject caps below already-submitted applications, and prevent changing the academic year after submissions exist.
- Window creation/update writes before/after audit snapshots. The update contract supports clearing the optional academic-year link, banner, and capacity cap (uncapped intake).
- The disposable PostgreSQL admissions verification matrix now covers create, update, persisted lifecycle/cap values, and faculty denial. This test is committed but has **not** run against the current PR head; exact-head CI and preview remain release gates.

- Admission-window integration follow-up: the disposable CI matrix now checks invalid date ordering (400), cross-campus update isolation (404), and clearing nullable academic-year, banner, and submission-cap fields. These assertions are committed but have not yet run on the current PR head. Commit: `ae6be801a0bfce0daee70b4fe3cf5856719f02c5`.

- Parent/student portal tenant hardening: guardian identity resolution now loads only child links whose student belongs to the guardian's own campus; parent child summaries and child-detail link checks also enforce the campus match explicitly. This prevents a malformed or stale cross-campus GuardianStudent link from expanding a parent's portal scope. Commits: `39d9443` and `0294f99`. Source changes are committed; CI/typecheck has not yet run on this head.


### Explicit portal identity tenant binding (2026-11-19)

- Student and guardian identity resolution now includes the authenticated tenant campus in the database predicate; a mismatched tenant header cannot resolve a user-linked record from another campus.
- Guardian-child link resolution and student self-profile lookup are explicitly campus-scoped in addition to the shared tenant transaction/RLS boundary.
- Commits: `8ae4aa3` (controller identity and link scoping), `428fe92` (shared student resolver).
- Verification: source-level call-site and predicate inspection only; exact-head compilation and integration tests remain pending because the current Vercel Hobby build-rate limit blocks preview builds.


- Portal payment follow-up: parent/student assessment lookup now enforces the assessment student's campus. Portal payment confirmation locks the campus-scoped receipt row, re-reads its PENDING state, then locks the student ledger in the same order as the finance desk; concurrent confirmations cannot allocate one pending receipt twice. Commit: `d22e3193d65c57b3636ced9d2eef181a83f7ca5c`. Exact-head typecheck and integration execution remain pending.


- Family portal payment integration coverage: the disposable family matrix now checks that an unrelated parent cannot initiate a payment against another family's assessment, and races two confirmations against one pending portal receipt, requiring exactly one settlement. The test uses a seeded assessment with at least 0.01 outstanding and skips only when the fixture has no qualifying balance. Added in commit `1d682d04e73dc1cef4e7bdb84ed8e3e972c50bcf`; this test has not yet run on the latest head.


- Family portal role-boundary matrix follow-up: Maria's student account is now checked against both parent-only child routes and must receive 403 for the child list and child detail endpoints. The same disposable family matrix now covers cross-family child-detail denial, foreign-assessment payment denial, and a concurrent portal-payment confirmation race. Commits: `1d682d0`, `914afce`, `9c25fd7`, `27a2a50`. All added integration assertions remain pending exact-head CI execution.

## Finance and academic campus-boundary audit — 2026-11-19

Follow-up source review added explicit campus predicates to finance paths that previously relied on the surrounding tenant transaction alone:

- Fee-item edits, assessment references during payment recording, voided receipt reissue references, and payment lifecycle re-reads now include the authenticated campus.
- Finance overview totals, assessment/payment lists, collections and aging reports, academic-year code joins, finance section pickers, and bulk-assessment candidate resolution now carry explicit campus constraints.
- Bulk enrollment resolution additionally constrains the related section to the authenticated campus for both section and grade-level scopes.
- Academic term creation, section/class-load lookups, and faculty assignment references now verify campus ownership in their lookup predicates.

These are source-level hardening changes. They have not yet been compiled or exercised by exact-head CI. Continue to require disposable multi-campus fixtures for cross-tenant negative tests; do not treat tenant predicates alone as a substitute for end-to-end authorization tests.

## Account-administration escalation regression coverage — 2026-11-19

Extended `scripts/verify/user-profile-security.mjs` with three disposable-fixture authorization assertions:
- A campus administrator cannot promote an existing campus user to `SUPER_ADMIN`.
- A campus administrator cannot clear a campus user's `campusId` and detach the account into network scope.
- A campus administrator cannot move an existing campus user to a different campus.

The test resolves the registrar's identity through `/auth/me` and uses that returned subject ID for the update attempts. These are committed integration assertions but have not been executed against the exact current PR head.

## Network and audit organization isolation — 2026-11-19

Hardened two network-level read paths:
- `NetworkService.summary` now requires the authenticated network account to resolve to an organization and always queries campuses by that organization. Missing organization assignment returns 403 rather than widening the dashboard to every campus.
- `AuditService.readVisible` now resolves the caller's organization for network-level roles, rejects missing organization scope, limits campus lists to that organization, verifies a requested campus belongs to it before entering its tenant, and scopes campus-less network audit events through the audit actor's organization.

Extended `scripts/verify/network-tenancy.mjs` to assert that neither SUPER_ADMIN nor HR_OFFICER can read/export audit records for a campus in a separately created organization.

These changes and assertions are committed. Exact-head TypeScript compilation and disposable PostgreSQL integration execution remain pending; the current Vercel Hobby build-rate limit still blocks preview builds.

## HR campus-directory organization boundary — 2026-11-19

The tenancy campus directory previously treated HR_OFFICER as an unrestricted network selector. It now resolves the authenticated HR account's organization and filters the directory to that organization; missing organization assignment fails closed with 403. Campus detail likewise verifies that an HR_OFFICER's requested campus belongs to the caller's organization before returning live tenant counts. SUPER_ADMIN retains the global campus directory/detail administration surface.

Extended `scripts/verify/network-tenancy.mjs` to assert that HR cannot see a separately created organization's campus in the directory or open its detail/counts. The assertions are committed but not yet executed on this exact PR head.

## HR user-directory organization boundary — 2026-11-19

The user directory previously treated HR_OFFICER as a network-wide reader. HR directory requests now resolve the caller's organization and include only organization-level accounts assigned to that organization plus users attached to campuses in that organization. A requested campus filter outside that set returns 403. Role, active-state and free-text search filters are combined with the organization predicate using AND, so a search cannot overwrite or widen the tenant boundary. SUPER_ADMIN retains network-wide user-directory access; CAMPUS_ADMIN remains campus-scoped.

The network/tenancy integration matrix now creates a disposable faculty account in a second organization and verifies HR cannot see it, cannot request it through a foreign-campus filter, and cannot widen the result through free-text search. These exact-head assertions remain pending execution.

HR password resets follow the same organization boundary: HR_OFFICER may reset campus-user passwords only when the target campus belongs to the caller's organization. Network-level accounts remain SUPER_ADMIN-only for password rotation. The integration matrix also asserts that HR cannot reset a foreign-organization staff account.

## Explicit organization assignment for network accounts — 2026-11-19

Network-level user creation now accepts an optional `organizationId`. SUPER_ADMIN can assign a newly created HR_OFFICER (or other network-level account) to a specific organization instead of relying on the legacy first-organization fallback used by existing single-organization screens. The API validates the organization exists before creating the account. The integration matrix creates an HR account assigned to a second organization and verifies its network summary and user directory do not inherit the creator's organization. The user-directory controller documentation now correctly distinguishes SUPER_ADMIN global visibility from HR organization-scoped visibility.

Exact-head execution remains pending.


- Super Admin account creation UI follow-up: the network-level role form now loads the organization directory, requires an explicit organization selection, and submits `organizationId` with the account request. Campus-scoped roles retain their existing campus selector. The disposable network/tenancy matrix also verifies a nonexistent organization is rejected and leaves no account record. These latest source changes remain pending exact-head CI execution.


- Network account editing now exposes the assigned organization on user records and in the Super Admin edit form. The API validates organization changes, persists them through the User–Organization relation, and refuses nonexistent organizations; campus administrators cannot submit organization reassignment. The integration matrix verifies that an existing HR account's network summary follows a reassignment and returns to its original organization, and that an invalid reassignment leaves the prior organization unchanged. Exact-head tests remain pending.


- User-directory presentation now shows the assigned organization beside network-level accounts rather than displaying every network account as an indistinguishable “Network” row. When a network-level account is converted to a campus role, its old organization relation is cleared; otherwise an HR officer from the former organization could retain directory visibility after the account moves to another tenant. The disposable tenancy matrix now checks this demotion boundary.


### MAPEH report publication and family serialization

- SF5 now explicitly selects each teaching load's `termId` because the report's review-key filter is term-scoped. Without that projection, a valid REVIEWED row could be treated as unpublished; a regression assertion guards the Prisma selection.

- SF9, SF10, and SF5 now collapse reviewed Music, Arts, Physical Education, and Health component loads into one MAPEH parent learning-area row. The report reads the stored aggregated parent FINAL; it does not average component sub-scores again or count MAPEH as four separate promotion subjects.
- Parent MAPEH publication remains gated on every required component load being REVIEWED for the same section and term. The parent FINAL must be attached to a published component load to enter the report.
- Gradebook mutations and review transitions now lock all MAPEH component teaching-load rows in stable sorted-ID order before reading or changing family state. This extends the per-load lock to the complete family and prevents sibling operations from racing the parent aggregate or invalidation.

- MAPEH lock authorization now independently verifies the exact four required component teaching loads and their REVIEWED records before any component can be locked. Missing component loads or incomplete family review return a conflict instead of allowing a partial freeze.
- A successful MAPEH lock now stamps all component grades and the aggregated parent FINAL grade in one transaction; break-glass unlock and approved unlock requests clear the entire family. Any later component edit checks the family lock, so a partial unlock cannot occur.
- Regression coverage has been added for MAPEH aggregation in SF9, SF10, and SF5. These tests and the new family-lock behavior still require exact-head CI execution; no successful test run is claimed.

- Official report publication now requires exact `(sectionSubjectId, termId)` approval keys throughout SF9, SF10, and SF5. The report helper no longer accepts legacy load-ID-only approval keys or missing term IDs, preventing a REVIEWED record from another term from publishing the current term's grades. SF5 MAPEH regression coverage now verifies that approvals for the same component loads in a different term leave the current term unpublished. Commit: `052a29096e82af2c44b7cc76b8fe61b4ebb3eb85`. Exact-head CI remains required.


### Finance receipt reissue uniqueness (2026-11-20)
- Reissue requests retain the application-level check that a voided receipt has no existing replacement; a second request returns a conflict with the replacement OR number.
- The Prisma Payment model now declares a unique nullable reissueOfId key. PostgreSQL's default NULLS DISTINCT behavior permits ordinary payments with no reissue link while enforcing at most one replacement per original receipt.
- Added guarded migration scripts/db/migrations/20261120-payment-reissue-unique.sql. It aborts before index creation if legacy duplicate non-null reissue links exist; it is retry-safe and must be applied through the coordinated release process, not ad hoc to production.
- QA branch qa-full-system-functional-2026-11-18 was checked read-only for duplicate non-null reissueOfId values (none found), then the unique index was created on that isolated branch and verified in pg_indexes. Production was not queried or changed.
- The finance allocation unit suite now includes database-query adapter tests for student ownership, confirmed status, exclusion of the payment being allocated, and the empty-item fast path. These tests are committed but still require exact-head CI execution.


### Legacy finance receipt reconciliation (2026-11-20)
- QA review found confirmed legacy payments linked to assessments but without PaymentAllocation rows. The statement read model now materializes those receipts against fee lines within their linked assessment, oldest receipt first, while preserving any remaining amount as account credit.
- The FIFO allocator now includes the same legacy coverage before allocating a new confirmed payment and excludes the current payment from the legacy query. This prevents a new receipt from charging fee lines already paid by a pre-allocation receipt.
- Legacy attribution is read-only: it does not create synthetic PaymentAllocation rows or alter historical receipts. Only CONFIRMED legacy payments are considered; VOIDED, REFUNDED, and PENDING records remain excluded.
- Regression tests cover ordered legacy attribution, modern confirmed coverage reservation, assessment-year boundaries, overpayment credit, and ensuring subsequent FIFO payments move to the next outstanding fee line.
- Tests are committed but have not yet run on the current PR head.

- Account-level legacy receipts with no assessment link are now reconciled FIFO across the student's oldest outstanding assessment items in both the statement and new-payment allocator. This matches the existing account-wide outstanding-balance guard, prevents an unlinked legacy credit from being netted during validation but ignored during allocation, and keeps any remainder visible as credit. Explicitly assessment-scoped payments do not consume unlinked account credit.
- Added regression coverage for an unlinked legacy credit spanning assessment years in oldest-first order.
- Campus finance overview now nets unlinked legacy account credits only against the same student's combined receivables; excess credit cannot make campus receivables negative or offset another student's debt.
- Aging JSON and CSV now rebuild fee-item coverage per student, then reconcile linked legacy receipts within their assessment and unlinked legacy receipts FIFO across that student's oldest assessments. Both formats share the same builder, and the report cannot transfer credits between learners.
- Added pure regression coverage for same-student account credit netting, cross-student isolation, and excess-credit clamping. These latest changes still require exact-head test execution.

### Finance receipt reissue ownership (2026-11-20)
- Reissue validation now verifies that the replacement receipt retains both the original student and the original assessment scope (including account-level/null scope). A reissue cannot silently transfer settled money between student ledgers or move it to a different academic assessment.
- The ownership rule is isolated as a pure finance rule and covered by tests for both allowed same-student reissues and rejected cross-student attempts.
- Refund and void workflows were reviewed: both lock the receipt, re-read its current status, serialize against the student's ledger, retain historical allocations for audit, and rely on CONFIRMED-only coverage to remove refunded/voided money from balances. Collections reporting likewise includes only CONFIRMED receipts.
- The new ownership guard and regression tests are committed but still require exact-head CI execution.

### Finance receipt-history ordering (2026-11-20)
- Finance payment register, daily collections report, student statement history, and receivables aging now use explicit secondary sort keys after their primary date/time fields. Equal timestamps therefore produce deterministic ordering rather than database-dependent row order, making capped receipt-history views and report exports stable across refreshes.
- This is an ordering consistency safeguard only; the existing 500-row finance register and 200-row statement-history limits remain in place and are not represented as complete-history pagination.
- Exact-head tests/builds remain a release gate; no production data or deployment was changed.

### Cursor-paginated finance receipt history (2026-11-20)
- Added GET /finance/payments/history as an additive endpoint; legacy GET /finance/payments retains its array response for existing clients.
- History uses a bounded page size (default 50, maximum 100), stable descending (paidAt, id) ordering, and a paired timestamp/ID cursor. Filters for date range, method, status, and search are applied server-side before pagination.
- The endpoint returns receipt, student, assessment snapshot, receiver, and allocation details alongside hasMore/nextCursor metadata. Campus scoping remains enforced inside withTenant.
- The finance payment register now consumes this endpoint with debounced server-side search, server-side status/method filters, append-only Load more navigation, and refresh-after-mutation behavior. Receipt actions and allocation detail rendering remain intact.
- Export pagination and exact-head test/build verification remain outstanding; statement-history pagination is also a separate follow-up.


### Student and parent statement payment-history pagination (2026-11-20)
- Added GET /finance/students/:studentId/statement/payments with a default page size of 50 (maximum 100), stable descending paidAt/ID ordering, and validated timestamp/ID cursors scoped to the requested student.
- Reuses the existing statement builder so fee allocations, legacy receipt attribution, credit treatment, and payment status semantics remain consistent. Existing GET /statement response and its legacy payment-array contract remain unchanged.
- Student and parent FeeStatement views now fetch the first 50 history rows and provide Load more navigation. Existing statement totals and fee-line balances continue to come from the canonical statement response.
- Exact-head tests/builds remain outstanding; this change does not alter production data or deployment state.

### Complete finance payment-history CSV export (2026-11-20)
- Added GET /finance/payments/history.csv. It applies the same campus scope, search, status, payment-method, and date filters as the paginated register but deliberately does not apply page cursors or page-size limits; the export therefore includes every matching receipt, not only rows already loaded in the browser.
- CSV includes OR/date, student/LRN, status/method, amount, reference, assessment ID, item-level allocation summary, receiver, and note. User-controlled text is CSV-escaped and prefixed when it begins with spreadsheet formula characters.
- Finance payment register now offers Export all matching and downloads the server-generated CSV using the current search/status/method filters.
- Daily collections CSV was audited: its underlying query has no row cap and the client exports every returned row for the selected Manila day and OR range. Aging CSV uses the complete shared aging builder.
- Exact-head test/build verification remains outstanding; no production deployment or data changes were made.

### Finance date-range and export consistency (2026-11-20)
- Payment register now exposes inclusive Manila-calendar start/end date filters. The paginated history API and complete CSV export share the same half-open timestamp range (Manila midnight through, but excluding, midnight after the selected end date), with strict calendar-date validation and rejection of reversed ranges.
- Collections report defaults its selected day using Asia/Manila rather than the browser/device timezone, matching the cashier's business-day definition.
- Collections and aging CSV text cells now neutralize spreadsheet formula prefixes in addition to CSV quote/newline escaping. The payment-history export already applies the same protection.
- Exact-head automated test/build verification remains outstanding; no production deployment or database changes were made.

### Finance FIFO reconciliation tie-break (2026-11-20)
- Student statement assessment reads now order by creation time and assessment ID, matching the aging report's order. Fee items remain ordered by ID in both builders. This makes account-level legacy-credit FIFO attribution deterministic when multiple assessments share a creation timestamp.
- Added a pure allocation regression covering an unlinked legacy credit against tied assessments in the canonical timestamp/ID order.
- The finance audit confirms statement totals use the complete confirmed-payment aggregate (not the displayed page), while aging and campus receivables rebuild confirmed allocation coverage and legacy receipt attribution. Collections remains a cash-received report of confirmed receipts for the selected Manila day, rather than an outstanding-balance report.
- Automated tests/builds have not been run on the latest head; no production deployment or database changes were made.

### Finance refund history audit and reporting limitation (2026-11-20)
- Verified current refund behavior: the endpoint locks the receipt row, rechecks that it is CONFIRMED, locks the student's ledger, changes the original payment status to REFUNDED, stores the supplied note, and writes a `payment.refunded` audit event. Existing allocation rows remain for audit but are excluded from effective coverage by payment status.
- Verified the statement, aging, campus receivables, and new-payment balance paths count CONFIRMED money only. The void/reissue path is guarded by same-student/same-assessment scope checks, a one-replacement lookup, and the unique nullable `Payment.reissueOfId` index; refund/void/confirm operations lock the receipt before rechecking state and serialize balance changes with the student-ledger lock.
- **Historical cash-report limitation:** `Payment` has void metadata but no refund timestamp, refund amount, or refund actor fields and no separate refund transaction table. The collections report filters the original receipt by its current status = CONFIRMED. Consequently, refunding a receipt later removes it from the original `paidAt` day's collections report; the system cannot currently report the refund as a cash outflow on the actual refund date. This is a reporting-history limitation, not a current outstanding-balance arithmetic defect.
- Do not silently reinterpret collections totals or restore refunded receipts to confirmed status. A proper follow-up requires an immutable, campus-scoped refund event/transaction (payment link, amount, refundedAt, actor, reason, and audit trail), validation that cumulative refunds cannot exceed the settled amount, and separate gross-receipts/refunds/net-cash reporting by each event's business date. Preserve the current CONFIRMED-only effective-balance rules or derive net settled value from those events in one shared helper before changing any ledger read model.
- No schema migration or production data changes were made for this audit. Automated tests/builds remain unverified on the current branch head.

### Finance immutable refund ledger and cash-flow reporting (2026-11-20)
- Added `PaymentRefund` as an append-only, campus-scoped event with receipt/student links, amount, actual `refundedAt`, actor ID/name snapshot, and reason. A receipt can have at most one refund event under the current full-refund workflow.
- Refund processing now updates the receipt to `REFUNDED`, inserts the immutable refund event, and writes the audit event in the same tenant transaction after locking the receipt and student ledger. Failure at any step rolls back the entire operation.
- Added a guarded SQL migration with foreign keys, positive/receipt-bounded amount checks, a unique refund-per-receipt index, tenant RLS, and triggers preventing cross-campus/student attribution and mutation/deletion of refund events. The migration was applied to the isolated Neon QA branch `qa-full-system-functional-2026-11-18` on 2026-11-20. Post-apply catalog checks confirmed the table, unique/index definitions, forced RLS policy, and both validation/immutability triggers. It has NOT been applied to production. No existing QA payment rows were changed as part of migration verification.
- **Correction constraint:** the current model supports one full-refund event per receipt. Because the event is immutable and unique by `paymentId`, a mistaken refund cannot be corrected by appending another `PaymentRefund` row. Corrections require a separately designed and audited adjustment workflow; the migration's immutability error explicitly directs operators there.
- Added follow-up migration `20261120z-payment-refund-full-amount.sql` to strengthen the database trigger: a refund event must equal the full receipt amount, not merely be less than or equal to it. This closes a mismatch where a partial event could otherwise coexist with a REFUNDED receipt that is fully excluded from student balances. Applied to the isolated Neon QA branch `qa-full-system-functional-2026-11-18` on 2026-11-20 after explicit approval. Read-back verification confirmed the updated function definition and its trigger attachment to `PaymentRefund`; the QA refund-event count remained zero. Production remains untouched.
- Hardened the shared `round2` helper against common binary floating-point half-cent errors and added boundary specs for 1.005, 2.675, 10.105, and values just below a half-cent boundary. These tests are committed but not yet executed.
- Collections now report gross receipts on the original `paidAt` Manila business day (including receipts later refunded), refund outflows on the actual `refundedAt` Manila business day, and net cash = gross receipts minus refunds. Existing `totals.amount/count/byMethod` remain gross-receipt fields for compatibility; additive refund and net fields are returned separately.
- Finance reports UI and CSV now display/export receipt events, refund events, gross receipts, refunds, and net cash. Refund-only days remain visible even when there were no receipts that day.
- **Historical backfill limitation:** refunds made before this ledger exists have no trustworthy refund timestamp/actor/amount record. Their original receipts can be restored to historical gross collections from the current `REFUNDED` payment rows, but the actual refund outflow cannot be reconstructed reliably. They must be flagged as legacy/unattributed rather than assigned an invented date. New refunds are recorded with full event detail.
- Added pure regression tests for gross/refund/net arithmetic, including a refund-only day, and expanded the disposable CI finance matrix to verify duplicate-refund rejection plus original-day/refund-day collections reconciliation. Updated `.github/workflows/ci.yml` so disposable PostgreSQL CI applies both refund-ledger SQL migrations after Prisma schema creation and verifies forced RLS, the insert-validation trigger, and the full-receipt amount guard before seeding/running feature matrices. This prevents CI from testing only the Prisma table shape while omitting custom database protections. The updated workflow has been pushed, but its latest run still failed before any job steps: GitHub reports `runner_id: 0`, an empty steps list, and the dependent integration job skipped. This is runner assignment/execution unavailability, not evidence of a source test failure or a passing build. Automated tests, Prisma generation, and builds remain unverified. No production migration, merge, or deployment has been performed.


### Discipline oversight discovery and safety boundary (2026-11-20)
- Reviewed the feature-branch Prisma schema and the academic API controller/service for an existing discipline, incident, conduct, or suspension register. No dedicated discipline case model, discipline API, or established case workflow was found in those sources.
- The School Decision Center must not display invented case counts or repurpose unrelated attendance/academic records as disciplinary incidents. Those records have different meanings and access requirements.
- Discipline oversight is therefore intentionally not represented as live data yet. A real implementation requires an explicit product decision on the case lifecycle, authorized roles, student/guardian visibility, confidentiality, retention, correction/appeal handling, and append-only audit requirements before schema or UI work begins.
- This discovery changes documentation only; it does not create, expose, or modify student disciplinary data. No production data or deployment was changed.


### Discipline and Student Welfare — proposed design (2026-11-20)

**Implementation status: design only.** The current Prisma schema and API do not contain a dedicated discipline case register. Do not treat attendance marks, excuse letters, grades, or task activity as disciplinary evidence. No student case records are created by this design note.

#### Purpose and scope

Provide a confidential, campus-scoped process for recording a reported student-welfare or conduct concern, documenting a fair review, recording an authorized outcome, and tracking follow-up. The system must distinguish a report/allegation from a verified finding. A report is not proof of misconduct and must not automatically change a student's academic, attendance, enrollment, or finance status.

#### Proposed case lifecycle

1. **Draft** — reporter saves an incomplete report; visible only to its author and explicitly assigned case staff.
2. **Submitted** — report is timestamped and becomes immutable as an original submission; later corrections are separate entries.
3. **Triage** — an authorized welfare lead checks urgency, conflicts of interest, duplicate reports, and whether the matter belongs in this module.
4. **Under review** — an assigned reviewer records interviews, statements, evidence references, and actions taken. Each item records its author, timestamp, source, and confidentiality classification.
5. **Awaiting decision** — reviewer submits a factual summary; a separate authorized decision-maker records the outcome and reason. No self-approval where the campus policy requires separation.
6. **Action / follow-up** — only approved, policy-defined supportive or disciplinary actions are tracked, with owner and review date.
7. **Closed** — closure reason and outstanding follow-up are recorded; reopening requires authority and a reason.
8. **Appeal / correction** — a student or authorized guardian can request review of a decision or factual record. The original decision remains visible to authorized reviewers; a new reviewer and outcome are recorded rather than overwriting history.

Emergency safeguarding concerns must follow the school's approved safeguarding and emergency procedure. The software must not imply that filing a case is a substitute for immediate human intervention or legally required reporting.

#### Proposed access boundaries (require campus approval before implementation)

- **Reporter:** create and view own draft/submission status; no automatic access to the full case after assignment.
- **Assigned case reviewer / designated welfare officer:** access only cases assigned to them and only fields needed for the review.
- **Principal or formally delegated decision-maker:** access cases within the campus and scope of their authority; make decisions only when not conflicted.
- **Campus Admin:** operational oversight and permission administration, but not blanket access to confidential narratives or evidence by virtue of the admin role alone.
- **Super Admin:** platform operations and tenant configuration, not routine access to student case narratives. Any exceptional break-glass access must be separately authorized, reasoned, time-limited, and audited.
- **Faculty:** submit a concern and see only a minimal status/next-step response unless explicitly assigned and authorized.
- **Student / guardian:** access to a carefully defined notice, their own permitted statements, decision summary, and appeal route; never another student's identity, statements, or evidence. Exact disclosure rules require school approval.
- **Registrar, Accounting, HR, and other staff:** no access unless a narrowly scoped duty and permission is explicitly granted.

Role names alone are insufficient. Authorization must combine campus scope, case assignment, relationship, case state, field classification, and explicit permission. Deny by default.

#### Proposed record and audit structure

- Case: opaque ID, campus, reporter, affected student(s), category, incident date/time and location, report timestamp, current state, assigned reviewer, urgency, and policy version.
- Separate statement/evidence records: source, author, captured timestamp, evidence type, secure storage reference, access classification, and integrity metadata. Avoid storing unnecessary sensitive details in general audit metadata.
- Separate decision/action records: decision-maker, outcome, reason, effective date, review date, and linked policy version.
- Append-only events: submission, assignment, access to restricted evidence, status transition, decision, disclosure, export, correction, appeal, and closure. Record actor, role, campus, timestamp, reason, and correlation ID; never put full confidential narrative or evidence contents into the general audit log.
- Retention and legal hold: configurable, approved retention schedule; deletion/archival must preserve any required legal hold and an auditable disposition record. Do not invent a retention period in code.

#### Required safeguards and acceptance checks

- Tenant RLS on every case-owned table and explicit campus checks in every service query.
- Field-level authorization and audited access to sensitive narratives/evidence; list endpoints return only minimum necessary fields.
- No broad campus-wide case list for ordinary staff; assignment and permission filters are server-enforced.
- No student-facing or guardian-facing disclosure until the school's disclosure policy and relationship checks are approved.
- No automatic sanctions, grade/attendance changes, enrollment holds, or parent notifications triggered solely by a report.
- Idempotent transitions, concurrency protection, reason-required decisions, conflict-of-interest handling, and immutable correction/appeal history.
- Tests must cover cross-campus access denial, unassigned staff denial, guardian-child boundary, student boundary, conflicted reviewer denial, audit completeness, evidence download authorization, and no side effects on academic/attendance/finance records.

#### Decisions required before schema/API implementation

The school must approve: (1) whether this module covers discipline only or both discipline and broader student welfare; (2) the designated reviewer and decision-maker roles, including delegation and conflict rules; (3) which case categories and outcome types are permitted; (4) exactly what students and guardians can see and appeal; (5) emergency escalation and notification rules; (6) evidence types and secure-storage requirements; and (7) retention, legal-hold, and closure rules. Until those decisions are supplied, implement no case tables, case endpoints, student-facing disclosure, or disciplinary actions.


### Discipline + Student Welfare scope decision and permission architecture (2026-11-20)

**Product scope decision: approved by the user — B, both Discipline and Student Welfare.** These are two distinct record domains inside one navigation/module. This approves the scope only; it does not approve case categories, sanctions, disclosure rules, retention periods, emergency notifications, or staff role assignments.

#### Separate domains; shared workflow infrastructure only

- **Discipline** is for conduct-related reports and fair review of alleged rule violations. A report remains an allegation until an authorized review reaches a finding. Only approved, policy-defined outcomes may be recorded.
- **Student Welfare** is for support, safeguarding, wellbeing, and referral concerns. It is not a conduct register and must not inherit discipline outcomes, labels, or sanctions.
- The two domains may reuse technical primitives (opaque case IDs, state-transition engine, assignment, evidence references, audit events, and access logging), but must have separate case-type discriminators, permission checks, query scopes, evidence classifications, and disclosure rules.
- A user granted access to Discipline does not thereby gain Student Welfare access, and vice versa. Cross-domain linking is disabled by default. If an approved operational need later requires a link, expose only a minimal reference through a separately authorized action; never copy narratives or evidence between domains.
- Do not create a single broad case-list endpoint that returns both domains to a caller with generic "case access."

#### Permission matrix — proposed defaults for review

The current application has canonical roles and a role-only `RolesGuard`; that guard is not sufficient for confidential case access. The matrix below is a proposed minimum, not a claim that these permissions already exist.

| Actor / role | Submit a concern | Assigned case access | Decide / close | Network or campus oversight |
|---|---|---|---|---|
| Faculty | Yes, limited report form | No by default; only if explicitly assigned and trained | No | No narrative access |
| Principal | Yes | Only within approved campus scope and only if assigned/authorized | Only if formally designated and not conflicted | No automatic cross-campus access |
| Campus Admin | Yes, if appropriate | No blanket narrative access | No automatic decision authority | Operational permission administration; metadata-only queue counts if approved |
| Registrar / Dean | No by default; only with a defined duty | No by default | No | No |
| HR Officer | No by default | No student-case access by virtue of HR role | No | No |
| Super Admin | No routine case access | No routine narrative/evidence access | No | Platform configuration only; exceptional break-glass access requires separate authorization |
| Student | No staff-case access | Only their own approved disclosure view, after policy approval | Appeal/request correction only if approved | No |
| Parent / Guardian | No staff-case access | Only approved disclosure for a verified linked child | Appeal/request correction only if approved | No |
| Designated Welfare Officer | Not currently a canonical role | Assigned Student Welfare cases only | Only if separately designated and not conflicted | Campus-limited |
| Designated Discipline Reviewer | Not currently a canonical role | Assigned Discipline cases only | Only if separately designated and not conflicted | Campus-limited |
| Designated Decision Maker | Not currently a canonical role | Only cases within delegated decision scope | Yes, with conflict and separation checks | Campus-limited |

Do not silently map the proposed designated roles to Principal, Campus Admin, or another existing role. The school must decide whether these are new canonical roles, explicit permission grants attached to existing staff accounts, or a campus-specific assignment with training and delegation records.

#### Required authorization layers

Every read, write, list, search, export, evidence URL, and transition must enforce all applicable layers on the server:

1. Authenticated active account and explicit module permission.
2. Exact domain permission: `DISCIPLINE` or `STUDENT_WELFARE`; no implied cross-domain access.
3. Campus equality derived from the authenticated tenant context, never from an untrusted request body or query parameter.
4. Case assignment or a documented elevated permission with a narrowly defined purpose.
5. Field classification: case metadata, narrative, statement, evidence, decision, and disclosure are separately authorized.
6. Relationship check for student/guardian disclosure, including verified guardian-to-child link and the approved disclosure state.
7. Conflict-of-interest and separation-of-duties check before review, decision, reassignment, or appeal.
8. Lifecycle preconditions, required reason/evidence, and append-only audit event.

The existing `RolesGuard` only compares `req.user.role` with route metadata. It cannot enforce assignment, field classification, relationship, conflict, or domain separation. Case services must not treat a passing role guard as sufficient authorization.

#### Tenant isolation and evidence storage findings

- The existing RLS script applies the standard `campusId` policy to listed tenant-owned tables, but new case tables must be deliberately added to the RLS migration and verified with FORCE ROW LEVEL SECURITY. Every child table must either carry `campusId` directly or be protected by a parent-scoped policy that is tested against the actual query shape.
- The existing media module accepts only general image kinds and currently allows broad staff visibility for coursework attachments. It is **not suitable for confidential welfare or discipline evidence**. Do not add case evidence as a new generic media kind or reuse its current `STAFF_ROLES` visibility rule.
- Evidence needs a dedicated authorization-aware download path. It must verify domain permission, case assignment/elevated purpose, campus, field classification, and access audit before issuing a short-lived URL or streaming bytes. Storage metadata and general audit logs must not contain sensitive narrative content.
- The database-backed media driver stores bytes in PostgreSQL, but that fact alone does not make a file confidential; row-level and application-level visibility checks remain mandatory.

#### Implementation gate — decisions still outstanding

Before case schema/API/UI implementation, obtain school approval for:
1. Whether Discipline and Student Welfare have separate designated reviewers, and who may fill those duties.
2. Which existing roles may be granted those duties, whether new canonical roles are required, who delegates/revokes assignments, and how conflicts are handled.
3. Approved discipline categories, welfare categories, urgency levels, decision outcomes, and permitted actions.
4. Exact student and guardian disclosure fields, timing, appeal/correction process, and guardian verification rules.
5. Emergency safeguarding escalation, human response expectations, and whether/when notifications may be sent.
6. Allowed evidence formats, file size limits, retention, access logging, legal hold, and final disposition.
7. Whether aggregate dashboard metrics may be shown to campus leadership and what minimum group-size/privacy threshold applies.

Until these are approved, safe preparatory work may continue, but do not create case tables, case APIs, evidence uploads, automatic notifications, student/guardian disclosure, or disciplinary/welfare actions.


### Existing identity, role, campus, and guardian-access architecture review (2026-11-20)

This is a source inspection and design update only. No role, permission, identity, guardian, or student data was changed.

#### Verified current implementation

- The Prisma `Role` enum and shared `ROLE_KEYS` currently define 11 canonical roles: `SUPER_ADMIN`, `CAMPUS_ADMIN`, `REGISTRAR`, `PRINCIPAL`, `DEAN`, `FACULTY`, `STUDENT`, `PARENT`, `ACCOUNTING`, `FFC`, and `HR_OFFICER`. There is no dedicated Discipline Reviewer or Student Welfare Officer role today.
- `RolesGuard` checks only whether the authenticated account's current role appears in route metadata. It does not check a case assignment, a domain-specific permission, a conflict, a disclosure relationship, or field classification.
- `JwtAuthGuard` reloads the active user account from the database on each request and binds the tenant from the current account. Role and campus changes therefore affect subsequent requests rather than relying only on stale token role claims.
- `bindTenantToUser` allows campus selection for the network-scoped roles `SUPER_ADMIN` and `HR_OFFICER`; campus-bound accounts cannot select a different campus. A campus-scoped role without a campus is denied.
- The existing user-management controller limits Campus Admin account management to their own campus and prevents them from assigning network roles or moving accounts off-campus. User role, campus, and active-state changes are audited.
- The `User` model contains one canonical role and one optional campus/organization association. There is no current multi-role or per-user capability-grant model.
- `Student` and `Guardian` are separate campus-owned records, each optionally linked to a portal `User`. `GuardianStudent` is a join table with a relationship string, but it has no explicit verification status, authority scope, expiry, or disclosure-consent fields.
- The existing profile service lets a `PARENT` read a child's basic profile only when a `GuardianStudent` row links that child to the guardian account. That profile permission is not a verified legal-authority check and must not be reused as sufficient authorization for confidential discipline or welfare disclosures.
- The current general media module has broad staff visibility rules for coursework files. It must remain separate from case evidence.

#### Architecture recommendation — scoped duty grants, not new broad roles by default

Prefer a dedicated, auditable case-duty assignment/capability layer over immediately adding new global roles to the Prisma enum. A duty grant should be explicit and narrow: user, campus, domain (`DISCIPLINE` or `STUDENT_WELFARE`), capability, assignment authority, effective time, optional expiry/revocation, and audit history. Reviewer assignment to an individual case should remain a separate relationship from the user's general eligibility to perform that duty.

This is a recommendation, not an approved permission policy. It must not be implemented until the school confirms:
- whether existing roles can receive a duty grant, or new canonical roles are required;
- who can grant, revoke, and delegate each duty;
- whether duties are campus-only or can be delegated across campuses;
- who can triage, review, decide, close, reopen, and handle appeals;
- how conflicts of interest are declared, detected, and resolved.

If the school chooses new canonical roles instead, the change must update the Prisma enum, shared `ROLE_KEYS` and labels, account-management validation, navigation/portal visibility, seed data, and tests together. A label or front-end-only role check is not authorization.

#### Guardian and student disclosure gate

The current guardian-child join is useful for finding a linked child but does not establish the full legal/operational disclosure policy. Before a student or guardian can view a case-related notice or decision, the system needs an approved disclosure policy and a separately verified relationship/authority check appropriate to the type of disclosure. The implementation must account for:
- a guardian linked to more than one child;
- a child linked to more than one guardian;
- outdated or disputed guardian relationships;
- student age/capacity and any school-approved student privacy rules;
- restricted welfare/safeguarding matters where guardian disclosure may be unsafe or inappropriate;
- a student or guardian's right to submit an appeal or correction without exposing another person's confidential statement or evidence.

No student/guardian case portal, notification, or disclosure endpoint should be built from the current profile endpoint as a shortcut.

#### Implementation shape after policy approval

1. Add separate domain-scoped permission grants and case assignments with revocation/expiry and auditability.
2. Add a server-side authorization service that evaluates account status, campus, domain, capability, assignment, field classification, lifecycle state, and conflict checks. Route-level `RolesGuard` may remain a coarse outer gate but never the final case authorization.
3. Keep Discipline and Student Welfare data tables, evidence access, list queries, and disclosure DTOs separate. Shared low-level workflow code must receive an explicit domain and fail closed on missing or mismatched domain.
4. Add tenant RLS to every new tenant-owned table and test cross-campus access at the database and API layers. For child tables, make campus scope explicit or prove parent-scoped RLS works with the actual SQL/query paths.
5. Add a dedicated evidence service with case-specific upload/download authorization and access events; do not extend general media visibility to confidential evidence.
6. Add regression tests for: revoked/expired duty grants, cross-domain access, unassigned reviewer, wrong campus, inactive user, conflict-of-interest, guardian-child mismatch, disputed/unverified guardian relationship, restricted welfare disclosure, evidence URL reuse, and append-only audit integrity.

**Current gate:** the user has approved the combined module scope (Discipline + Student Welfare) only. All policy choices above remain unapproved. Continue source review and non-sensitive design work; do not create case schema, API, evidence upload, student/guardian disclosure, notifications, or case actions yet.


### Reviewer appointment, authority lifecycle, decision separation, and revocation design (2026-11-20)

This section defines a proposed control model based on the inspected authentication and audit implementation. It does not create or grant permissions.

#### 1. Separate eligibility, appointment, and case assignment

These are three different things and must never be collapsed into one role check:

- **Eligibility (duty grant):** a named staff account is approved to perform a specific capability in one campus and one domain. Example: may triage Student Welfare cases in Campus A.
- **Appointment (case assignment):** an eligible person is assigned to one specific case, with an assignment reason, start time, and optional end time.
- **Action authority:** the specific transition the person may perform on that case (triage, investigate, recommend, decide, close, or hear an appeal). Authority is checked again at action time.

Being a Principal, Campus Admin, or Super Admin must not automatically create any of these permissions. A duty grant must never imply access to every case in its domain.

#### 2. Proposed duty-grant lifecycle

`REQUESTED → APPROVED → ACTIVE → EXPIRED / REVOKED / SUSPENDED`

- Request: record the requested domain, campus, capabilities, justification, training/qualification confirmation, and requested duration.
- Approval: a separately authorized appointing authority approves or rejects; requester cannot approve their own request.
- Activation: grant becomes usable only after approval and the effective start time.
- Review: periodic review is required; a grant without a defined review date must not be created.
- Expiry: permissions stop automatically at the stored expiry time; no manual cleanup may be required to enforce it.
- Revocation: immediately disables future access and actions; preserve the historical grant and reason.
- Suspension: temporarily disables access pending review without deleting the grant or audit history.
- Renewal: creates a new approval decision and effective period; never silently extends an expired grant.

Every grant must contain: immutable ID, user ID, campus ID, domain, capability set, status, requestedBy, approvedBy, reason, effectiveFrom, expiresAt, revokedAt, revokedBy, revocationReason, reviewDueAt, createdAt, and updatedAt. Do not put confidential case narrative in the grant record.

#### 3. Who may appoint or revoke — policy must be chosen

Do not assume a global administrator is the right appointing authority. The school must explicitly choose one of these governance patterns:

- **Campus governance:** a designated campus authority approves campus-limited duty grants; a separate authority approves that approver's own grant.
- **Central governance:** a named organization-level authority approves grants across campuses, with no routine access to case narratives.
- **Dual approval:** one campus authority requests and a different central/campus authority approves, for high-risk capabilities such as decision-maker or appeal reviewer.

Minimum safeguards regardless of selected pattern:
- no self-approval;
- no approval by the person being appointed;
- no approval by a conflicted person;
- grant scope cannot exceed the approver's own delegation;
- all grant, change, suspension, revocation, and renewal events are audited;
- emergency temporary access, if approved by policy, must be time-limited, reason-coded, notified to an independent reviewer, and reviewed after use.

The current code does not establish a safe appointing authority for confidential case duties. Do not map this power to `SUPER_ADMIN`, `CAMPUS_ADMIN`, or `PRINCIPAL` by assumption.

#### 4. Case assignment lifecycle

`UNASSIGNED → ASSIGNED → ACCEPTED → IN_PROGRESS → REASSIGNED / COMPLETED`

- A case can only be assigned to a currently active person with a matching active duty grant for the exact campus and domain.
- Assignment must record assigner, assignee, domain, case ID, capability scope, reason, start time, and optional end time.
- Assignee must accept or decline; a declined assignment returns to the authorized queue without revealing the narrative to an ineligible user.
- Reassignment ends the prior assignment before the new assignment becomes active.
- A case may have multiple participants only where each participant's purpose and permitted fields are explicit.
- Assignment does not grant decision authority unless the separate decision capability is present.
- A case must not be assigned to its reporter, subject, guardian, or a person with a declared/identified conflict unless an approved exceptional process explicitly handles that condition.

#### 5. Separate investigation, recommendation, decision, and appeal

Proposed separation-of-duties baseline:

| Stage | Authority | Restriction |
|---|---|---|
| Intake / report | Authorized reporter | Cannot determine finding or outcome |
| Triage | Assigned triage duty | May route/assess urgency; cannot impose sanction |
| Investigation / support review | Assigned domain reviewer | Records findings/recommendations; cannot decide unless separately approved |
| Decision | Designated decision-maker | Must be independent of reporter and primary investigator where practicable |
| Communication | Authorized disclosure role | Sends only approved, audience-specific content |
| Appeal | Different reviewer/authority | Must not be the original decision-maker or primary investigator |
| Closure | Designated closure authority | Verifies required actions, notices, and review/appeal steps |

Discipline must preserve the distinction between allegation, evidence, finding, and outcome. A report is not a finding. Student Welfare must use support-oriented outcomes and must not inherit discipline sanctions or conduct labels.

If staffing constraints make separation impossible, the system must not silently waive it. A school-approved exception must record why, who authorized it, what independent review is required, and the expiry of the exception.

#### 6. Revocation must take effect immediately

The current JWT guard reloads active account, role, and campus on every request, so account deactivation, role changes, and campus reassignment can invalidate or constrain future requests. However, case-duty grants and assignments do not exist yet; they need a separate request-time lookup.

Required enforcement:
- check active duty grant and active case assignment on every read, search, export, evidence access, and mutation;
- check expiry/revocation against database state on every request, not a long-lived JWT claim or cached front-end permission;
- revoke active sessions or increment session generation only if the security design requires it, but do not rely on session invalidation as a substitute for checking grants;
- invalidate outstanding evidence download tokens when possible; otherwise keep tokens extremely short-lived and re-check authorization at download time;
- stop background jobs and queued notifications from using stale permissions;
- preserve audit events and prior decisions after revocation; revocation removes future access, not historical evidence.

#### 7. Audit model: separate governance events from confidential case content

The existing general AuditLog is visible to campus/network leadership according to broad role and campus scopes. Therefore it must never store case narratives, witness statements, welfare details, evidence filenames that reveal sensitive facts, or decision rationale.

Use two distinct event streams:
- **Governance audit:** duty grant requested/approved/rejected/renewed/revoked, assignment changed, break-glass invoked, and policy configuration changed. Metadata limited to opaque IDs, domain, capability names, actor, time, and reason codes.
- **Confidential case access/action log:** case opened, field group viewed, evidence accessed, note created/changed, transition attempted/completed, disclosure generated, and appeal action. Stored with strict case-domain/campus authorization; no general audit-feed access.

Audit events must be append-only at the application and database permission levels. Corrections are new events that supersede prior entries; do not edit or delete the original event. Failed authorization attempts should be logged without copying confidential request payloads.

#### 8. Fail-closed behavior and regression matrix

If the domain, campus, grant, assignment, capability, conflict check, or lifecycle state is missing/ambiguous, deny access. Never fall back to general staff access or the other domain.

Required automated tests before production:
- requester cannot approve own duty grant;
- approver cannot approve beyond own delegation;
- expired/revoked/suspended grant blocks access immediately;
- user role change, account deactivation, and campus transfer block stale assignments;
- Discipline grant cannot access Welfare data and vice versa;
- domain and campus cannot be overridden by request body, URL, or query parameters;
- eligible but unassigned reviewer cannot open case narrative or evidence;
- assigned reviewer cannot decide without separate decision authority;
- investigator cannot decide or hear appeal unless a school-approved exception exists;
- conflicted reviewer/decision-maker is blocked;
- re-assignment removes prior access;
- evidence download token cannot be reused after authorization revocation;
- general audit list/export contains no confidential case details;
- all successful and denied sensitive access attempts are traceable without logging the sensitive payload;
- student/guardian disclosure requires a separately approved disclosure grant and verified relationship/authority, not merely profile access.

#### 9. School decisions still required

Before implementation, the school must approve:
1. Who is the appointing authority for each campus and domain.
2. Whether approval is single-person or dual-control for high-risk capabilities.
3. The exact capability list and which existing staff roles may request or receive each capability.
4. Grant duration, review frequency, and renewal process.
5. Who handles emergency access and independent post-event review.
6. The case assignment, acceptance, reassignment, and workload rules.
7. The required separation between investigator, decision-maker, communicator, and appeal reviewer, including any narrow exception.
8. The audit retention period and who may inspect confidential access logs.
9. The guardian/student disclosure authority and verification process.

**Implementation boundary:** this is a proposed governance and technical blueprint only. Do not add schema, endpoints, grants, assignments, evidence storage, notification jobs, or case-action UI until these decisions are approved.


### Logical database blueprint for separate Discipline and Student Welfare records (2026-11-20)

This is a logical model for school review, not a Prisma migration or an approved data-retention policy. It deliberately uses two distinct root record families instead of a polymorphic `Case(domain, ...)` table. That makes accidental cross-domain joins, broad list queries, and inherited permissions harder to introduce.

#### 1. Domain-specific record families

**Discipline family (all rows tenant-owned and restricted):**

| Logical table | Purpose | Sensitive fields / constraints |
|---|---|---|
| `DisciplineCase` | Case identity, campus, student subject, current lifecycle state, assigned coordinator, timestamps | No narrative blob; unique opaque case number per campus; campus is explicit |
| `DisciplineReport` | One submitted report or referral | Reporter identity, report text, submitted time, source; allegation is not a finding |
| `DisciplineStatement` | A separately authored statement linked to the case | Author, statement text, classification, created time; corrections append a new version/event |
| `DisciplineEvidence` | Evidence metadata and private object key | No public URL; content hash, media type, byte size, uploader, classification, scan status |
| `DisciplineReview` | Investigation/review assignment and progress | Reviewer, assignment interval, scope, status; assignment is not decision authority |
| `DisciplineFinding` | Authorized finding and rationale | Finding type, rationale reference, author/approver, effective time; immutable decision history |
| `DisciplineAction` | Approved outcome/action and follow-up | Action code, responsible party, due/completed dates; no automatic grade/attendance/enrollment/finance mutation |
| `DisciplineAppeal` | Appeal, grounds, assigned independent reviewer, result | Must link to original decision; reviewer independence enforced by service |
| `DisciplineEvent` | Append-only case timeline | Actor, event type, opaque references, timestamp; no general-audit visibility |
| `DisciplineAccessLog` | Confidential reads, exports, evidence access, denied attempts | Actor, case, field group/action, purpose code, result, timestamp; no copied narrative |

**Student Welfare family (parallel tables, separate authorization and retention):**

| Logical table | Purpose | Sensitive fields / constraints |
|---|---|---|
| `WelfareCase` | Support/safeguarding case identity, campus, student subject, lifecycle state, assigned coordinator | No discipline status, sanction, or conduct label |
| `WelfareReferral` | Referral or request for support | Referrer, referral text, referral source, submitted time |
| `WelfareNote` | Support note or contact record | Author, note text, classification, created time; field-level restrictions |
| `WelfareEvidence` | Private welfare evidence metadata and object key | Separate namespace and authorization path from Discipline evidence |
| `WelfareAssignment` | Welfare officer/support participant assignment | Purpose, field scope, assignment interval; no automatic Discipline access |
| `WelfarePlan` | Support goals, services, responsible parties, review dates | Support-oriented actions only; no sanction fields |
| `WelfareReferralOutcome` | Referral acceptance, disposition, and follow-up | Minimal outcome data; disclosure policy applies |
| `WelfareEvent` | Append-only confidential case timeline | No narrative in general audit |
| `WelfareAccessLog` | Confidential reads, exports, evidence access, denied attempts | Separate from Discipline access log |

Do not create a generic shared `Case`, `CaseNote`, `CaseEvidence`, or `CaseEvent` table with a free-form domain discriminator in the first implementation. Shared code may provide primitives, but every query and write must use a domain-specific repository and authorization policy.

#### 2. Shared governance tables (not shared case content)

These tables can support both domains because they describe authority rather than student case information:

- `ConfidentialDutyGrant`: account, campus, domain enum, capability, lifecycle state, approval, reason code, effective period, expiry, review date, revocation.
- `ConfidentialCaseAssignment`: domain, opaque case ID, assignee, assigner, scope, status, accepted/ended timestamps. This is an index of authority, not a narrative store. A domain-specific assignment table may instead be preferred if foreign-key integrity cannot be guaranteed safely.
- `ConfidentialGovernanceEvent`: append-only changes to grants, delegation, and assignments, with opaque identifiers and non-sensitive reason codes.

A polymorphic assignment table cannot have an ordinary relational foreign key to both domain case tables. Prefer separate `DisciplineAssignment` and `WelfareAssignment` tables if that is needed to guarantee referential integrity. This is the safer default.

#### 3. Relationship and integrity rules

- Every root case and every child row carries explicit `campusId`; do not rely only on joining through a parent to infer tenant ownership.
- Use composite uniqueness on parent `(campusId, id)` and composite foreign keys `(campusId, caseId)` for child rows. This prevents a child record from referencing a parent in another campus even if an application bug supplies a valid ID.
- Student subject must be verified to belong to the same campus as the case at write time and by relational constraints where the current schema permits.
- Reporter, subject, reviewer, decision-maker, and guardian identities are separate relationships; never infer one from another.
- Do not copy guardian relationships into a case as proof of legal authority. Any later disclosure grant must point to a separately verified authority record and an approved disclosure decision.
- Keep narrative, statements, notes, evidence metadata, decisions, and access logs out of broad general audit metadata.
- Use opaque IDs in cross-domain governance events. Do not make a Discipline case ID a route into Welfare records or vice versa.

#### 4. Evidence storage and retrieval boundary

Store binary evidence in a private object store; store only metadata and opaque object keys in Postgres. Use distinct key prefixes/buckets and distinct domain-specific retrieval services.

A download must:
1. authenticate the current active account;
2. resolve the case through the correct domain repository;
3. verify campus equality from server-bound tenant context;
4. verify active duty grant and exact case assignment/capability;
5. verify the evidence classification is permitted for this actor and purpose;
6. write the confidential access event;
7. only then stream the object or issue a very short-lived URL.

Do not put object keys, signed URLs, evidence filenames, or student names in general audit logs, public media routes, client-side permanent state, or notification payloads. A signed URL is a bearer credential; where feasible proxy downloads through the authorization service so revocation is effective immediately.

#### 5. Tenant isolation and database policy

For every domain table:
- enable and force Postgres row-level security;
- require a transaction-local tenant setting derived from authenticated account context;
- enforce `campusId = current tenant` in both read and write policies;
- deny access when tenant context is absent;
- use narrowly scoped service-only access for approved cross-campus governance operations, never for case narrative retrieval;
- ensure child-table policies enforce both campus and parent-case domain scope;
- test the real Prisma query shape under RLS, including nested relations, counts, exports, and evidence lookup.

Do not assume the existing generic tenant RLS script automatically covers new tables. Every migration must explicitly add and verify policies for every new table. Use database constraints as a second line of defense; application authorization remains necessary for assignment, capability, classification, and conflict checks.

#### 6. Lifecycle and immutable history

Keep current state on the root record for efficient queues, but record every transition in the domain-specific append-only event table. A state change must be one transaction that:
- verifies the current state and authorized actor;
- verifies required fields and approvals;
- updates the current state;
- appends the transition event;
- writes the appropriate confidential access/action log.

Do not hard-delete case records, findings, statements, or events as an ordinary workflow operation. Corrections should append a correction/superseding event and preserve the prior value according to the approved retention/legal-hold policy. The exact retention and deletion schedule remains a school/legal decision and must not be guessed in code.

#### 7. Deliberately deferred fields and features

Do not finalize or implement these until the school approves policy:
- discipline categories, finding codes, sanctions, and escalation thresholds;
- welfare categories, safeguarding severity, support-plan templates, and referral outcomes;
- student/guardian access, disclosure fields, consent/authority verification, and notice timing;
- evidence types, maximum file size, malware scanning vendor, retention, legal hold, and destruction;
- emergency access and post-event review;
- analytics, minimum cohort sizes, and leadership reporting;
- any automated notifications or integrations with attendance, grading, enrollment, finance, or external agencies.

#### 8. Pre-migration design review checklist

Before writing Prisma models or SQL:
- [ ] Approve separate domain table families and domain ownership.
- [ ] Approve the minimum necessary student identity fields and case-number format.
- [ ] Approve role/duty capabilities and appointing authority.
- [ ] Approve assignment and separation-of-duties rules.
- [ ] Approve lifecycle states and transition requirements for each domain independently.
- [ ] Approve evidence classification, storage, access, retention, and legal hold.
- [ ] Approve student/guardian disclosure and verified-authority process.
- [ ] Approve audit-log visibility and retention.
- [ ] Review RLS policies and composite tenant foreign keys against actual query plans.
- [ ] Define negative tests proving no cross-campus, cross-domain, unassigned, expired-grant, or conflicted access.

**Implementation boundary:** no database schema, migration, object bucket, API, upload route, or case UI is created by this design update. The next implementation step remains blocked on school approval of the checklist items above.


### Proposed API contracts and server authorization sequence (2026-11-20)

These are API design contracts only. They are not implemented routes, DTOs, or permissions. They follow the existing NestJS controller convention (`JwtAuthGuard`, `RolesGuard`, DTO validation), but explicitly require a domain authorization service because role metadata alone cannot enforce assignment, capability, field classification, or conflict checks.

#### 1. API design rules

- Keep the two namespaces separate: `/discipline` and `/student-welfare`. Do not expose a shared `/cases?domain=...` endpoint.
- Derive campus exclusively from authenticated tenant context (`requireTenantCampusId()`). Never accept campusId as authority from a request body, query string, or path.
- Derive actor exclusively from the authenticated request user. Never accept `actorId`, `reviewerId`, or `approvedBy` as caller identity.
- Every endpoint must call a domain-specific authorization service which checks active account, campus, domain, current duty grant, case assignment, capability, field classification, conflict status, and lifecycle preconditions.
- Use explicit response DTOs and allowlisted fields. Never return Prisma models or include unrestricted nested relations.
- List endpoints must scope and authorize in SQL before pagination. Do not fetch a broad campus list and filter it in application memory.
- Return opaque IDs. Do not put student names, case narratives, evidence filenames, or sensitive categories in URLs.
- Use generic not-found/forbidden behavior where revealing case existence would itself leak confidential information.
- Apply request body validation, maximum lengths, pagination caps, rate limits, CSRF/origin protections as applicable, and no-store/private cache headers on sensitive responses.

#### 2. Proposed Discipline routes

| Method and route | Purpose | Required capability (proposed) |
|---|---|---|
| `POST /discipline/reports` | Submit a report/referral | `DISCIPLINE_REPORT_CREATE` |
| `GET /discipline/queue` | List only cases visible to caller | `DISCIPLINE_TRIAGE` or assigned case scope |
| `POST /discipline/cases/:caseId/triage` | Record triage and routing | `DISCIPLINE_TRIAGE` |
| `GET /discipline/cases/:caseId` | Read allowlisted case summary | Active assignment + `DISCIPLINE_CASE_READ` |
| `POST /discipline/cases/:caseId/assignments` | Assign an eligible reviewer | `DISCIPLINE_ASSIGN` |
| `POST /discipline/cases/:caseId/statements` | Add a statement | `DISCIPLINE_STATEMENT_CREATE` |
| `POST /discipline/cases/:caseId/evidence` | Create upload intent | `DISCIPLINE_EVIDENCE_UPLOAD` |
| `POST /discipline/cases/:caseId/findings` | Submit a finding for approval/decision | `DISCIPLINE_FINDING_SUBMIT` |
| `POST /discipline/cases/:caseId/decisions` | Record authorized decision | `DISCIPLINE_DECIDE` |
| `POST /discipline/cases/:caseId/appeals` | File an appeal | Separate approved appeal-submission authority |
| `POST /discipline/cases/:caseId/appeal-review` | Decide an appeal | `DISCIPLINE_APPEAL_REVIEW` |
| `GET /discipline/cases/:caseId/evidence/:evidenceId/content` | Authorized evidence retrieval | Active assignment + `DISCIPLINE_EVIDENCE_READ` |

#### 3. Proposed Student Welfare routes

| Method and route | Purpose | Required capability (proposed) |
|---|---|---|
| `POST /student-welfare/referrals` | Submit a welfare referral | `WELFARE_REFERRAL_CREATE` |
| `GET /student-welfare/queue` | List only cases visible to caller | `WELFARE_TRIAGE` or assigned case scope |
| `POST /student-welfare/cases/:caseId/triage` | Record support/safeguarding triage | `WELFARE_TRIAGE` |
| `GET /student-welfare/cases/:caseId` | Read allowlisted welfare summary | Active assignment + `WELFARE_CASE_READ` |
| `POST /student-welfare/cases/:caseId/assignments` | Assign a welfare officer | `WELFARE_ASSIGN` |
| `POST /student-welfare/cases/:caseId/notes` | Add a restricted support note | `WELFARE_NOTE_CREATE` |
| `POST /student-welfare/cases/:caseId/evidence` | Create private upload intent | `WELFARE_EVIDENCE_UPLOAD` |
| `POST /student-welfare/cases/:caseId/plans` | Create/update an approved support plan | `WELFARE_PLAN_MANAGE` |
| `POST /student-welfare/cases/:caseId/referral-outcomes` | Record referral disposition | `WELFARE_REFERRAL_OUTCOME` |
| `GET /student-welfare/cases/:caseId/evidence/:evidenceId/content` | Authorized evidence retrieval | Active assignment + `WELFARE_EVIDENCE_READ` |

Do not implement guardian/student case routes, disclosure routes, emergency notification routes, or analytics routes until those school policies are approved.

#### 4. Proposed request/response shapes

All shapes below are illustrative. Actual enum values and required fields must be approved separately.

**Create a report/referral**

Request:
```json
{
  "studentId": "opaque-student-id",
  "description": "Submitted text, subject to size and content validation",
  "source": "STAFF_REFERRAL"
}
```

The server obtains reporter identity and campus from authenticated context. The client cannot set status, finding, decision, assignee, campus, or audit actor.

Response:
```json
{
  "id": "opaque-record-id",
  "reference": "campus-scoped-reference",
  "status": "SUBMITTED",
  "createdAt": "ISO-8601"
}
```

**Create assignment**

Request:
```json
{
  "assigneeUserId": "opaque-user-id",
  "capabilityScope": ["DOMAIN_CASE_REVIEW"],
  "reasonCode": "WORKLOAD_ASSIGNMENT",
  "endsAt": "ISO-8601-or-null"
}
```

The server verifies that the assignee has an active matching duty grant, belongs to the same campus, is not conflicted, and that the caller may assign this case. The caller cannot set assignment status to accepted or active on behalf of the assignee.

**Record a transition**

Request:
```json
{
  "transition": "SUBMIT_FOR_DECISION",
  "reasonCode": "REVIEW_COMPLETE",
  "comment": "Optional, field-classified text"
}
```

The server validates the current state, required prior steps, capability, independent decision authority, and conflict checks. It atomically updates current state and appends the domain event and access/action log.

**List queue**

Response contains only a cursor/page and allowlisted summary fields. It must not contain statements, notes, evidence object keys, full decision rationale, guardian information, or other case participants unless the caller has explicit field-level permission.

#### 5. Standard error behavior

- `400`: malformed DTO, invalid pagination, invalid transition syntax.
- `401`: missing/invalid session or inactive account.
- `403`: caller is authenticated but lacks an allowed capability, assignment, or tenant scope. Avoid describing the sensitive case or its contents.
- `404`: unknown case/evidence, or deliberately indistinguishable from forbidden when existence disclosure is unsafe.
- `409`: stale state/version, duplicate transition, or conflicting concurrent update.
- `413`: upload exceeds approved limit.
- `415`: media type not permitted by approved evidence policy.
- `429`: rate limit exceeded.

Never include stack traces, raw SQL, object-store keys, statement text, student details, or evidence metadata in error messages.

#### 6. Mandatory authorization sequence

For every route, execute this sequence server-side:

1. `JwtAuthGuard`: verify token and reload current active user.
2. Tenant binding: obtain authenticated campus from tenant context; reject missing/mismatched campus.
3. Domain boundary: enter only the requested domain-specific controller/service/repository.
4. Load the target record under campus RLS, not with an unscoped lookup.
5. Load current duty grant and case assignment from the database; reject expired, revoked, suspended, or out-of-scope grants.
6. Evaluate capability and field classification for the requested operation.
7. Evaluate conflict-of-interest and separation-of-duties rules.
8. Validate lifecycle state and concurrency/version preconditions.
9. Perform the minimal query or mutation in one transaction.
10. Append confidential access/action event; append governance event when grants/assignments change.
11. Return a minimal allowlisted DTO with `Cache-Control: no-store`.

A failure at any stage denies the operation. A role decorator may be used as an outer coarse gate only after school approval; it is never the final authorization decision.

#### 7. Upload and evidence flow

Do not accept arbitrary public upload URLs or write evidence through the general media module.

Proposed flow:
1. Client requests an upload intent from the domain-specific evidence route with declared filename, media type, and byte size.
2. Server authenticates, authorizes, checks the approved file policy, and creates a pending evidence metadata row.
3. Server issues a narrowly scoped, short-lived upload capability to a private object key in that domain's storage namespace.
4. Client uploads directly to private storage or through a controlled proxy.
5. Server verifies object existence, actual size/type, content hash, and malware-scan result before marking evidence available.
6. Evidence reads use the domain-specific authorization path described in the database blueprint; no permanent URL is returned.
7. Failed, abandoned, quarantined, or rejected uploads remain traceable and are handled by the approved retention policy.

#### 8. API implementation gates

Before implementation, approve:
- exact lifecycle and transition names for each domain;
- exact capability catalogue and which staff may request/receive each;
- who may create reports/referrals and what anonymous/confidential reporting means;
- assignment and acceptance rules;
- decision and appeal independence requirements;
- field classification and audience-specific DTOs;
- evidence allowlist, upload limits, malware scanning, retention, and legal hold;
- whether student/guardian endpoints exist, and their verified authority and disclosure scope;
- notification and emergency escalation policy;
- access-log retention and authorized audit viewers.

**Local test note:** the current execution computer has no checked-out `i-learn` repository. The repository is accessible through GitHub integration, but this environment cannot run its package scripts against the actual source without a verified local checkout and dependencies. No build or test result is claimed. Do not deploy a preview merely to simulate local tests.


### Authorization and privacy verification plan for confidential case workflows (2026-11-20)

This is a pre-implementation test specification. Test names and fixtures below are proposed; they are not evidence that these endpoints or tables currently exist. Run all tests only against disposable test databases and synthetic people/cases. Never seed real student welfare or discipline narratives into CI.

#### 1. Required synthetic fixture set

Create isolated campuses `CAMPUS_A` and `CAMPUS_B`, synthetic students `STUDENT_A` and `STUDENT_B`, and distinct synthetic accounts:

- `REPORTER_A`: authorized to submit a report in Campus A, no case-review access.
- `REVIEWER_A`: active Discipline duty grant in Campus A, assigned to one Discipline case only.
- `WELFARE_OFFICER_A`: active Student Welfare duty grant in Campus A, assigned to one Welfare case only.
- `UNASSIGNED_REVIEWER_A`: eligible Discipline reviewer in Campus A, assigned to no case.
- `REVOKED_REVIEWER_A`: formerly assigned, grant revoked before request.
- `EXPIRED_REVIEWER_A`: formerly assigned, grant expired before request.
- `DECISION_MAKER_A`: separate decision capability, not the primary investigator.
- `INVESTIGATOR_DECISION_CONFLICT_A`: investigator with no decision exception.
- `APPEAL_REVIEWER_A`: independent appeal reviewer.
- `CAMPUS_ADMIN_A` and `SUPER_ADMIN`: administrative accounts without routine case-narrative access.
- `GUARDIAN_LINKED_A`: synthetic guardian with an ordinary linked child record but no approved confidential-disclosure authority.
- `INACTIVE_USER_A`: deactivated account with stale token.
- `CAMPUS_B_USER`: valid account for Campus B.

Use unique opaque IDs and synthetic content markers such as `DISCIPLINE_SECRET_A_001` and `WELFARE_SECRET_A_001` so tests can search responses, logs, exports, traces, and errors for leakage.

#### 2. Endpoint authorization matrix

| Test ID | Setup / request | Expected result |
|---|---|---|
| AUTH-001 | Active assigned Discipline reviewer reads assigned Discipline case | Allow only permitted summary fields |
| AUTH-002 | Same reviewer reads a different unassigned Discipline case | Deny / indistinguishable not-found |
| AUTH-003 | Eligible but unassigned reviewer reads a case | Deny |
| AUTH-004 | Discipline reviewer requests Welfare case or Welfare evidence | Deny |
| AUTH-005 | Welfare officer requests Discipline case or Discipline evidence | Deny |
| AUTH-006 | Campus A reviewer changes URL/body campus ID to Campus B | Deny; server ignores caller-supplied tenant |
| AUTH-007 | Campus B account requests Campus A case by guessed opaque ID | Deny without confirming existence |
| AUTH-008 | Campus Admin or Super Admin without case duty reads narrative | Deny |
| AUTH-009 | Reporter attempts to decide their own report | Deny |
| AUTH-010 | Investigator attempts to decide same case without approved exception | Deny |
| AUTH-011 | Original decision-maker attempts to review their own appeal | Deny |
| AUTH-012 | Independent appeal reviewer with current assignment reads appeal scope | Allow only appeal-authorized fields |
| AUTH-013 | Inactive account reuses previously valid JWT | Deny |
| AUTH-014 | User's campus or role changes while token remains valid | New request uses current DB account state; stale scope denied |
| AUTH-015 | Request omits tenant context | Deny |
| AUTH-016 | Caller supplies actorId, approvedBy, status, finding, or decision fields in create DTO | Reject unknown/forbidden fields; never trust caller identity or lifecycle |
| AUTH-017 | Caller requests page size above configured maximum or manipulates cursor | Reject or clamp per documented contract; never broaden scope |
| AUTH-018 | Repeated denied requests attempt ID enumeration | Rate limit and avoid existence disclosure |

#### 3. Grant and assignment lifecycle tests

| Test ID | Scenario | Expected result |
|---|---|---|
| GRANT-001 | User requests own duty grant and attempts self-approval | Approval denied |
| GRANT-002 | Approver attempts to grant capabilities beyond their delegation | Denied |
| GRANT-003 | Grant approved but effectiveFrom is in the future | No access before effective time |
| GRANT-004 | Grant expires while user session remains active | Next request denied |
| GRANT-005 | Grant is revoked while session remains active | Next request denied immediately |
| GRANT-006 | Grant is suspended | Reads and writes denied |
| GRANT-007 | Grant renewal requested after expiry | Requires a new approval and effective period |
| GRANT-008 | Assignment is ended/reassigned | Former assignee loses access; new assignee gains only approved scope |
| GRANT-009 | Assignment exists but matching domain duty grant is absent | Deny |
| GRANT-010 | Duty grant exists but case assignment is absent | Case-level access denied |
| GRANT-011 | Assignment has future start or past end time | Deny outside effective interval |
| GRANT-012 | User is a case subject, reporter, or declared conflicted participant | Deny conflicting duties unless separately approved exception exists |
| GRANT-013 | Concurrent revoke and sensitive read occur | Define and test a transaction/authorization ordering; after revocation commits, subsequent requests deny |
| GRANT-014 | Revocation is attempted by unauthorized actor | Deny and log governance event without case narrative |

#### 4. Evidence security tests

- EVID-001: assigned reviewer with matching evidence capability can retrieve permitted evidence.
- EVID-002: assigned reviewer without evidence capability cannot retrieve content.
- EVID-003: unassigned reviewer cannot retrieve content even with a guessed evidence ID.
- EVID-004: Discipline evidence route cannot retrieve Welfare object keys and vice versa.
- EVID-005: Campus B user cannot retrieve Campus A evidence.
- EVID-006: expired/revoked grant blocks a previously issued download URL or token at retrieval time; if proxy streaming is used, authorization is checked before bytes are returned.
- EVID-007: pending, quarantined, rejected, or malware-positive objects cannot be downloaded.
- EVID-008: object keys and signed URLs never appear in API list responses, audit events, error bodies, or browser-visible permanent state.
- EVID-009: MIME type, extension, actual content, byte size, and hash are verified server-side; client declarations are not trusted.
- EVID-010: evidence access event is committed before content delivery; if logging fails, fail closed.
- EVID-011: storage bucket/object ACL does not permit public or cross-domain reads.
- EVID-012: abandoned upload intents cannot be used after expiry or assignment revocation.

#### 5. Guardian/student disclosure tests — blocked until policy approval

Do not create guardian/student disclosure endpoints yet. When approved, require tests that prove:
- an ordinary GuardianStudent link alone does not authorize confidential case disclosure;
- the relationship is current, verified, campus-consistent, and within approved legal authority scope;
- multiple guardians, disputed links, expired authority, and restricted welfare cases are handled explicitly;
- a guardian cannot see another student's statement, identifying details, or evidence;
- a student/guardian sees only the approved disclosure DTO and never internal reviewer notes, reporter identity, witness material, or restricted safeguarding details;
- access is revoked when authority or relationship status changes;
- every disclosure is auditable with recipient, scope, authority basis, actor, and timestamp without copying narrative into general audit.

Until these policies are approved, the expected test for every proposed disclosure route is **route absent / not registered**.

#### 6. PostgreSQL RLS and tenant-integrity tests

Run against the same PostgreSQL version and transaction/query patterns intended for production, but only in disposable CI:
- RLS is both enabled and forced on every confidential table.
- A query without transaction-local tenant context returns no rows and cannot write.
- Campus A context cannot select, insert, update, or delete Campus B rows.
- Child rows with Campus A and a Campus B parent are rejected by composite foreign keys.
- Nested relation includes, aggregate counts, relation filters, exports, and evidence metadata obey the same tenant boundary.
- A pooled connection reused after Campus A request cannot leak Campus A context into the next Campus B request; transaction-local settings reset at transaction end.
- Application service role cannot bypass RLS for ordinary case reads; any narrowly privileged migration/maintenance path is separately controlled and tested.
- Cross-domain repositories cannot join or enumerate the other domain's records.
- RLS policies deny when tenant context is empty, malformed, or not a valid campus identifier.

#### 7. Audit, privacy, and error-leakage tests

For every allow and deny test, inspect HTTP response, server logs, traces, metrics labels, exception messages, general audit feed, and exports:
- No statement text, welfare note, evidence filename/key, student name, guardian detail, or decision rationale appears outside its authorized field scope.
- General audit events contain only approved governance metadata and opaque references.
- Confidential access log captures actor, target opaque ID, action/field group, purpose, result, and timestamp; no copied request body or narrative.
- Failed access attempts are logged without revealing whether a guessed case exists to the caller.
- Responses use `Cache-Control: no-store` and are not stored in shared CDN/browser caches.
- Search indexing, analytics, error-reporting, and client telemetry do not ingest sensitive content.
- Exports use the same authorization query and field allowlist as interactive reads; no broader export privilege by accident.
- Audit/event rows cannot be updated or deleted by ordinary application roles; corrections append new events.

#### 8. Concurrency and state-transition tests

Use barriers/latches to make races deterministic rather than relying on timing sleeps:
- Two reviewers concurrently accept one assignment: only one valid acceptance.
- Revoke a grant while a reviewer attempts a transition: one serializable ordering, with no successful action after revocation has committed.
- Two decision requests on the same case/version: one succeeds; the stale request receives conflict.
- Appeal creation races case closure: behavior follows approved lifecycle and produces one consistent state.
- Evidence download races assignment end: no new download begins after access revocation is committed.
- Two different cases can progress concurrently without cross-case lock contention or tenant leakage.

#### 9. Test implementation layers and release gates

**Unit tests**
- Capability evaluator, domain isolation, conflict checks, lifecycle transition validator, field allowlist, guardian-authority evaluator (only after policy approval).

**API integration tests**
- Authenticated requests with real NestJS guards/services, synthetic JWTs, disposable PostgreSQL, RLS active, and real Prisma query shapes.

**Storage integration tests**
- Private test bucket, upload intent expiry, quarantine, malware fixture, retrieval authorization, revoked-token behavior.

**Browser end-to-end tests**
- Role-specific navigation, no links to unauthorized domains, no sensitive content flash during loading/switching, safe error/empty states, session changes, responsive layouts.

**Release gates**
1. All unit and integration tests pass on the exact PR head.
2. RLS tests run with a non-owner application database role and prove tenant isolation.
3. Storage tests prove private-by-default and revocation behavior.
4. Browser tests cover each approved role and mobile/desktop layouts.
5. Security review inspects DTOs, queries, logs, exports, and object-store policies.
6. No production migration or deployment occurs until explicitly approved.

**Test implementation boundary:** these cases must not be represented as passing until actual executable tests exist and have been run. No sensitive endpoints or schema should be implemented solely to make this test plan executable before policy approval.


### Existing automated test infrastructure and safe execution strategy (2026-11-20)

#### Repository findings (read from this branch)

The repository already defines these root/workspace commands:

- `npm run test` delegates to `apps/api` Jest.
- `npm run typecheck` runs workspace typechecks.
- `npm run build` builds the shared package, API, and web app.
- `npm run db:push` uses `scripts/db/push-safe.mjs`; it explicitly blocks schema push when `NODE_ENV=production` unless an override is set.
- `npm run db:seed` uses `scripts/db/seed-safe.mjs`; it blocks demo seeding when `NODE_ENV=production`.
- API Jest config is embedded in `apps/api/package.json`: tests are `*.spec.ts` under API `src`, using Jest and ts-jest.
- Web workspace currently defines typecheck/build scripts but no browser-test script in its package manifest.

The existing GitHub Actions workflow `.github/workflows/ci.yml` has two jobs:

1. **verify** — Node 22, `npm ci`, non-blocking full npm audit report, blocking high/critical production dependency audit, shared build, workspace typecheck, API Jest tests, and production builds.
2. **browser-and-feature-integration** — depends on verify; provisions an ephemeral PostgreSQL 17 service named `ilearn_test`; pushes schema and applies existing SQL guards; seeds synthetic demo tenants; creates a non-superuser, `NOBYPASSRLS` runtime role named `aass_app`; applies RLS; verifies Admissions RLS; starts API and web production builds locally; runs Chrome route/modal/overflow checks and existing feature matrices for Elections, Tasks, Attendance, Admissions, Finance, Academic/Grading, Faith Formation, Family Communications, User/Profile Security, and Network/Tenancy. It reseeds and reapplies RLS between feature suites and attempts a final clean seed in an `always()` step.

The existing RLS application script applies `scripts/db/001-rls.sql` and `scripts/db/002-indexes.sql` sequentially with `ON_ERROR_STOP=1`. Its `--dry-run` mode is a preview only. The Admissions RLS probe explicitly checks that its runtime role is neither superuser nor `BYPASSRLS`, and uses rolled-back fixtures for denial measurements.

#### Important workflow trigger detail

The current workflow runs on pushes to all branches, but its `pull_request` trigger is filtered to PRs targeting `main`. PR #33 currently targets `fix/tenant-scope-campus-directory-2026-11-19`, not `main`. Therefore, do not assume a pull-request event will run for this PR; branch pushes should still match the push trigger. If PR-targeted checks are desired for non-main base branches, update the workflow trigger deliberately in a separate reviewed change.

#### Recommended safe test environment for Discipline and Student Welfare

Use the existing ephemeral GitHub Actions PostgreSQL service as the default integration environment. Do not point these tests at production Neon, the existing QA Neon branch, a developer's shared database, or any database containing real student records.

When policy approvals and implementation exist, add a dedicated, clearly named confidential-workflow suite to the integration job:

1. Start from a newly provisioned disposable PostgreSQL service for that workflow run.
2. Install dependencies from the committed lockfile with `npm ci`; never run unpinned global tooling.
3. Apply the Prisma schema to this disposable database only, then apply all relevant SQL migrations and RLS policies in documented order.
4. Create the runtime role as a non-owner, non-superuser, `NOBYPASSRLS` role. Run API integration tests using that role, not the schema owner.
5. Seed only synthetic users, campuses, guardians, cases, and unique secret-marker strings. Do not copy production/QA rows or uploaded evidence.
6. Use an isolated temporary upload directory or private test object-store namespace. Set CI-only signing/JWT secrets; use mock payments and external notification providers disabled.
7. Run the domain-specific Jest/API suite and direct PostgreSQL RLS denial probes. Verify both positive and negative access cases, including unassigned, revoked, expired, cross-campus, cross-domain, conflict-of-interest, and field-level restrictions.
8. Keep evidence and logs free of case narratives; upload only redacted test reports and screenshots. Retain artifacts briefly.
9. Recreate or drop the database at job end. No shared Neon branch, production deployment, or persistent student record is needed.

Do not add the new suite as a placeholder command before executable tests exist. Once implemented, use an explicit command such as `node scripts/verify/confidential-workflows.mjs` only if that script is actually created and reviewed. Otherwise, place service-level cases in Jest and database denial probes in a real checked-in verifier, and wire only those real paths into CI.

#### Current limitations and release interpretation

- This inspection verifies repository configuration and script contents, not that the workflow currently passes.
- The CI integration job provisions its own PostgreSQL service; it does not require the local developer's database or Neon.
- Existing scripts include destructive-capable schema push and demo seed commands. Their production guards are useful but do not make them safe for a shared QA database. Run them only against a disposable database whose connection target has been positively checked.
- The current local execution environment still has no repository checkout or installed project dependencies, so these commands have not been run here.
- No new database, CI workflow, confidential schema, endpoint, evidence bucket, or production setting was created or changed by this inspection.


### Reusable verifier patterns from the current codebase (2026-11-20)

Reviewed the checked-in source of:
- `scripts/verify/admissions.mjs`
- `scripts/verify/user-profile-security.mjs`
- `scripts/verify/network-tenancy.mjs`
- `scripts/verify/admissions-rls.mjs`
- `scripts/verify/elections.mjs`
- API Jest configuration in `apps/api/package.json`

This section records observed patterns and the recommended adaptations. It does not claim these suites were executed in this review.

#### 1. Patterns worth reusing

**HTTP integration harness**
- The Admissions, User/Profile Security, and Network/Tenancy scripts use Node's built-in `fetch`, a shared API base URL, optional Bearer token, JSON request bodies, response parsing, and a small `check` / `expectStatus` assertion helper.
- Each script authenticates seeded role accounts through `POST /auth/login` and then tests the actual mounted API.
- Failed prerequisite assertions stop dependent checks instead of letting later failures masquerade as independent results.
- This is a good fit for confidential workflow API tests once routes exist. Extract a shared helper only if it reduces duplication without hiding the request, actor, or expected authorization scope in each test.

**Tenant boundary testing**
- Admissions proves two independent campus identities can read their own queues and that one campus cannot update another campus's admission window; the foreign mutation expects a not-found response.
- Network/Tenancy proves campus administrators and students cannot access network-only summaries, and exercises organization/campus management boundaries.
- User/Profile Security verifies directory results are restricted to the administrator's own campus and checks that ordinary faculty cannot enumerate user accounts.
- Reuse the principle: establish that each test actor can authenticate and access its own allowed scope first, then make the cross-campus/cross-domain denial assertion. A denial alone is not proof of RLS if the actor was never authorized to perform the corresponding same-campus action.

**Role and session freshness**
- User/Profile Security exercises seeded accounts across network, campus-admin, registrar, faculty, and student contexts. It includes account lifecycle and session-generation coverage.
- This is a useful starting point for inactive-account and stale-session tests. Confidential duty-grant revocation/expiry must additionally be checked against current database state on each protected request; role-only session tests do not prove assignment or grant freshness.

**Direct RLS denial probe**
- `scripts/verify/admissions-rls.mjs` is the strongest reusable database-level pattern: it checks that the runtime role exists and is neither superuser nor `BYPASSRLS`, confirms RLS is enabled and forced, then measures actual row visibility/denial as the restricted role.
- It uses an owner connection for fixture setup/inspection and a restricted application connection for the measured access. Its fixtures are enclosed in a transaction that rolls back.
- Adapt this two-connection, non-owner verification pattern for each confidential table family. The probe must fail closed if the runtime role can bypass RLS or if any expected table is missing.

#### 2. Patterns not to copy without changes

- The HTTP feature verifiers mutate seeded data and depend on the CI workflow's reseed step for cleanup. They do not wrap their HTTP mutations in a rollback transaction. Do not use that cleanup assumption for confidential data tests if the same workflow later gains additional suites or parallel execution.
- `scripts/verify/elections.mjs` explicitly describes itself as destructive and leaves database state mutated. It is not a suitable template for confidential case tests.
- Admissions tests public intake, application draft tokens, and document checklists. Those anonymous/public token flows are not authorization precedents for confidential welfare or discipline records.
- Existing 403 and 404 expectations are endpoint-specific. For confidential case reads, choose one consistent non-enumerating response contract and test that guessed existing and nonexistent IDs are indistinguishable where the approved API design requires it.
- Existing role checks do not prove domain grants, case assignment, conflict-of-interest, field classification, or guardian authority. Those must be first-class fixtures and assertions, not inferred from `Role`.
- The Admissions RLS probe currently hardcodes a Windows `psql` default but supports environment overrides. New CI probes should use the portable `apply-rls.mjs` discovery convention or a clearly configured `PSQL` path, not inherit the hardcoded default.

#### 3. Proposed implementation layout after policy approval

Prefer separate, explicit test layers:

1. **Jest unit tests** in the future Discipline and Student Welfare service modules:
   - capability and domain evaluator;
   - grant effective-time and revocation evaluator;
   - assignment and conflict-of-interest evaluator;
   - field-level response mapper;
   - lifecycle transition validator.
2. **HTTP integration verifier** in a dedicated future script such as `scripts/verify/confidential-workflows.mjs`:
   - reuse the small `fetch` / Bearer-token / response assertion pattern;
   - authenticate distinct synthetic users;
   - pair each denial with a valid same-scope positive control;
   - check response fields and secret-marker absence, not only status codes;
   - keep discipline and welfare test sections separate.
3. **Direct RLS verifier** in a dedicated future script:
   - use disposable PostgreSQL and a restricted `NOBYPASSRLS` runtime role;
   - inspect table RLS flags as owner;
   - insert synthetic rows in a rollback transaction;
   - measure select/insert/update/delete denials as runtime role with missing, Campus A, and Campus B tenant settings;
   - test parent-child campus mismatch and relation/query shapes.
4. **Storage verifier** only after the approved private evidence store exists:
   - private test namespace, synthetic files, quarantine fixtures, short expiry, authorization checked at retrieval, and cleanup even after failure.

Use deterministic synthetic identifiers where practical. If random suffixes are needed, print the run identifier and ensure cleanup is scoped to that run only. Do not include sensitive case text in test output; use synthetic marker strings solely to detect unintended leakage.

#### 4. Required harness hardening before confidential tests are wired into CI

- Add a startup guard that refuses to run unless an explicit CI/test mode and an expected disposable database identity are present. Do not rely only on `NODE_ENV !== production`.
- Verify the connection target (host, database, and runtime role) before any fixture write. Abort if it resembles either production or shared QA.
- Use a unique run namespace and a cleanup/finally path; prefer transaction rollback for direct SQL probes. For HTTP suites that cannot share a transaction, run against a newly created database/service per workflow job and destroy the entire service after the job.
- Keep the owner credential limited to schema/fixture setup and cleanup. Run API requests using the same non-owner, non-superuser, `NOBYPASSRLS` role used by the app.
- Do not run two suites that mutate the same seeded identities concurrently. Keep explicit CI job dependencies or give each suite a separate database.
- Redact response bodies, authorization headers, tokens, file URLs, and any student-related data from failure output. The current helper's generic raw-body fallback is convenient for existing feature tests but should be narrowed for confidential workflows.
- Make each check name identify actor, domain, resource scope, action, and expected outcome; count pass/fail and exit non-zero on any failure.
- Add a CI step only after the verifier and fixtures are committed and reviewed. Do not add a green placeholder or a test command that does not exist.

#### 5. Immediate next implementation gate

No confidential feature policy has yet been approved. Therefore the safe next work is still documentation/review only. Before writing executable fixtures, obtain decisions on appointment authority, grant capabilities and expiry, assignment rules, separation of duties, emergency access, evidence handling, audit retention, and guardian/student disclosure. Then implement the test harness and security tests alongside—not after—the corresponding service/API work, so no confidential endpoint ships without its negative tests.


### Confidential Discipline and Student Welfare — school policy decision specification (2026-11-20)

**Purpose:** collect explicit institutional decisions before implementation. This is a review worksheet, not a policy adoption, legal opinion, or authorization to expose confidential records. No default below is active until approved by the school's authorized governing officer.

#### Decision register

| ID | Decision requiring approval | Options to resolve | Minimum evidence of approval |
|---|---|---|---|
| POL-01 | Appointing authority for confidential duty grants | Campus principal; campus admin under delegated authority; central/network authority; dual approval | Named office/role, delegation source, scope and effective date |
| POL-02 | Who may hold each duty | Separate eligibility lists for discipline intake/review/decision/appeal and welfare intake/triage/support/closure | Approved eligibility criteria and prohibited combinations |
| POL-03 | Grant approval and duration | Single approver or dual control; fixed term; annual review; event-based expiry | Approver matrix, maximum duration, review cadence and renewal process |
| POL-04 | Case assignment | Central queue; campus queue; named assignment; acceptance required; reassignment authority | Assignment rules, workload/coverage rules, and reassignment reasons |
| POL-05 | Separation of duties | Separate intake, investigation/support, decision, appeal; narrowly defined exception process | Mandatory separation matrix and documented exception authority |
| POL-06 | Conflict of interest | Self/relative/close relationship/complainant/witness/subject; declaration and recusal process | Conflict definitions, declaration timing, alternate assignment path |
| POL-07 | Emergency access | No break-glass; limited emergency access; dual authorization; post-event review | Qualifying emergency, permitted fields/actions, expiry, approvers, review deadline |
| POL-08 | Evidence handling | Allowed file types/sizes; upload roles; malware scanning; retention; legal hold; export | Approved evidence schedule, storage owner, access and destruction authority |
| POL-09 | Audit governance | Who can view access logs; retention period; export approval; immutable storage | Named audit custodian, access matrix, retention and review cadence |
| POL-10 | Student disclosure | Whether a student can view a case, statement, outcome, support plan, or appeal | Age/capacity rules, disclosure fields, exceptions and review process |
| POL-11 | Guardian disclosure | Which verified guardians may receive which fields and when | Legal authority verification, consent/notice rules, dispute and expiry handling |
| POL-12 | Notifications and escalation | Which events may notify whom; approved channels; urgent escalation | Recipient matrix, message templates, delivery controls, quiet/confidential exceptions |
| POL-13 | Retention and closure | Retention by domain/record class; archive; deletion; legal hold; correction | Approved schedule, trigger dates, legal-hold process and accountable owner |
| POL-14 | Appeals and corrections | Eligible appellant, time window, independent reviewer, correction vs appeal | Standing, deadlines, review authority and allowed remedies |
| POL-15 | Reporting and analytics | Aggregate-only reporting; minimum cohort sizes; exclusions | Approved metrics, de-identification thresholds, export controls |

#### Non-negotiable safeguards regardless of selected options

1. Discipline and Student Welfare remain separate confidential domains. A permission in one domain never grants access to the other.
2. Allegations are not findings. Discipline outcomes require an authorized decision and an auditable reason.
3. Welfare notes and plans must not inherit discipline labels, sanctions, or conduct conclusions.
4. Campus scope is derived from the authenticated account and database tenant context, never from a client-supplied campus identifier.
5. Access is checked against current database grants and assignments at request time; role labels or stale JWT claims alone are insufficient.
6. No self-approval, self-assignment, or conflicted review unless a formally approved exception explicitly allows it and records the reason.
7. Emergency access, if approved, is time-limited, purpose-bound, field-limited, logged, and subject to prompt independent review.
8. Guardian-child linkage alone is not proof of legal authority to receive confidential case information. Disputed, expired, or restricted relationships fail closed.
9. No case narratives, evidence keys, student names, or guardian details in general audit metadata, analytics, notification previews, or ordinary application logs.
10. No automatic effect on grades, attendance, enrollment, finance, discipline sanctions, or student status.
11. Evidence is private by default; every upload and download is authorized independently, logged, and revocable.
12. Corrections append a new event; ordinary users cannot erase case history or access logs.

#### Required approval record

For each POL-ID, record:
- decision and selected option(s);
- approving office and named approver;
- authority/delegation reference;
- campuses and domains covered;
- effective date, review date, and expiry if applicable;
- consultation/review evidence;
- version identifier and superseded decision, if any.

A verbal instruction or an undocumented chat response is not sufficient for a high-impact access or disclosure policy. The school should retain its signed or otherwise formally approved policy record in its designated governance repository. The engineering document may record a reference and summary, not serve as the legal source of truth.

#### Implementation gates mapped to decisions

- **Before schema/API:** POL-01 through POL-07, POL-13 and POL-14 must be resolved sufficiently to define identities, grants, assignments, lifecycle, and audit.
- **Before evidence upload/download:** POL-08 and POL-09 must define file handling, retention, legal hold, access logging, and audit oversight.
- **Before student/guardian portal or disclosure:** POL-10 and POL-11 must be approved; POL-12 must be approved before any case-related notification.
- **Before analytics/export:** POL-09 and POL-15 must be approved.
- **Before production migration or rollout:** all applicable decisions must have formal approval, test evidence on the exact release commit, security review, rollback plan, and separate explicit release authorization.

#### Current disposition

All POL-01 through POL-15 are **PENDING SCHOOL APPROVAL**. The previously selected combined scope (Discipline plus Student Welfare) authorizes planning these as two separate workflows only. It does not approve any reviewer role, grant, assignment, emergency access, evidence policy, notification, retention period, guardian disclosure, student disclosure, appeal deadline, or analytics access.

Until the applicable decisions are approved, the expected implementation is no confidential case schema, endpoint, upload route, notification, portal disclosure, or case action. Continue with read-only repository inspection and policy documentation only.


### Implementation-readiness review — current branch snapshot (2026-11-20)

This is a repository-source and GitHub-status review, not a runtime test or security certification.

#### Readiness summary

| Area | Readiness | Evidence / next gate |
|---|---|---|
| Existing role portals and core workflows | **Continue with scoped improvements** | Existing API modules, UI routes, Jest tests and feature verifiers are present; each change still needs exact-head CI and preview validation. |
| CI build/typecheck/API test foundation | **Configured; current result unverified** | Root scripts expose build, typecheck, and API test; CI workflow runs them. No workflow run was returned for the reviewed head. |
| Disposable integration database | **Configured; current result unverified** | CI provisions PostgreSQL 17, seeds synthetic fixtures, creates aass_app with NOBYPASSRLS, applies tenant RLS, then runs API/browser verifiers. |
| Existing tenant RLS | **Established for listed tables; review required for every new table** | scripts/db/001-rls.sql uses an explicit table allowlist and ENABLE + FORCE ROW LEVEL SECURITY. Any new tenant table must be added with an appropriate policy and direct denial probe. |
| Discipline workflow | **Blocked pending policy approval** | No dedicated Discipline case domain, duty grant, assignment, or evidence model exists in the inspected Prisma schema. |
| Student Welfare workflow | **Blocked pending policy approval** | No dedicated Welfare case domain, duty grant, assignment, or evidence model exists in the inspected Prisma schema. |
| Student/guardian confidential disclosure | **Blocked pending policy approval** | Existing GuardianStudent linkage and profile access are not sufficient proof of authority for confidential case disclosure. |
| Confidential evidence storage | **Blocked pending architecture and policy approval** | Existing MediaAsset kinds and generic media routes are designed for other use cases; do not reuse them for case evidence. |
| Notifications for confidential cases | **Blocked pending recipient/disclosure policy** | Do not create notifications or previews that may reveal case existence or narrative. |
| Production release | **Not ready / not authorized** | Exact-head checks are not green; Vercel status contexts report build-rate-limit failures; no production approval has been given. |

#### Source facts checked

- Root package.json provides npm run build, npm run typecheck, and npm run test; API Jest tests are configured under apps/api.
- apps/web/package.json defines typecheck and build but no dedicated browser-test script. Browser checks are orchestrated by repository scripts in CI.
- .github/workflows/ci.yml runs on pushes to all branches, but its pull_request filter only includes PRs targeting main. PR #33 targets fix/tenant-scope-campus-directory-2026-11-19; its branch push should trigger the push workflow, but a PR event targeting this base branch is not covered by that filter.
- The integration job provisions PostgreSQL 17 as an ephemeral service, uses synthetic seed data, creates aass_app as NOSUPERUSER and NOBYPASSRLS, applies the shared RLS script, and runs the existing verifier/browser matrix.
- The Prisma Role enum currently contains 11 canonical roles. No dedicated Discipline Reviewer or Student Welfare Officer role or confidential duty-grant model was found in the inspected schema.
- The RLS SQL script enumerates tenant tables explicitly. Adding a Prisma model alone would not establish RLS protection.
- GitHub comparison reports the feature branch 591 commits ahead and 0 behind its current base at this snapshot. The PR metadata nevertheless reports mergeable: false; this status must be refreshed and diagnosed before any merge decision. Do not assume the comparison alone proves the PR is mergeable.
- The reviewed head's combined status contains two failing Vercel contexts whose target indicates the Hobby build-rate limit. This is an infrastructure/quota block, not a successful build and not proof of a source-code failure.
- No pull-request workflow run was returned for the reviewed head SHA 691d17fdc8b8fef85c136c361ed4b8094506ea83.

#### Safe work that can continue now

1. Improve existing, non-confidential workflows with focused changes and tests, preserving current role and tenant boundaries.
2. Add or strengthen tests for existing modules using disposable CI PostgreSQL and synthetic data.
3. Review the CI PR-target filter as a separate change; if the project intends PR checks for non-main base branches, broaden the filter deliberately and avoid duplicate push/PR runs through a documented concurrency strategy.
4. Refresh PR mergeability and inspect any reported conflict or branch protection condition before proposing merge.
5. Keep a release checklist tied to the exact commit SHA: CI, preview build, authenticated workflows, tenant/RLS probes, browser checks, migration review, rollback plan, and explicit release approval.

#### Explicitly blocked work

Until the applicable POL-01 through POL-15 decisions are formally approved, do not add confidential case Prisma models, SQL migrations, RLS policies, endpoints, duty grants, case assignment, evidence upload/download, student/guardian disclosure, notifications, analytics, or case UI. Do not add fake placeholder tests to make the CI matrix appear complete.

#### Verification interpretation

This review fetched and inspected repository manifests, CI workflow, Prisma schema, and RLS SQL, and checked GitHub commit status, workflow-run lookup, and branch comparison. It did not run npm, Jest, Prisma, PostgreSQL, browser tests, or a Vercel build. The source review must not be reported as passing tests.


### Security audit finding and remediation — profile photo asset binding (2026-11-20)

**Finding:** Profile self-service and official profile updates accepted a photoAssetId without confirming the referenced MediaAsset was an AVATAR from the same campus. Profile serialization minted a signed media URL directly from the stored ID. This bypassed the media controller's normal assertVisible check at URL-mint time, creating a path to expose non-avatar coursework media through a profile-photo URL if its asset ID was supplied.

**Fix committed:**
- ProfilesService now validates non-null photo asset IDs inside the active campus tenant transaction.
- The referenced media row must match the current campus and kind = AVATAR.
- Self-service changes must also reference an avatar uploaded by the authenticated account.
- Official profile edits may select a same-campus AVATAR asset, but cannot attach coursework or other media kinds.
- Campus-less network accounts cannot bind a campus-owned avatar.
- Clearing a photo with null remains supported.

**Regression coverage added to** scripts/verify/user-profile-security.mjs:
- A student can set their own uploaded AVATAR.
- A student cannot bind a TASK_ATTACHMENT as their profile photo.
- A student cannot bind an AVATAR from another campus.
- An official profile editor cannot bind a TASK_ATTACHMENT.

**Verification status:** Source changes and verifier additions were fetched back from the feature branch and checked for the expected guards/assertions. The integration verifier, Jest, typecheck, and build have not been executed in this environment; this is not a passing test claim. The CI workflow will run on a branch push if GitHub provisions a runner. Production remains untouched.


### Security audit finding and remediation — coursework attachment ownership (2026-11-20)

**Finding:** The task submission service previously checked only that referenced MediaAsset IDs were visible inside the current campus. It did not require the TASK_SUBMISSION media kind or verify that the authenticated learner uploaded each file. A learner who obtained another same-campus asset ID could therefore reference an unrelated asset in a coursework submission.

A second gap existed at media URL minting: the media controller treated all staff roles as readers of all coursework media, while the Tasks module itself permits only the assigned faculty member and campus/network oversight to read a task board.

**Fix committed:**
- Task submission and answer-file validation now requires every referenced asset to be both kind TASK_SUBMISSION and uploaded by the authenticated submitting account.
- Signed media URL authorization now allows the uploader, the faculty member assigned to the linked task, and the same SUPER_ADMIN/CAMPUS_ADMIN oversight roles used by the Tasks module.
- Faculty ownership is checked through the actual TaskSubmission attachment or TaskAnswer file reference; campus RLS remains active in the same transaction.
- Other staff roles no longer receive broad access to coursework files merely because they belong to the same campus.
- Existing campus-wide visibility for AVATAR, CANDIDATE_PHOTO and ELECTION_BANNER is unchanged.

**Regression coverage added:**
- Reject an AVATAR as a coursework attachment.
- Reject another learner's TASK_SUBMISSION upload.
- Permit the learner/uploader to retrieve their own file.
- Permit the faculty member assigned to the task to retrieve the linked file.
- Deny a different teacher in the same campus and a registrar without task-review authority.
- Preserve campus-admin oversight access.

**Verification status:** The changed service, controller, and verifier files were fetched back and checked. CI has not executed the new assertions. This environment did not run Jest, typecheck, Prisma, PostgreSQL or browser checks. The test script itself is a destructive integration matrix and must run only in the disposable seeded CI database; do not run it against production or the shared QA database.


**Additional coursework upload rule:** TASK_SUBMISSION uploads are now accepted only from the submitting STUDENT account. Staff cannot upload a file under the learner-submission media kind; a separately designed teacher-recorded/paper-submission workflow would need its own explicit actor and audit semantics. The task verifier also checks that staff uploads using this learner-only kind are rejected.


### Security audit finding and remediation — audit CSV formula injection (2026-11-20)

**Finding:** The audit CSV builder correctly quoted commas, quotes and line breaks, but did not neutralize spreadsheet formula prefixes. User-controlled actor names and free-form audit metadata could therefore be interpreted as formulas by spreadsheet software when an authorized administrator opened an export.

**Fix committed:** Audit CSV cells now prefix formula-like values beginning with optional whitespace followed by =, +, - or @, matching the shared CSV safety helper. RFC 4180 quoting remains applied after neutralization.

**Regression tests added:** Formula prefixes, whitespace-prefixed formulas, quote/comma escaping, ordinary-value preservation, and a full export containing a formula-like actor name. These Jest tests are committed but have not been executed because CI runner provisioning is failing before job steps begin.


**Read-time defense added:** Profile reads now independently confirm the stored photo reference still resolves to a same-campus AVATAR before generating a signed URL. This also blocks legacy or previously corrupted references left in the database before the write-side validation was deployed. Network-scoped accounts without a campus do not receive a campus avatar reference or URL.


### Security audit finding and remediation — network-wide RLS write boundaries (2026-11-20)

**Finding:** The Announcement and AuditLog policies correctly allowed readers to see network-wide rows (campusId NULL) and campus rows in their own tenant. However, their original WITH CHECK clauses repeated the read predicate, so a campus-pinned database session could also insert a NULL-campus row. That contradicted the application contract: network-wide announcements and audit events must be written outside withTenant; tenant sessions may write only rows for their own campus.

**Fix committed:** Both policies retain the read rule but now use a stricter write check: a non-null campusId must equal the current tenant; a NULL campusId is accepted only when app.tenant_id is unset. This preserves legitimate network-wide writes while blocking a campus-scoped connection from creating globally visible rows.

**Regression coverage added:** scripts/verify/network-null-scope-rls.mjs uses the non-superuser, NOBYPASSRLS runtime role and a disposable CI database to prove:
- campus-scoped Announcement and AuditLog inserts succeed;
- campus-scoped attempts to insert NULL-campus rows fail;
- tenant-less network-wide inserts still succeed.

The verifier is now part of the CI integration job after tenant RLS setup. It has been committed but not executed yet because the current GitHub Actions runner jobs fail before any steps start.


### Security audit finding and remediation — admissions document route binding (2026-11-20)

**Finding:** The applicant-document download route accepted any correctly signed media token with a matching asset ID and campus. Because the same token format is used by the generic media route, a token for another media kind could be replayed on the admissions route. The generic media route also did not explicitly exclude APPLICANT_DOCUMENT assets.

**Fix committed:**
- Admissions downloads now require a live ApplicationDocument row linking the asset in the token's campus and require media kind APPLICANT_DOCUMENT before reading bytes.
- Generic media signed-URL creation and serving now reject APPLICANT_DOCUMENT assets; admissions files must use the dedicated record-bound route.
- Existing short-lived signed-token behavior is retained, but each route now enforces its own record type.

**Regression coverage added:** The Tasks integration verifier obtains a valid signed coursework-media URL and confirms its token cannot be replayed against the public admissions-document route. This test is committed but remains unexecuted pending a functioning CI runner.


### Security audit finding and remediation — deletion of linked coursework evidence (2026-11-20)

**Finding:** A media uploader (or a campus administrator) could delete a TASK_SUBMISSION asset after the task service had stored its ID in TaskSubmission.attachments or TaskAnswer.fileAssetIds. Those references are JSON/scalar arrays rather than foreign keys, so deleting the MediaAsset row and bytes could silently break a submitted learner's evidence.

**Fix committed:**
- Generic media deletion refuses APPLICANT_DOCUMENT assets; those are managed only through the admissions record-bound flow.
- TASK_SUBMISSION assets cannot be deleted while referenced by any task submission or answer, including by campus administrators.
- Media deletion locks the asset row before checking references and deleting it.
- Task submission/autosave locks all referenced media rows in deterministic ID order, validates kind/uploader/campus, then records the references in the same transaction. This serializes deletion against attachment creation and avoids check-then-delete races.
- Unreferenced uploads remain deletable by their owner.

**Regression coverage added:** The Tasks verifier checks that an unused upload can be deleted, but both the uploader and campus administrator receive 409 when attempting to delete a file already attached to submitted coursework. These tests are committed but have not run because CI runner provisioning is failing before job steps begin.


### Security audit finding and remediation — cross-campus staff badge resolution (2026-11-21)

**Finding:** Attendance badge resolution looked up staff by globally unique `User.employeeNo` without a campus predicate. The `User` table has no row-level security policy, so a staff badge from another campus could resolve while a scanner was operating inside the current campus tenant. The scan could then create a `StaffAttendance` row for the foreign user's ID but stamped with the scanning campus, corrupting attendance ownership and hiding the row from the employee's actual campus.

**Fix committed:**
- Staff badge lookup now requires the employee account to belong to the active tenant campus, be active, and not be a STUDENT or PARENT account.
- Self-service staff scans apply the same campus, active-account and non-learner role checks.
- Student LRN resolution remains tenant-scoped through the Student table's existing RLS policy.

**Regression coverage added:** The attendance integration verifier creates a disposable FACULTY account in a second campus, attempts to scan that employee number in the first campus, expects UNKNOWN, verifies no foreign StaffAttendance row was created, and cleans up the fixture. The verifier has not executed; CI runner provisioning remains blocked before job steps.


### Admissions public declaration is draft-only (2026-11-21)

**Finding:** The public applicant declaration endpoint accepted either a draft token or a tracking code. Tracking codes remain valid after submission for read-only status access, but the declaration write did not check application status. A family could therefore use its post-submission tracking code to mutate an `ApplicationDocument` row and append a declaration event after the application had already been submitted or entered registrar processing.

**Fix committed:**
- Declaration now locks the parent `Application` row and re-checks that its status is `DRAFT` before reading or writing the requirement.
- The lock serializes declaration with submit; if submit wins first, the declaration returns HTTP 409. If declaration wins first, submit sees the committed declaration state.
- Tracking codes remain valid for their intended read-only status/claim operations; this change does not revoke them.

**Regression coverage added:** The admissions integration verifier submits a draft, uses its newly issued tracking code against the declaration endpoint, and expects HTTP 409. This scenario has been added but has not executed on the current head because CI runner provisioning is still blocked before job steps.


### Finance payment-reference input bound

- `CreatePaymentDto.reference` is limited to 120 characters, matching the bounded treatment of other operator-entered receipt metadata and preventing arbitrarily large client-supplied reference values from being persisted.
- `scripts/verify/finance.mjs` includes a negative integration case that submits a 121-character reference and expects HTTP 400 before any receipt is created.
- The verifier has not been executed in this environment; CI/runtime validation remains outstanding.


### Finance assessment creation concurrency

- Single-student and bulk assessment creation now serialize on a transaction-scoped PostgreSQL advisory lock keyed by campus, student, and academic year. The existing database uniqueness constraint remains the final invariant.
- Bulk runs acquire locks in stable student-ID order and re-check each student/year pair after acquiring the lock. Overlapping runs skip assessments created by the other transaction rather than surfacing a unique-constraint error or double-charging.
- The finance integration verifier now races two identical bulk requests and checks that each target assessment is created exactly once across both responses.
- This integration case is committed but has not been executed against the current PR head; exact-head CI and preview verification remain release gates.

- Manual registrar student creation now trims blank LRN input to `null` and translates the globally unique LRN constraint into a safe `409 Conflict`. This also handles a duplicate held by another campus, whose row is intentionally invisible under tenant RLS, without leaking a raw database error. Commit: `bc6af2054bc6ac4d001fa9d560551bebfc69d0e1`. This change has not yet been executed through CI or local tests.


### Academic section year tenant-boundary fix (2026-11-21)

**Finding:** The registrar section-creation route accepted an academicYearId without verifying that the referenced year belonged to the caller’s campus. PostgreSQL’s ordinary foreign key guarantees that the year exists, but does not guarantee that its campus matches the new section’s campus.

**Fix committed:**
- Section creation now resolves the requested academic year using both its ID and the active campus ID before inserting the section.
- A foreign-campus or nonexistent year is rejected as `404 Academic year not found`; no section is created.
- The academic integration verifier now logs in as the seeded second-campus administrator, obtains that campus’s real academic-year ID, and confirms that the first-campus registrar cannot use it to create a section.

**Validation status:** Source and verifier changes were fetched back from the feature branch and checked. The integration case has not run because GitHub Actions jobs continue to fail before any workflow steps start. No production schema or data was changed; no merge or deployment was performed.


### Academic integration verifier SQL harness repair (2026-11-21)

**Finding:** The academic/grading integration matrix called `sql()` and `checkEq()` for persisted gradebook audit and review-state assertions, but neither helper was defined in that script. The first such assertion would stop the matrix with a `ReferenceError` instead of validating the database state.

**Fix committed:** Added the same CI-provided `psql` execution pattern used by the attendance integration verifier, with connection settings supplied by the disposable CI PostgreSQL environment, explicit tenant context, quiet/tuples-only output, and a defined equality assertion helper. No new dependency or production database access was introduced.

**Validation status:** The updated verifier was fetched back and its helper definitions and call sites checked. It has not been executed locally or in CI; GitHub Actions still fails before workflow steps start. No merge or deployment was performed.

### Academic section/term year consistency (2026-11-21)

**Finding:** Teaching-load creation verified that the selected section, subject, and term each belonged to the active campus, but did not verify that the term belonged to the section's academic year. A same-campus term from a different year could therefore be attached to the section.

**Fix committed:**
- Teaching-load creation now compares the selected term's `academicYearId` with the selected section's `academicYearId` and rejects a mismatch with HTTP 400.
- The academic integration verifier creates an isolated second academic year and term, then confirms that a load cannot pair that term with a section from the active year. It still verifies that a valid same-year load can be created.

**Validation status:** Source and verifier changes are fetched back from the feature branch and checked. The integration scenario has not executed because GitHub Actions is failing before job steps start. No database schema or production data was changed; no merge or deployment was performed.

### SF10 school-year attendance scope (2026-11-21)
- Permanent-record attendance is now filtered by both the enrollment ID and that enrollment's academic-year start/end dates. This prevents malformed or out-of-year homeroom marks from being counted in the wrong SF10 school-year block.
- Added a regression assertion for the exact academic-year date bounds. The change is committed on the feature branch; local tests/build have not been run, and the latest exact-head GitHub Actions run failed before exposing any job steps (runner/step metadata unavailable), with the seeded integration/browser job skipped. This is not a passing verification result.

### Enrollment candidate academic-year ownership (2026-11-21)
- The registrar's "learners without an enrollment" query now validates a supplied academic-year ID against the current campus before searching local students. A foreign or unknown year returns 404 instead of incorrectly presenting all local learners as candidates.
- Added a regression test asserting the campus-scoped year lookup and that the student query is not executed for a foreign year.
- Tests/builds remain unverified locally; GitHub Actions currently reports infrastructure-level failure before exposing job steps, and the seeded integration/browser job is skipped.


### Faith and formation explicit learner/campus ownership (2026-11-21)

**Finding:** Several Faith/formation reads and writes relied on the tenant transaction's RLS context without also expressing the campus relationship in the Prisma query. This included sacrament and service-hour student lookups, event roster/retreat-attendance reads, retreat attendance submitted-student validation, and event/sacrament/service-log record lookups. The RLS context was an important protection, but the queries did not make the cross-record campus invariant explicit.

**Fix committed:** Faith queries now include the active campus on student lookups, sacrament and service-log records, formation-event lookups, roster reads, and retreat-attendance reads. Relationship reads additionally constrain the related student to the same campus. Submitted retreat-attendance student IDs are validated with both the ID set and active campus before any upsert.

**Validation status:** Updated controller source was fetched back and checked after each commit. Automated tests/builds have not run locally; exact-head CI verification remains outstanding because the current workflow run failed before job steps were exposed. No merge or production deployment was performed.


### Finance list/report campus relationship predicates (2026-11-21)

**Finding:** Several finance read paths filtered a campus-owned parent row but relied on row-level security alone for the related learner or child rows. In particular, fee-item listing did not express campus ownership in its predicate; assessment and payment lists did not explicitly constrain the related Student; pending-confirmation counts did not assert Student campus ownership; and finance section enrollment counts did not constrain the Enrollment and AcademicYear campus fields.

**Fix committed:** Added explicit active-campus predicates to fee-item, assessment, and payment listing queries; pending payment counts now require a campus-owned Student; finance section headcounts now require campus ownership on Enrollment, Student, Section, and AcademicYear. Existing campus scoping remains in place.

**Validation status:** Controller changes were fetched back and inspected. Local tests/builds have not been run. CI remains blocked before job steps; this change is not yet test-verified. No merge or production deployment was performed.


### Paginated finance history allocation owner projection (2026-11-21)

**Finding:** The paginated payment-history response filtered allocation rows by comparing the allocation's assessment student to the receipt student, but its Prisma nested select projected only the fee-item name. The filter therefore referenced a relationship field that was not selected, making valid allocation details vulnerable to being omitted (and potentially producing a type-check failure).

**Fix committed:** The paginated query now selects the related assessment's studentId alongside the fee-item name, matching the ownership predicate used when shaping the response. CSV and unpaginated history already selected the owner field.

**Validation status:** Updated query was fetched back and verified. No local tests/builds have been run; CI job execution remains blocked before steps. No merge or production deployment was performed.


### Finance payment-list allocation ownership filter (2026-11-21)

**Finding:** The unpaginated finance payment list included allocation details without filtering nested allocation rows to the receipt's campus and learner. Unlike the CSV and paginated history projections, it also mapped the nested rows without checking that the allocated assessment belonged to the receipt's student. Malformed legacy/cross-linked allocation rows could therefore appear in the wrong receipt breakdown.

**Fix committed:** The allocation include now constrains allocation campus and assessment/student campus; response mapping additionally keeps only allocations whose assessment studentId matches the payment studentId.

**Validation status:** Source fetched back and inspected. No local tests/builds have been run; CI job execution remains blocked before steps. No merge or production deployment was performed.


### Finance assessment receipt relationship ownership (2026-11-21)

**Finding:** The assessment list included related Payment rows using the Prisma relation from Payment.assessmentId, but did not verify that each payment's own studentId matched the parent Assessment.studentId. A malformed legacy relationship could therefore display another learner's receipt summary inside an assessment row.

**Fix committed:** The nested payment projection now requires the active campus and a campus-owned Student, selects payment.studentId, and filters the returned payment summaries against the parent assessment's studentId. This mirrors the receipt-to-allocation ownership checks in payment history.

**Validation status:** Source was fetched back and verified. No local tests/builds have been run; CI job execution remains blocked before steps. No merge or production deployment was performed.


### Finance receipt-to-assessment ownership in history views (2026-11-21)

**Finding:** Payment list, paginated history, and CSV history followed the optional Payment.assessmentId relation without independently checking that the linked Assessment belonged to the same learner as the receipt. A malformed legacy link could expose another learner's assessment ID or fee-line summary alongside a receipt.

**Fix committed:** These projections now fetch the assessment's campusId and studentId, constrain its fee-line query to campus-owned assessment relationships, and expose assessment details only when both campus and learner match the payment. The CSV emits no assessment ID for a mismatched relationship. Existing allocation ownership filtering remains in place.

**Validation status:** Updated source was fetched back and inspected. Local tests/builds have not been run; CI job steps have not executed. No merge or production deployment was performed.


### Finance bulk-assessment academic-year ownership (2026-11-21)

**Finding:** Bulk assessment preview and creation accepted an academicYearId but did not first verify that the referenced year belonged to the active campus. Campus-scoped enrollment queries would generally yield no candidates for a foreign year, but the endpoint could silently present a misleading empty preview/result rather than reject the invalid cross-campus reference explicitly.

**Fix committed:** The shared bulk-scope resolver now verifies the academic year with an explicit id-and-campus lookup before querying enrollments or existing assessments. Both preview and creation use this resolver, so a foreign or unknown year returns 404 and no bulk assessment writes begin.

**Validation status:** Controller source and documentation are being fetched back for verification. Local tests/builds have not been run; exact-head CI remains unverified. No merge or production deployment was performed.

**Regression coverage added:** The disposable finance integration verifier now asserts that both bulk preview and bulk creation reject an unknown academic-year ID with 404 before the existing valid-year concurrency/retry checks. This assertion is added to CI but has not yet executed.


### Finance bulk-assessment section/year relationship (2026-11-21)

**Finding:** The bulk-assessment resolver constrained enrollments to the selected academic year and constrained their related Section to the campus, but did not also require the Section itself to belong to that same academic year. If inconsistent legacy enrollment/section relationships existed, a bulk run could target students through a section whose configured year differed from the selected year.

**Fix committed:** Both SECTION and GRADE_LEVEL bulk scopes now require the related Section's `academicYearId` to equal the validated selected academic year, in addition to the existing campus, enrollment-year, learner, and status predicates.

**Validation status:** Controller source was fetched back and inspected. Local tests/builds have not been run; exact-head CI is not yet verified. No merge or production deployment was performed.


### Finance section-picker enrollment counts by academic year (2026-11-21)

**Finding:** The finance section picker filtered the Section rows by the requested academic year, but its separate active-enrollment groupBy counted every campus enrollment in every academic year. When a learner had historical and current enrollments, the displayed section headcount could therefore disagree with the selected-year scope and the bulk-preview candidate count.

**Fix committed:** When an academicYearId is supplied, the groupBy now constrains both the related Section.academicYearId and Enrollment.academicYear.id to that selected year, while retaining campus, student-campus, and ENROLLED status checks. Unfiltered section listings retain their existing all-year behavior.

**Validation status:** Updated controller source was fetched back and verified. Local tests/builds have not been run; latest exact-head CI failed before any job steps executed (jobs reported steps=null; integration job skipped). No merge or production deployment was performed.


### Finance aging report receipt-allocation ownership (2026-11-21)

**Finding:** The aging report reconciled confirmed legacy receipt credit by subtracting every campus-owned allocation attached to the receipt. It did not check that each allocated assessment belonged to the same learner as the receipt. A malformed cross-learner allocation could therefore consume the receipt's remaining credit and distort the learner's outstanding aging balance.

**Fix committed:** The aging calculation now uses the shared `ownedAllocationAmounts` helper, filtering allocation amounts by the receipt learner before calculating remaining credit. The dashboard and statement paths already use the same ownership rule. Existing unit coverage for the helper includes own-learner and foreign-learner allocations.

**Validation status:** Controller source was fetched back and verified, including both legacy-credit call sites. The shared helper's unit tests exist but have not been executed in this environment. No local tests/builds have been run; no merge or production deployment was performed.


### Finance assessment rejects inactive fee items (2026-11-21)

**Finding:** The assessment UI loads only active fee items, but the single and bulk assessment APIs previously validated submitted fee-item IDs by campus only. A caller could submit a known inactive fee-item ID directly and create a new charge from a deactivated item.

**Fix committed:** Both single-student and bulk assessment fee-item lookups now require `active: true` in addition to campus ownership. The existing count check rejects inactive or unknown items before assessment creation with the existing not-found response. Existing assessments remain unchanged; this affects only new assessment creation.

**Validation status:** Controller source was fetched back and both assessment queries were verified to include the active predicate. The finance integration verifier already covers fee-item deactivation and the active=false listing filter, but does not yet exercise the inactive-item assessment rejection. Local tests/builds have not been run; no merge or production deployment was performed.


### Excuse review decision concurrency guard (2026-11-21)

**Finding:** `ExcusesService.decide` previously read a PENDING excuse letter and later updated its status without locking the row. Two reviewers could concurrently read PENDING, apply conflicting decisions, and leave attendance side effects inconsistent with the final stored verdict.

**Fix committed:** The decision transaction now takes a campus-scoped `FOR UPDATE` row lock on the excuse letter before reading and validating its current status. Competing decisions serialize; the second reviewer observes the first committed verdict and is rejected by the existing pending-only state machine. A service regression test asserts that the row lock is acquired before the decision read.

**Validation status:** Service and test source were committed and will be fetched back for verification. Local tests/builds have not been run. No merge or production deployment was performed.


**Additional excuse submission concurrency guard:** The pending-duplicate check was also a check-then-insert race: simultaneous submissions for the same student/date could both see no pending letter. The submit transaction now locks the campus-owned Student row before checking for a duplicate and creating the letter. This serializes submissions for that student without introducing an unreviewed schema migration. A service regression test asserts the student row lock.


### Excuse queue pending-first pagination (2026-11-21)

**Finding:** The excuse list fetched the newest `take` rows ordered only by `createdAt`, then moved PENDING rows to the top in JavaScript. Because pagination happened first, older pending letters could be omitted whenever newer decided letters filled the page.

**Fix committed:** The database query now orders by `status ASC` then `createdAt DESC` before applying `take`. The Prisma enum order is explicitly `PENDING`, `APPROVED`, `REJECTED`, matching the queue priority. A regression assertion checks the parent list query's database ordering and limit.

**Validation status:** Service and test files will be fetched back and checked. Local tests/builds have not been run. No merge or production deployment was performed.


### Campus notification broadcast excludes inactive accounts (2026-11-21)

**Finding:** The audience-based notification fan-out already selected active campus users, but the direct campus announcement endpoint selected every user linked to the campus. Disabled accounts could therefore accumulate new announcement content and see it unexpectedly if later reactivated.

**Fix committed:** The direct broadcast recipient query now requires both the requested campus and `active: true`, matching the audience fan-out path. The service regression assertion verifies the active filter.

**Validation status:** Source and test files will be fetched back and checked. Local tests/builds have not been run. No merge or production deployment was performed.


### Self-service password change rejects stale account generations (2026-11-21)

**Finding:** The self-service password endpoint compared the account's active flag and password hash before writing a new hash, but did not compare the persisted session generation. If an administrator deactivated and then reactivated the account while bcrypt hashing was in progress, the active flag could be true again and the original password hash unchanged. The stale request could then still change credentials after the disable/re-enable cycle that was intended to invalidate the old session.

**Fix committed:** The endpoint now reads `sessionGeneration` with the account and includes that exact generation in its compare-and-swap update predicate. Any intervening account transition that increments the generation causes the stale request to return Conflict rather than write. The controller regression assertions verify the generation is read and included in the update predicate.

**Validation status:** Source and spec were committed and are being fetched back for verification. Local tests/builds have not been run; CI status will be checked at the latest branch head. No merge or production deployment was performed.


### Task submission validates FILE_UPLOAD answer ownership (2026-11-21)

**Finding:** Autosave validated every FILE_UPLOAD answer asset against the submitting learner, but final submit validated only submission-level attachmentIds. A client could therefore bypass the uploader-ownership check by placing another learner's TASK_SUBMISSION asset ID inside an answer's fileAssetIds. The submit path also called the shared validator without its required uploader identity.

**Fix committed:** Final submission now reloads the persisted answers after applying any last-minute answer payload, combines all answer file IDs with submission-level attachment IDs, and validates every asset as a TASK_SUBMISSION upload owned by the authenticated learner before the submission can commit. The verifier now exercises both rejection of another learner's file in a FILE_UPLOAD answer and acceptance of the learner's own upload.

**Validation status:** Source and integration verifier are being fetched back for verification. Local tests/builds have not been run; CI status will be checked at the latest branch head. No merge or production deployment was performed.


### Audit feed deterministic ordering (2026-11-21)

**Finding:** Audit queries ordered only by `createdAt DESC`. Rows sharing the same timestamp had no defined relative order, so repeated reads and the network-level merge could return tied entries in inconsistent order.

**Fix committed:** Campus and network database queries now order by `createdAt DESC, id DESC`; the merged network feed uses the same timestamp-then-ID comparator. A focused unit spec covers newest-first ordering and deterministic equal-timestamp tie-breaking.

**Validation status:** Source, test, and documentation will be fetched back and checked. Local tests/builds have not been run. No merge or production deployment was performed.


### Coursework submission compile-time correction
- Review found the submit handler passed six arguments to `writeAnswers()`, while the method accepts five. This is a TypeScript argument-count error and can fail API typecheck/build.
- Removed the stray `caller.sub` argument; attachment ownership remains validated separately by `assertAssetsExist()` before the submission is persisted.
- Fetch-back verification is required; automated typecheck/tests remain subject to CI runner availability.


### Coursework excuse preserves completed attempts (2026-11-21)

**Finding:** Individual and bulk excuse actions changed every submission for a learner to `EXCUSED`, including already submitted or graded attempts. Removing the override then reset that row to `NOT_STARTED` and cleared its score/grade metadata. This could erase a completed task result when an accommodation was applied after grading.

**Fix committed:** Individual and bulk excuse actions now transition only `NOT_STARTED` and `IN_PROGRESS` attempts to `EXCUSED`. The override record remains the authoritative excused flag for board and gradebook calculations, so completed submissions retain their original status and score. Individual set/remove override operations now also lock the parent Task row, matching the module's lifecycle/bulk lock order.

**Regression coverage:** The task integration verifier now grades a learner's written submission, applies and removes an excuse, and asserts the board continues to show the original score and restores the original `GRADED` status.

**Validation status:** Source, verifier, and documentation fetch-back are required. Local tests/builds have not been run; exact-head CI and seeded PostgreSQL verification remain release gates. No merge or production deployment was performed.


### Task-specific excuse scope in gradebook aggregation (2026-11-21)

**Finding:** Component aggregation loaded all excused learner overrides for a teaching load, then marked every task row for that learner as excused. An excuse on one task could therefore remove unrelated graded work from the learner's component denominator.

**Fix committed:** Aggregate rows now match overrides by the composite task/learner key. The student-level preview indicator remains a separate summary, while score inclusion/exclusion is task-specific.

**Regression coverage:** Added a unit test proving an excuse key matches the exact task and learner, but does not match another task for the same learner or another learner on the same task.

**Validation status:** Source, unit test, and documentation fetch-back are required. Local tests/builds have not been run; exact-head CI and seeded PostgreSQL verification remain release gates. No merge or production deployment was performed.


### Task aggregate push transaction and lock-order correction (2026-11-21)

**Finding:** Task component totals were calculated in one tenant transaction, then written to the gradebook in a second transaction. A submission score or task configuration could change in the gap, allowing an earlier aggregate snapshot to overwrite a newer gradebook value.

**Fix committed:** The grading service now exposes a transaction-aware aggregate writer while retaining its existing standalone wrapper and post-commit audit behavior. Task aggregate calculation, gradebook validation/upsert, and review invalidation now execute inside one tenant transaction. The push locks the complete gradebook/MAPEH load set first, then published task rows in stable ID order, then submission rows in stable ID order before reading their scores. Task mutation paths now acquire the owning SectionSubject row before the Task row, matching the push's load-before-task lock order. The audit event is written only after the shared transaction commits.

**Regression coverage:** The seeded task integration matrix now issues two concurrent aggregate pushes and checks both succeed, the existing Grade row remains singular, and the persisted component total remains correct.

**Validation status:** Changes and verifier are committed and must be fetched back for review. Local typecheck/build/tests have not been run. Exact-head CI and seeded PostgreSQL/browser integration remain release gates; no merge or production deployment was performed.


### Task component aggregate uses the learner's latest attempt (2026-11-21)

**Finding:** The learner board and attempt-history endpoint select the newest attempt, but component aggregation received every attempt and built a task-keyed map without an ordering rule. When a learner had multiple attempts, the score reaching the gradebook could therefore depend on database row order and disagree with the board.

**Fix committed:** Aggregate rows now carry the attempt number, and the aggregation helper explicitly selects the newest scored attempt for each task/enrollment pair, independent of query order. A newer in-progress/ungraded resubmission does not erase the learner's last graded mark; if no attempt has been graded, the newest unscored attempt remains excluded as not graded. Unit regressions cover both row orders and the ungraded-resubmission case.

**Validation status:** Source and regression spec are committed and require fetch-back review. Local typecheck/build/tests have not been run; exact-head CI and seeded PostgreSQL/browser verification remain release gates. No merge or production deployment was performed.


### Confirmed payment allocation retry safety (2026-11-21)

**Finding:** The FIFO allocator excluded the current payment's allocation rows from effective coverage, which is correct for the initial allocation pass but insufficient for a retry. The schema does not enforce uniqueness on `(paymentId, assessmentItemId)`, so a repeated call could write duplicate rows despite the helper's documented retry-safe contract.

**Fix committed:** The allocator now loads existing rows for the receipt, restores only rows whose fee item belongs to the same campus/student into effective coverage, and subtracts all existing allocation amounts from the receipt's remaining allocatable credit. It returns prior owned allocations alongside any newly created rows. This keeps malformed foreign-item rows from affecting another student's coverage while still ensuring they cannot cause the same receipt to be allocated beyond its amount. Added pure regression coverage for partial, complete, and malformed-existing-allocation cases.

**Validation status:** Source/spec/documentation are committed and require fetch-back review. Local typecheck/build/tests have not been run; exact-head CI and seeded PostgreSQL/browser verification remain release gates. No merge or production deployment was performed.


### Election live-turnout visibility (2026-11-21)

**Finding:** The election detail endpoint limited unpublished election visibility to the sealed voter roll, assigned election managers, and published elections. The separate live-turnout endpoint did not repeat that visibility check, allowing any authenticated account in the campus to query turnout and role/level aggregates for an unpublished election by ID.

**Fix committed:** The live endpoint now applies the same visibility rule as the election detail endpoint before returning turnout, reactions, or results. A regression was added to the seeded election verification matrix: an off-roll account must receive 404 for live turnout on an unpublished election.

**Validation status:** Source, seeded integration regression, and this note are committed and require fetch-back review. Local typecheck/build/tests have not been run; exact-head CI and seeded PostgreSQL/browser verification remain release gates. No merge or production deployment was performed.


### Student and parent finance-ledger parity (2026-11-21)
- Review found that the student/parent portal finance summary counted persisted allocations but did not reconstruct legacy confirmed receipt credit with no allocation rows. The finance statement builder already reconstructs that credit, so older receipts could make the portal show a higher balance than the finance desk for the same learner.
- Portal finance now uses the shared legacy-credit attribution helpers, applies remaining confirmed receipt credit in canonical oldest-assessment / fee-item order, and excludes allocations belonging to another student. Regression coverage includes unallocated legacy receipts and cross-student allocation rows.
- Source and tests are committed on the feature branch. Exact-head tests/builds and seeded integration remain release gates; no merge or production deployment is authorized by this work.


### Notification recipient boundary hardening (2026-11-21)
- Internal notification fan-out now revalidates every recipient against an active User account in the same campus tenant immediately before inserting inbox rows. Duplicate and blank IDs remain deduplicated/no-op; stale, inactive, and off-campus IDs are omitted.
- Added unit coverage for campus/active filtering. This is defense in depth for internal emitters, not a replacement for family relationship authorization or the caller's endpoint permissions.


### Profile field-level disclosure decision gate (2026-11-21)
- Review confirmed that the person-profile reader set includes campus/academic staff roles and parents, while parent access is narrowed by the service to their own linked children. The returned official identity block currently includes sex, birth date, and LRN for authorized readers; contact email, phone, and address are also present where recorded.
- Campus and assignment checks are present, but the repository does not define an approved field-by-field disclosure matrix for these sensitive identity/contact fields. No access behavior was changed in this pass. Before tightening or expanding disclosure, governance must approve which roles may see each field, including whether parents see all official identity fields and whether faculty/deans see birth date or LRN for assigned learners.


### Family notification delivery transaction (2026-11-22)

Payment-settled and excuse-decision notifications now use NotificationsService.emitForFamily. The service resolves the student and guardian user IDs, holds FOR SHARE locks on the student, guardian, and GuardianStudent relationship rows, validates active same-campus accounts, and inserts the notification rows before the same tenant transaction commits. This closes the prior lookup-then-insert gap for those two family emitters: a concurrent relationship unlink/relink must wait until the delivery transaction completes. The older familyUserIds helper remains available for read-only recipient resolution, but these delivery callsites no longer use it. The implementation is not a replacement for governance-approved guardian-link authorization or broader notification policy.


### Guardian profile authorization lock and account-linking boundary (2026-11-22)

The parent-to-child profile read now takes `FOR SHARE` locks on both the `GuardianStudent` relationship row and the joined `Guardian` row while checking the caller's guardian `userId` and campus. The earlier `FOR KEY SHARE OF gs` protected relationship deletion but did not protect a concurrent non-key update to `Guardian.userId`; the stronger joined-row lock keeps the identity binding stable through the profile read. The current API inventory still has no verified student/guardian account-link or unlink writer: student creation creates a person and student record without a login, generic user creation/re-role rejects STUDENT and PARENT, and self-profile updates only edit contact/photo fields. Do not invent a linking endpoint or accept guardian email as proof of identity. A future linking workflow requires approved identity verification, authority, audit, recovery, and unlink policy before implementation.


## Account deactivation and record-link preservation review (2026-11-22)

- Reviewed `UsersController.update()`, `JwtAuthGuard`, and the User/Student/Guardian/GuardianStudent relations at the current PR head.
- Deactivation is enforced at request time: the JWT guard reloads the User row and rejects inactive accounts. Role/campus/organization/active changes increment `sessionGeneration`, and the auth-version check rejects stale sessions. This avoids relying on JWT role or tenant claims after account changes.
- Generic user management rejects Student/Parent role creation and role transitions. Student and Guardian records have separate optional unique User links; GuardianStudent preserves the explicit family relationship.
- Deactivation intentionally leaves the school-record links and family relationships intact. Re-enabling the same account therefore restores access through the existing link; it does not create a new identity or infer a guardian-child relationship.
- No code change was made: automatically unlinking or deleting student/guardian records on deactivation would be destructive and could affect finance, attendance, admissions, and family history. Governance still needs to define suspension vs termination, reactivation authority, identity reassignment, and verified unlink/recovery procedures before a dedicated linking workflow is built.
- This is a source review only. No local tests/builds were executed. Exact-head GitHub Actions run `44967039687` failed before any job steps (no runner/step records); the integration/browser job was skipped. No successful verification is claimed. PR #33 remains draft/open and unmerged; no deployment was performed.


## Audit organization-at-event-time integrity decision gate (2026-11-22)

**Finding:** Network audit visibility is currently derived from the actor's *current* `User.organizationId`: `AuditService.readVisible()` filters campus-less audit rows through `actor.organizationId`. The user-management update path permits a SUPER_ADMIN to change a network account's organization assignment. Consequently, a historical network audit row can change which organization can see it after the actor is reassigned: the former organization may lose access to its historical event, while the new organization may gain visibility into an event created under the former organization. This is a historical-scope integrity/confidentiality defect, not merely a UI discrepancy.

**Schema constraint:** The current `AuditLog` model stores `campusId`, `userId`, `actorName`, action/entity/meta/time, but no organization-at-event-time or role-at-event-time snapshot. The security architecture document (Section 5.1) specifies actor roles and realm/organization context as audit facts. The current schema therefore cannot faithfully preserve those attributes for network events. The schema and RLS migration files are ORCHESTRATOR-owned; do not edit them in this branch without an explicit owner decision.

**Safe next step:** Request an owner/governance decision on an immutable organization scope snapshot for audit events (and role-at-event-time capture), plus backfill semantics for existing rows. Until approved, do not broaden or rewrite historical audit visibility, and do not assume current actor organization is equivalent to event-time ownership. A temporary restriction on network-account organization reassignment could reduce future drift, but would itself alter account-administration policy and is not applied here.

**Validation:** Source review only; no schema or runtime behavior changed. Local tests/builds were not run. The PR remains unmerged and production was not changed.
