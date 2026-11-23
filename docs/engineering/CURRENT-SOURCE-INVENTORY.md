# Current Source Inventory — I-LEARN

Inventory date: 2026-11-19  
Inspected source ref: `164049c05b8ee503b1cd3c5f4d51c2c7b460e333`  
Related upgrade contract: `docs/engineering/WHOLE-SCHOOL-OPERATING-SYSTEM-UPGRADE.md` in PR #33.

This is a source-tree inventory, not a claim that each listed page or API flow has passed live authenticated testing.

## Repository footprint observed

- 625 Git tree entries at the inspected ref.
- 22 API module directories under `apps/api/src/modules`.
- 71 Next.js `page.tsx/ts` route files under `apps/web/src/app`.
- 39 test/verification paths matching spec/test/browser verification patterns.
- Existing CI browser-pass scripts cover route smoke, screenshots, modals, and overflow. Prior CI evidence is isolated fixture testing, not live production role testing.

## API module inventory

`academic`, `admissions`, `announcements`, `attendance`, `audit`, `auth`, `elections`, `enrollment`, `excuses`, `faith`, `finance`, `grading`, `health`, `media`, `network`, `notifications`, `portal`, `profiles`, `students`, `tasks`, `tenancy`, `users`.

The module map in `apps/api/src/modules/README.md` was refreshed on
2026-11-23 to match the current 22 API module directories and controller
entry points. That README is a source inventory, not proof that every route
or permission has passed integration tests. The inventory baseline above still
points to its original 2026-11-19 inspected ref; use the current PR head for
present-day source details.

## Web route inventory by workspace

- Account/auth/shared: `/sign-in`, `/dashboard`, `/account`, `/notifications`, root.
- Admin/SuperAdmin: `/admin`, `/admin/campuses`, `/admin/campuses/[id]`, `/admin/users`, `/admin/network`, `/admin/staff`, `/admin/announcements`, `/admin/attendance`, `/admin/audit`, `/admin/elections`, `/admin/elections/[id]`.
- Registrar: `/registrar`, `/registrar/students`, `/registrar/students/[id]`, `/registrar/enrollment`, `/registrar/admissions`, `/registrar/admissions/[id]`, `/registrar/approvals`, `/registrar/academic`, `/registrar/reports`, `/registrar/announcements`.
- Faculty: `/faculty`, `/faculty/classes`, `/faculty/attendance`, `/faculty/gradebook`, `/faculty/students`, `/faculty/tasks`, `/faculty/tasks/[id]`, `/faculty/tasks/[id]/grading`, `/faculty/tasks/[id]/questions`, `/faculty/announcements`.
- Student: `/student`, `/student/schedule`, `/student/tasks`, `/student/tasks/[id]`, `/student/grades`, `/student/attendance`, `/student/fees`, `/student/faith`, `/student/announcements`.
- Parent: `/parent`, `/parent/children`, `/parent/children/[id]`, `/parent/payments`, `/parent/announcements`.
- Finance: `/finance`, `/finance/fees`, `/finance/assessments`, `/finance/payments`, `/finance/reports`.
- Faith Formation: `/faith`, `/faith/sacraments`, `/faith/retreats`, `/faith/service`, `/faith/reports`.
- Voting: `/vote`, `/vote/[id]`, `/vote/[id]/ballot`, `/vote/[id]/receipt`, `/vote/[id]/results`, `/vote/[id]/verify`.
- Public admissions: `/apply`, `/apply/new`, `/apply/status`, `/apply/submitted`.
- Utility: `/scan`.

## Role-to-home mapping observed

From `apps/web/src/lib/portals.ts`:
- SUPER_ADMIN → `/admin`
- CAMPUS_ADMIN → `/admin`
- HR_OFFICER → `/admin`
- REGISTRAR → `/registrar`
- PRINCIPAL → `/registrar`
- DEAN → `/registrar`
- FACULTY → `/faculty`
- STUDENT → `/student`
- PARENT → `/parent`
- ACCOUNTING → `/finance`
- FFC → `/faith`

Principal, Dean, and HR currently share portal homes with Registrar/Admin rather than having distinct route groups. This may be intentional shared shell reuse, but their actual feature visibility and API permissions must be tested against a formal role/action matrix before creating more role-specific screens.

## Existing architecture observations

### Strong foundations already present
- NestJS modular monolith with central tenant context middleware.
- `withTenant()` helper and PostgreSQL RLS pattern.
- Shared feature flag catalog enforced in API (and mirrored for navigation).
- Audit service with campus/network visibility and CSV export helper.
- Network summary endpoint currently read-only and limited to SUPER_ADMIN/HR_OFFICER.
- Tasks service derives authorship from faculty ownership of a teaching load; task scores feed the grading service rather than directly mutating grade rows.
- Grading service has level-aware Basic Ed component and College final-grade paths, review/lock concepts, and audit/notification integration.
- Election service documents important integrity invariants: server-side sealed voter roll, ballot rows without voter identity, row locking for concurrent casts, and transaction-coupled audit writes.
- Existing tests cover schedule conflicts, academic utilities/reports, attendance scan, auth, election integrity, finance allocation/rules, gradebook state/review/weights, task grading, media signing, notification, and tenancy.

### Gaps requiring implementation or proof
1. **SuperAdmin command center:** current network controller exposes only `GET /network/summary`; it is not yet a complete permission/policy/workflow command center. Existing audit feed is a useful base, not proof of immutable append-only storage or complete event coverage.
2. **Workflow holds/approvals:** inventory the actual approval and state-transition endpoints; a general process hold/allow/expiry/release model is not established by the inspected files.
3. **Audit completeness:** mutation coverage, actor/correlation metadata, reason requirements, redaction, and append-only enforcement must be audited endpoint-by-endpoint.
4. **Table consistency:** inspect each page for server pagination, stable sorting, filters, bulk actions, exports, responsive fallback, empty/error/loading states, and row-level authorization. Route existence does not prove these behaviors.
5. **Academic model/reporting:** the academic and grading services are substantial, but must be tested across JHS/SHS quarters and College semesters/summer, including policy-version and correction paths.
6. **Faculty task experience:** backend supports task/question/grading services; verify all controls in faculty and student screens map to persisted API mutations and handle late work, resubmission, rubrics, and feedback safely.
7. **Voting completeness:** backend has deliberate integrity design and frontend has ballot/receipt/verify/results routes. Missing proof includes full lifecycle readiness gates, eligibility challenges, recount and dual-control exception workflows, election-officer conflict controls, and privacy-safe end-to-end tests.
8. **Role-specific workspaces:** Principal, Dean, HR, and Campus Admin route ownership is shared across existing portals. Build distinct role task queues and dashboards only after permission matrix and workflows are documented.
9. **Stale module documentation:** update module README and top-level feature catalog to match current source once controller inventory is complete.

## Current test files observed

- Academic: schedule conflicts, academic utilities, report controller, promotion, remarks, report service.
- Announcements: controller and suspension utility.
- Attendance: scan utility.
- Auth: auth version, controller, JWT guard.
- Elections: integrity unit tests.
- Excuses: backfill and service.
- Finance: allocation and rules.
- Grading: paste, state, review, weights.
- Health: controller.
- Media: image file and signing.
- Notifications: service.
- Tasks: grading.
- Tenancy: controller.
- Users: passwords and controller.
- Browser verification: route list/routes, modal checks, overflow checks, screenshots, coverage and diagnostics.

## Immediate implementation backlog

- [ ] Generate controller/route/HTTP method/guard/DTO inventory from all API source files.
- [ ] Generate complete role × module × action × campus/record-scope permission matrix.
- [ ] Map each frontend action to its exact API mutation and test.
- [ ] Audit every list page for data-table contract compliance.
- [ ] Add shared record activity/history components only where backed by real history data.
- [ ] Add workflow hold/approval primitives only after mapping domain state machines and transaction boundaries.
- [ ] Extend academics + faculty tasks/gradebook tests for full lifecycle, both academic calendars, corrections, and scope denials.
- [ ] Extend election lifecycle and privacy tests, including concurrent casting and exception controls.
- [ ] Add student/guardian privacy tests for linked-child and unpublished-grade boundaries.
- [ ] Implement SuperAdmin control plane only with explicit scopes, expiry, reason, dual approval for high-risk actions, and direct-API enforcement.
- [ ] Run exact-head CI, then exact-head Vercel preview checks when quota permits. Do not merge or deploy unverified work.

## Safety and release boundary

This inventory does not authorize production schema changes, seeding fake school records, changing academic policy, enabling/disabling campus modules, or changing live accounts. Use isolated QA fixtures and reviewed migrations. Existing production campus setup remains JHS/SHS/College; no academic-year dates or grading policy values should be invented.
