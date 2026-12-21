# M8–M10 Initial Implementation Review

**Baseline branch:** `test/11-role-tenant-qa`  
**Scope:** M8 LMS-lite; M9 Finance & Billing; M10 HR & Faculty Management  
**Review result:** No feature in these modules is declared fully Complete. Statuses are reflected in `docs/FEATURE-TRACEABILITY-MATRIX.md`.

## 1. M8 — LMS-lite

| Requirement | Finding | Status |
|---|---|---|
| M8.1 Assignment creation & distribution | Task API creates/publishes tasks per SectionSubject load with availableFrom, dueAt, hard-close, late penalty, attempts and resubmission controls. This is a meaningful assignment slice, but there is no broader learning-material distribution layer. | Partially complete |
| M8.2 Online quiz builder | Question builder supports multiple choice, multiple answer, true/false, short/long text, number and file upload; objective question auto-marking and server-side attempt timers exist. Matching question type and reusable item banks are absent. | Partially complete |
| M8.3 Submission management | TaskSubmission supports server timestamps, text/file attachments, autosave, attempts, late policy, grading, feedback and per-student overrides. Full annotation and resubmission UX requires further review. | Partially complete |
| M8.4 Rubric-based scoring | Task.rubric and TaskSubmission.rubricScores JSON support rubric criteria/manual grading. A reusable rubric library with versioning and campus governance was not found. | Partially complete |
| M8.5 Content library | No subject-organized material library or streaming/download delivery model was found. | Missing |
| M8.6 Per-subject discussion threads | No discussion-thread, moderation or profanity-filter models/routes were found. | Missing |
| M8.7 Gradebook sync to M7 | Task push-preview and push-to-gradebook update the existing Grade component row; the task verification script tests that no duplicate grade row is created and that locked terms refuse a push. Current full CI evidence remains incomplete and M7 publication gating is a separate blocker. | Partially complete |
| M8.8 Class announcement board | Campus and academic announcements exist, but a dedicated per-class announcement board integrated with the LMS task feed was not established. | Partially complete |
| M8.9 Offline-friendly materials & low-bandwidth mode | No offline material cache or low-bandwidth learning-material delivery implementation was found; no native Android source exists in this repository snapshot. | Missing |
| M8.10 Plagiarism/AI-text screening hook | No screening provider adapter or faculty-only results workflow was found. | Missing |

### M8 source evidence reviewed

- `apps/api/src/modules/tasks/tasks.controller.ts` and `tasks.service.ts`: task creation, publishing, board, submissions, questions, grading and analytics.
- `apps/api/src/modules/tasks/tasks.grade.ts`: deterministic auto-grading and manual grading boundaries.
- `apps/api/prisma/schema.prisma`: Task, TaskQuestion, TaskOption, TaskSubmission and TaskAnswer.
- `apps/web/src/app/(faculty)/faculty/tasks/` and `apps/web/src/app/(student)/student/tasks/`: teacher and learner task surfaces.
- `scripts/verify/tasks.mjs`: tenant/role gates, draft visibility, quiz secrecy, autosave, late submission, manual/auto grading, gradebook push, lock refusal, uploads and parent child-scope checks.

## 2. M9 — Finance & Billing

| Requirement | Finding | Status |
|---|---|---|
| M9.1 Fee structures per level/program/strand | FeeItem supports campus, category, amount and optional gradeLevel. It has no program/strand dimension or academic-year versioning. | Partially complete |
| M9.2 Assessment engine | Assessment and AssessmentItem support per-student/year charges, bulk preview and bulk section/grade-level charging. Subject/lab-based pricing and a fully specified printed assessment form are not established. | Partially complete |
| M9.3 Payment plans | No payment-plan schedule model or annual/semestral/quarterly/monthly due-date workflow was found. | Missing |
| M9.4 Scholarship & discount engine | No scholarship/discount records, stacking rules, employee/sibling/varsity/ministry discount logic or approval workflow were found. | Missing |
| M9.5 Cashiering with OR series management | Finance has campus/year OR allocation helpers, unique OR numbers, payment allocations, refund, void and reissue paths. Full BIR series governance, teller shift close and separation-of-duties evidence remain incomplete. | Partially complete |
| M9.6 Digital payment integration | PaymentMethod includes GCash/Maya/Bank Transfer and the portal has a mock gateway guarded by configuration. No verified live provider checkout, signed webhook or settlement integration exists in this API source. | Partially complete |
| M9.7 SOA generation & delivery | On-demand student/parent statement endpoint exists. Scheduled statement PDFs and email/SMS delivery were not found. | Partially complete |
| M9.8 Reconciliation & daily cash summary | Collections and receivables-aging reports exist. Teller end-of-day cash close and gateway settlement reconciliation were not found. | Partially complete |
| M9.9 Surcharges & late fees | No configurable late-payment surcharge, dunning policy or automatic late-fee posting was found. | Missing |
| M9.10 DepEd-conformant refund rules | Refund endpoint preserves REFUNDED state and excludes refunded money from confirmed collections. Automatic withdrawal-week refund computation is absent. | Partially complete |
| M9.11 Collection dashboards & aging | Collections and aging reports and network collection totals exist. Targets, detailed delinquency segmentation and follow-up workflow need verification. | Partially complete |
| M9.12 Clearance & hold flags | No finance hold state or enforcement in grading publication, credentials or re-enrollment was found. | Missing |
| M9.13 ESC/TSS voucher billing | No ESC/TSS recipient, voucher reconciliation or government-assistance billing workflow was found. | Missing |
| M9.14 Financial aid application workflow | No need-based aid application, supporting document review or committee decision workflow was found. | Missing |

### M9 source evidence reviewed

- `apps/api/prisma/schema.prisma`: FeeItem, Assessment, AssessmentItem, Payment and PaymentAllocation.
- `apps/api/src/modules/finance/finance.controller.ts`: fee items, assessment/bulk assessment, payment record/confirm/refund/void, statements, collections and aging.
- `apps/api/src/modules/portal/tenant-helpers.ts`: OR series allocation, outstanding balance and explicit mock-gateway gate.
- `scripts/verify/finance.mjs`: tenant/family access, bulk assessment idempotency, receipt allocation, overpayment, void/reissue/refund and reports.
- `docs/production-payment-incident.md`: historic live production webhook/intent failures and a hard-coded Neon credential exposure. The document states that the recovered source did not contain the deployed payment handlers and must not be used as a replacement for them.

### M9 production caution

The existence of a mock GCash/Maya path is not live payment integration. Do not claim online payment readiness until the exact deployed provider handlers are recovered, webhook signature/idempotency and OR lifecycle are reconciled with the live schema, and a sandbox-to-preview verification is completed. The historical production credential exposure remains a separate release blocker until owner-approved remediation is evidenced.

## 3. M10 — HR & Faculty Management

| Requirement | Finding | Status |
|---|---|---|
| M10.1 Employee 360 profile | No Employee model or employee 360 profile combining employment history, assignments, documents, evaluations and leave balances was found. | Missing |
| M10.2 PRC license & LET tracking | No PRC license, LET qualification, expiry alert or renewal workflow was found. | Missing |
| M10.3 Teaching load management | Academic Management can assign and list faculty teaching loads. This is partial coverage of the load view, not an HR-owned load/overload/underload policy workflow. | Partially complete |
| M10.4 Evaluation forms | No configurable student/supervisor/peer evaluation instruments or trend reports were found. | Missing |
| M10.5 Service credits & leave management | No leave balance, service-credit accrual or approval model was found. | Missing |
| M10.6 Payroll-ready export | No payroll-ready external export was found. This is a Could item; the design explicitly excludes in-app payroll computation. | Missing |
| M10.7 Employment documents & contracts | No employment contract/appointment/NBI document lifecycle was found. | Missing |
| M10.8 Faculty qualification matrix | No faculty qualification-to-subject mapping or accreditation matrix was found. | Missing |
| M10.9 Non-teaching staff records | User accounts and role labels exist, but no employee records for non-teaching staff with employment details were found. | Missing |
| M10.10 Training/seminar records | No INSET/NEAP/training history, certificate attachment or development-plan workflow was found. | Missing |
| M10.11 Duty-time capture integration | Staff attendance records and staff scan endpoints exist. Biometric/RFID device ingest and HR duty-time export are not present. | Partially complete |

### M10 source evidence reviewed

- Current API module inventory contains no dedicated HR module directory or Employee model.
- `apps/web/src/app/(admin)/admin/staff/page.tsx` is a staff-account administration surface, not an employee 360 profile.
- `apps/api/src/modules/academic/academic.service.ts` provides faculty assignment/load lists under M5.
- `apps/api/src/modules/attendance/attendance.controller.ts` and schema StaffAttendance/AttendanceScan provide staff attendance scanning, not the broader HR lifecycle.

No application code, schema, production data, credentials, environment variables or production deployment were modified during this review.
