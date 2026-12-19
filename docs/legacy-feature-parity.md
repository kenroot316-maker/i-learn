# Legacy SFC-CSR to I-LEARN feature parity

**Audit baseline:** 2026-12-16  
**Target:** I-LEARN production source and Main Campus  
**Legacy reference:** Vercel project `sfc-csr`, deployment `dpl_9jvnBNts4L8oe6E5oVmUqp3hSPRa`  
**I-LEARN production deployment:** `dpl_2H7AAuC6gCbrJwQnDzUsjjyswBSv`, commit `83dcd51b877ce530638f7bef2b1e2909d6461328`

## Purpose and rules

I-LEARN is the successor target for the capabilities in the older SFC-CSR system. A capability must not be considered removed merely because it is hidden, feature-gated, unconfigured, or not yet connected to a provider.

This is an initial evidence-based baseline, not a claim that every legacy screen has already been compared. The old deployment is a CLI-origin Vercel snapshot without a verified Git source link. A complete route-by-route and workflow-by-workflow comparison remains open until its full route inventory and source provenance are recovered.

Production database access for this baseline was SELECT-only. No production data, schema, feature flags, payment settings, or deployments were changed.

## Verified I-LEARN implementation baseline

The current I-LEARN source includes the following functional areas, subject to the status and readiness gates below:

- Identity, authentication, role-based portals, user/staff administration, organization/campus management, audit log, account/profile and media.
- Admissions, registrar/student records, academic year and term setup, sections, subjects, teaching loads, enrollment, gradebook, class-record review and DepEd-oriented reports.
- Faculty classes, attendance, grading and Academic Tasks.
- Student and parent portals for grades, attendance, schedules, Tasks, announcements, fees/payment history and excuse workflows.
- Finance assessments, fees, payment recording/allocation and collection reporting.
- Elections setup, eligibility/voter roll, ballots, receipts and tally-integrity workflow.
- Faith Formation and sacramental records.

Presence in source is not proof of production activation, complete operational setup, or end-to-end acceptance.

## Task feature — confirmed discrepancy

| Layer | Evidence | Result |
|---|---|---|
| Faculty route | `apps/web/src/app/(faculty)/faculty/tasks/page.tsx` | Present |
| Faculty navigation | `apps/web/src/lib/portals.ts` | Present, gated by `tasks` |
| Student route and UI | `apps/web/src/app/(student)/student/tasks`, `components/student/Tasks.tsx` | Present |
| Parent read-only panel | `components/parent/ChildTasks.tsx` | Present |
| API | `apps/api/src/modules/tasks/tasks.module.ts`, controller and service | Present and registered |
| Server authorization | `TasksService` uses campus feature checks and teaching-load ownership | Enforced server-side |
| Basic Ed grading | Task service maps JHS/SHS tasks to WW/PT/QA | Implemented in source |
| College grading | Task service maps College tasks to FINAL | Implemented in source |
| Production campus flag | Main Campus `featureFlags` currently contains only Standard Elections | Tasks flag absent/off |
| Production visibility | Shared flag resolver fails closed | Tasks navigation hidden and API returns 403 |
| Online quizzes | Separate `tasks.onlineQuizzes` flag | Disabled |
| Analytics | Separate `tasks.analytics` flag | Disabled |

The missing faculty menu is therefore explained by the production campus feature configuration, not by a missing faculty route. Do not bypass the flag in the UI: the API independently enforces it.

## Production state observed on 2026-12-16

Main Campus:
- Academic levels: JHS, SHS, COLLEGE.
- Feature flags: Standard Elections enabled; no Tasks, Online Quizzes, Task Analytics, or Attendance ID Scanning flag.
- Counts: 4 users, 4 students, 1 academic year, 4 terms, 1 section, 7 subjects, 7 teaching loads, and 4 enrollments.
- Faith Formation remains off.
- Live payment gateway/provider connection has not been confirmed.

Counts are database totals, not assertions that every record is active, valid for the current term, or ready for live use.

## Initial feature parity classification

| Capability | I-LEARN status | Next action |
|---|---|---|
| Authentication and role-based portals | Present | Compare all legacy role journeys and confirm parity |
| Registrar and student records | Present; live records exist | Compare workflows and record fields |
| Academic setup and enrollment | Present; partial live setup | Verify active year/term, JHS/SHS/College rules and enrollment workflows |
| Faculty classes and grading | Present | Verify role access, component rules and read-back |
| Academic Tasks | Present but production-gated | Test faculty authoring, student submission, parent read-only view, grading and audit |
| Online Quizzes | Present as gated sub-feature | Test attempt timing, retries, auto-grading and security before activation |
| Task Analytics | Present as gated sub-feature | Verify privacy, aggregation and permissions |
| Attendance and ID scanning | Attendance present; scanning gated | Verify device, offline and duplicate-scan workflows |
| Finance | Present; live payment provider not confirmed | Preserve manual ledger; provider integration remains a separate readiness item |
| Elections | Present; Standard flag enabled | Verify actual election/voter configuration and integrity |
| Faith Formation | Present but campus-gated | Verify encryption, disclosure and role restrictions before activation |
| Announcements and notifications | Present | Compare targeting, delivery and unread/read behavior |
| Parent/student family views | Present | Verify parent-to-child relationship scoping and read-only rules |

## Required implementation and acceptance sequence

1. Recover the old SFC-CSR route inventory and determine its original source commit/repository. Compare every legacy route and workflow with I-LEARN.
2. Test I-LEARN Tasks on an isolated non-production database with synthetic JHS, SHS and College classes. Verify faculty ownership, student submission, parent-only-linked-child reads, due dates, attachments, feedback, per-question grading, gradebook bridge, audit trail and tenant isolation.
3. Test online quizzes and analytics separately. Keep them disabled until their own checks pass.
4. Verify academic-year/term activation and the live class/load/enrollment relationships before any Tasks production activation.
5. Compare all other modules against legacy evidence and classify gaps as missing, partial, gated, unconfigured, or intentionally replaced with a written rationale.
6. Require CI, preview deployment checks and role-based browser acceptance before release.
7. Make production feature-flag changes only through an approved change record and after the owner explicitly authorizes the specific module activation.

## Non-negotiable safety requirements

- Never use production data for tests or create dummy production records.
- Do not bypass server-side feature gates or tenant/role checks to make a menu appear.
- Do not change production flags, schema, RLS, payments, secrets, or deployments as part of the audit.
- Keep the existing production data intact; all schema and workflow experiments use isolated non-production resources.
- Do not describe source presence or passing CI as proof of production acceptance.
