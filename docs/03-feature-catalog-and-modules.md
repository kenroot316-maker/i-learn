# AASS — Feature Catalog & Module Specifications

This document is the definitive feature catalog and module specification set for the **AASS (Automated Advance School System)**, a cloud-based, multi-tenant SaaS platform for Philippine basic education and higher education institutions. It decomposes the platform into 15 canonical modules (M1–M15), and for each module specifies purpose and scope, core features tagged with MoSCoW priority (Must/Should/Could/Won't-yet) and delivery phase (P1–P4), key user stories written against the canonical role model, owned data entities, integration points (published/consumed events and module dependencies), and toggle/configuration notes where module behavior varies. It serves as the shared baseline for engineering estimation, product backlog seeding, and stakeholder validation; the "why" lives in the vision document, the "how it works end-to-end" lives in the process blueprints, and the "how it is built" lives in the architecture and security documents.

**Cross-references:** [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) · [02-business-process-blueprints.md](02-business-process-blueprints.md) · [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) · [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) · [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)

---

## Document Conventions

- **Priority tags:** `[Must]`, `[Should]`, `[Could]`, `[Won't-yet]` (MoSCoW). Every `Must` is contractual for its phase exit; `Should` items may slip one phase with sponsor approval; `Could` items are deferrable without consequence.
- **Phase tags:** `[P1]` Foundation (months 2–5), `[P2]` Academic Core (months 5–9), `[P3]` Formation & Intelligence (months 9–12), `[P4]` Scale & AI (year 2). See [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md).
- **Module IDs:** M1–M15 are canonical across all six documents; engineering epic keys must derive from them (e.g., `AASS-M7`).
- **Role names:** Super Admin (network level), Campus Admin, Registrar, Principal (Basic Ed), Dean (College), Faculty, Student, Parent/Guardian, Accounting/Cashier, Faith Formation Coordinator (FFC), HR Officer.
- **Event names:** integration events follow `<aggregate>.<action>.v1` naming on NATS JetStream (see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)).
- **Level types:** the academic engine is level-type-driven — Basic Ed (JHS/SHS) uses quarters, WW/PT/QA component grading and DepEd forms; College uses semesters, units, term grading and CHED reporting. One engine, behavior driven by level type.

### Module Landscape at a Glance

| ID | Module | Phase Lead | Level Sensitivity | Toggleable |
|----|--------|-----------|-------------------|------------|
| M1 | Tenancy & Organization Management | P1 | No (defines it) | — |
| M2 | Identity, Access & RBAC | P1 | No | Role templates per campus |
| M3 | Student Information System (SIS) | P1 | Mild (SHS strand, college program fields) | — |
| M4 | Admissions & Registrar | P1 | Yes (JHS/SHS/College pipelines) | — |
| M5 | Academic Management | P2 | **Strong** (curriculum engine per level type) | Level-type driven |
| M6 | Attendance | P2 | Mild (homeroom vs subject) | — |
| M7 | Grading & Assessment | P2 | **Strong** (WW/PT/QA vs term/unit grading) | Level-type driven |
| M8 | LMS-lite | P3 | Mild | Per-campus |
| M9 | Finance & Billing | P2 | Yes (fee structures per level/program) | — |
| M10 | HR & Faculty Management | P3 | Mild (PRC/LET, college faculty rank) | — |
| M11 | Faith Formation | P3 | Mild | **Per-campus Catholic toggle** |
| M12 | Communication & Portals | P1 skeleton / P2 full | No | — |
| M13 | Compliance & Government Reporting | P1 (SF1) / P2 (DepEd forms) / P3 (CHED) | **Strong** (DepEd vs CHED reporting) | Level-type driven |
| M14 | Analytics, BI & AI | P3 / P4 | Mild | Feature-flagged AI |
| M15 | Extended Campus Suite | P4 | No | Per-sub-module |

```mermaid
flowchart LR
    M1[M1 Tenancy] --> M2[M2 Identity & RBAC]
    M1 --> M3[M3 SIS]
    M2 --> ALL((All Modules))
    M3 --> M4[M4 Admissions & Registrar]
    M4 --> M5[M5 Academic Mgmt]
    M5 --> M6[M6 Attendance]
    M5 --> M7[M7 Grading & Assessment]
    M7 --> M13[M13 Compliance & Reports]
    M4 --> M9[M9 Finance & Billing]
    M9 --> M13
    M5 --> M8[M8 LMS-lite]
    M8 --> M7
    M6 --> M14[M14 Analytics, BI & AI]
    M7 --> M14
    M9 --> M14
    M11[M11 Faith Formation] -.Catholic toggle.-> M3
    M11 --> M7
    M10[M10 HR & Faculty] --> M5
    M12[M12 Comms & Portals] -.notifies.-> ALL2((All Events))
    M14 --> M15[M15 Extended Suite]
```

---

## M1 — Tenancy & Organization Management

### Purpose & Scope
M1 is the topmost structural module: it provisions and governs **Organizations** (school networks, dioceses, corporations), the **Campuses** beneath them, and the academic time scaffolding (academic years, terms, quarters/semesters) that every other module keys off. It owns the multi-tenant model — one shared PostgreSQL schema with Row-Level Security keyed on organization/campus — and the per-campus feature enablement registry, including the Catholic Faith Formation toggle that gates M11.

### Core Features
1. **Organization provisioning & onboarding wizard** [Must] [P1] — guided setup of a new tenant: organization identity, default campus, academic year, brand seed, first Super Admin.
2. **Campus registry & profile** [Must] [P1] — create/manage campuses per organization with school IDs, DepEd school codes / CHED institution codes, address, contact channels.
3. **Academic year & term configuration** [Must] [P1] — define AY date ranges; Basic Ed = 4 quarters, College = 2 semesters + optional summer term.
4. **Level & grade enablement per campus** [Must] [P1] — enable any mix of JHS (Grades 7–10), SHS (Grades 11–12), College per campus; drives M5/M7/M13 behavior.
5. **SHS strand & college program enablement** [Must] [P2] — activate DepEd strands (STEM, ABM, HUMSS, GAS, TVL) and CHED-recognized programs per campus.
6. **Branding & white-labeling** [Should] [P2] — per-organization/campus logo, colors, portal subdomains, email/SMS sender identity.
7. **Policy inheritance & campus overrides** [Should] [P2] — organization-level defaults (grading, finance, comms policies) that campuses may override where allowed.
8. **Subscription & module licensing** [Should] [P1] — which modules are licensed per organization; licensing errors surface as soft walls, not data loss.
9. **Tenant lifecycle & data retention workflow** [Should] [P3] — suspension, offboarding, and DPA-compliant data export/deletion runbooks.
10. **Integration marketplace registry** [Could] [P4] — registry of approved third-party apps/integrations an organization may authorize.

### Key User Stories
- As a **Super Admin (network level)**, I can create a new campus under our diocesan organization with its own academic year, so that a new school can go live without a new contract or deployment.
- As a **Super Admin (network level)**, I can enable Faith Formation for Catholic campuses and leave it off for non-Catholic ones, so that one platform serves the whole network without custom builds.
- As a **Campus Admin**, I can configure my campus's quarters and enrollment windows, so that registrar and finance calendars match our actual school calendar.
- As a **Super Admin (network level)**, I can see module usage and licensing per campus, so that I can plan renewals and justify tier upgrades.
- As a **Campus Admin**, I can override the organization's default late-payment surcharge for my campus, so that local policy is respected within network guardrails.

### Data Entities Owned
`Organization`, `Campus`, `AcademicYear`, `Term` (quarter/semester/summer), `LevelProgram` (level-type + grade/year + strand/program enablement), `TenantSetting`, `FeatureToggle`, `Subscription`, `BrandingProfile`, `IntegrationRegistry`.

### Integration Points
- **Publishes:** `organization.created.v1`, `campus.created.v1`, `academicyear.activated.v1`, `term.activated.v1`, `feature.toggled.v1` (consumed platform-wide — especially M11 gating), `license.changed.v1`.
- **Consumes:** minimal; M1 is upstream of nearly everything.
- **Talks to:** M2 (tenant-scoped realms/roles), M5 (term/level config), M13 (school codes for forms), M14 (org/campus dimensions).

### Toggle/Config Notes
The **Catholic Faith Formation toggle** is registered here as a per-campus `FeatureToggle` but consumed by M11; toggling it on triggers an onboarding checklist (FFC role assignment, religion subject mapping in M7, sacramental record consent text). Level enablement per campus is the master switch the M5/M7/M13 engines read — no module may hard-code a level list.

---

## M2 — Identity, Access & RBAC

### Purpose & Scope
M2 provides authentication and authorization for every human and machine actor across all portals: Keycloak-backed SSO with OIDC (realm-per-organization), MFA, password and session policy, and a fine-grained RBAC model seeded from the 11 canonical role templates. It also issues API keys and service accounts for system integrations, and guarantees that every access decision respects the M1 tenant/campus scope enforced by PostgreSQL Row-Level Security.

### Core Features
1. **SSO via Keycloak (OIDC/SAML)** [Must] [P1] — single sign-on across web portals and (later) mobile; realm-per-organization isolation.
2. **MFA enforcement** [Must] [P1] — TOTP authenticator apps plus email/SMS OTP fallback; mandatory for admin/registrar/finance roles, opt-in for others.
3. **Password policies** [Must] [P1] — complexity, history, rotation, breach-list checking, lockout thresholds; per-organization configurability.
4. **Role templates per campus** [Must] [P1] — the 11 canonical roles pre-seeded with permission sets; campuses may clone and customize.
5. **Fine-grained RBAC** [Must] [P1] — permissions expressed as module + action + data scope (own campus / own section / own children / own record), resolved at API and RLS layers.
6. **Delegated administration** [Should] [P2] — Super Admins grant Campus Admins; Campus Admins grant staff — with a strict "cannot grant what you don't hold" rule.
7. **Session management** [Must] [P2] — concurrent-session limits, device list, remote force-logout, idle timeout tuned per portal (shorter for finance).
8. **API keys & service accounts** [Should] [P2] — machine credentials for EBEIS/LIS feeds, payment webhooks, and future marketplace apps; scoped and rotatable.
9. **Account lifecycle & bulk provisioning** [Must] [P2] — bulk staff/student account creation from M3/M10 imports, suspension, and graduation offboarding.
10. **Directory sync (Google Workspace / Microsoft Entra via SCIM)** [Could] [P3] — for schools that run staff identity in existing directories.
11. **Support impersonation** [Should] [P3] — time-boxed, dual-authorized, fully audited impersonation for customer support triage.
12. **Login anomaly & brute-force protection** [Should] [P2] — rate limiting, impossible-travel flags, adaptive MFA challenges.

### Key User Stories
- As a **Campus Admin**, I can assign the Registrar role template to a new hire in under a minute, so that she gets exactly the M3/M4/M13 permissions she needs on day one.
- As a **Super Admin (network level)**, I can enforce MFA for all finance and admin accounts across the network, so that a leaked password can never move money or records alone.
- As a **Faculty**, I can sign in once and reach attendance, gradebook, and LMS without re-authenticating, so that I spend my 5-minute subject transitions teaching.
- As a **Campus Admin**, I can revoke a suspended employee's sessions immediately, so that departed staff lose access the moment HR records it in M10.
- As an **integration developer (service account)**, I can call the versioned `/v1` API with a scoped key, so that our partner systems read only the data they were granted.

### Data Entities Owned
`UserAccount`, `Role`, `RoleTemplate`, `Permission`, `UserRoleAssignment` (campus-scoped), `Session`, `MfaEnrollment`, `ApiKey`/`ServiceAccount`, `ImpersonationAudit`, `LoginEvent`.

### Integration Points
- **Publishes:** `user.created.v1`, `role.assigned.v1`, `role.revoked.v1`, `mfa.enforced.v1`, `session.revoked.v1`.
- **Consumes:** `employee.hired.v1` / `employee.separated.v1` (M10) to drive staff account lifecycle; `student.enrolled.v1` (M4) to drive student/parent account provisioning.
- **Talks to:** every module (authorization), M1 (realm/tenant mapping), M13 (access logs as audit evidence).

### Toggle/Config Notes
Role templates are **per campus**, cloned from network defaults — a diocese may tighten finance permissions network-wide while one campus pilots a custom "Club Moderator" role. MFA enforcement, password rules, and session limits are organization-level defaults with campus overrides where M1 policy allows.

---

## M3 — Student Information System (SIS)

### Purpose & Scope
M3 is the system of record for every learner: a **student 360 profile** spanning demographics, PSA birth certificate data, guardian relationships, academic history, financial standing summary, and formation summary. It owns the document vault with expiry tracking, learner reference numbers (LRN), student movement history, and the alumni conversion path — feeding every other module with trusted identity data.

### Core Features
1. **Student 360 profile** [Must] [P1] — one page unifying demographics, enrollment status, section, attendance snapshot, grade snapshot, balance, documents, and (if enabled) formation timeline.
2. **PSA birth certificate data capture** [Must] [P1] — structured first/middle/last name, date/place of birth, sex, PSA registry number; drives SF1/SF10 fidelity.
3. **Guardian relationship management** [Must] [P1] — multiple guardians per student with relationship type, custody notes, pickup authorization, and portal-link mapping.
4. **Document vault with expiry tracking** [Must] [P1] — PSA birth certificate, Form 138/report card, Form 137-A, good moral certificate, medical forms; S3-backed with checksums, expiry dates, and completeness indicators.
5. **Enrollment history & LRN management** [Must] [P1] — per-AY enrollment records, LRN capture/validation, ESC voucher codes.
6. **Student search & duplicate detection** [Must] [P1] — fuzzy matching on name + birthdate to prevent duplicate learners across campuses in a network.
7. **Bulk import/export** [Must] [P1] — validated CSV/XLSX import for migrating from spreadsheets or legacy systems, with row-level error reports.
8. **Student ID & QR generation** [Must] [P2] — campus-prefixed IDs, QR payload for gate/RFID and exam verification.
9. **Student movement history** [Must] [P2] — audit-grade timeline of transfers-in/out, section changes, level progressions, dropout/transfer-out with reasons (feeds SF forms and M13).
10. **Sibling linking & family grouping** [Should] [P2] — powers M9 sibling discounts and parent-portal multi-child views.
11. **Basic health profile summary** [Should] [P2] — allergies, conditions, emergency contacts (full clinic records deferred to M15).
12. **Address & contact normalization** [Should] [P2] — PSGC-ready Philippine address structure, validated mobile formats.
13. **Alumni conversion** [Should] [P3] — on graduation, students convert to alumni records preserving history and enabling M15 alumni engagement.
14. **Custom fields per campus** [Could] [P3] — admin-defined extra fields with types and visibility, without schema forks.

### Key User Stories
- As a **Registrar**, I can see a student's 360 profile — documents, balances, attendance, grades — on one screen, so that I can answer any parent query in one visit.
- As a **Registrar**, I can flag an incoming Grade 7 applicant whose PSA birth certificate expires on file validation and track re-submission, so that no learner sits unvalidated at SF1 time.
- As a **Parent/Guardian**, I can see all my children under one login with each child's school details, so that I don't juggle multiple accounts.
- As a **Campus Admin**, I can bulk-import 800 legacy student records from Excel with a clear error report, so that onboarding weekend work is measurable and safe.
- As a **Principal (Basic Ed)**, I can pull the movement history of a transferring student, so that transfer credentials reflect the complete, auditable record.

### Data Entities Owned
`Student`, `StudentDemographics`, `BirthCertificateRecord`, `Guardian`, `GuardianRelationship`, `StudentDocument` (vault entry with expiry), `EnrollmentRecord` (per AY/term), `LearnerIdentifier` (LRN, ESC), `StudentMovement`, `SiblingLink`, `StudentIdCard`, `HealthProfileSummary`, `AlumniRecord`, `CustomField`/`CustomFieldValue`.

### Integration Points
- **Publishes:** `student.created.v1`, `student.updated.v1`, `student.enrolled.v1` (with M4), `student.moved.v1`, `student.graduate.v1` / `student.alumniConverted.v1`, `document.expiring.v1`.
- **Consumes:** `grade.finalized.v1` (M7 snapshot), `balance.settled.v1` (M9 clearance badge), `retreat.attendanceRecorded.v1` (M11 timeline).
- **Talks to:** M4 (admissions → student creation), M9 (billing party), M6/M7/M11 (context providers), M13 (SF1/SF10 source of truth).

### Toggle/Config Notes
Fields are level-type aware (SHS strand, college program/major appear contextually). The M11 formation summary panel on the 360 profile renders only when the Catholic toggle is on for that campus. Document requirements lists are configurable per level type and enrollment type (new/returning/transferee).

---

## M4 — Admissions & Registrar

### Purpose & Scope
M4 manages the full applicant-to-enrolled lifecycle: public online application, an application pipeline (kanban) with screening stages, entrance exam scheduling, requirement checklists with OCR assist, and batch enrollment into M3. It also owns registrar operations post-enrollment — enrollment registers, section assignment during enrollment, transferee evaluation, waitlists, and issuance of certificates and transfer credentials.

### Core Features
1. **Online application portal** [Must] [P1] — public-facing, mobile-friendly application per level type (JHS/SHS/College) with fee payment link.
2. **Application pipeline / kanban** [Must] [P1] — configurable stages (Received → Screening → Exam → Interview → Approved → Enrolled) with drag-and-drop and bulk actions.
3. **Batch enrollment & enrollment period management** [Must] [P1] — opening/closing of enrollment windows per level; mass-approve applicants into enrolled students.
4. **Enrollment register (master list)** [Must] [P1] — live section/level enrollment counts that seed SF1 and slot management.
5. **Entrance exam scheduling & results encoding** [Should] [P1] — exam sessions with capacity, applicant self-registration, results capture and cutoff rules.
6. **Requirement checklist with OCR assist** [Should] [P2] — per-applicant checklist; OCR pre-fills data from uploaded report cards/PSA documents for human confirmation.
7. **Interview/assessment appointment booking** [Should] [P2] — self-service slots with faculty interviewers, calendar sync.
8. **Section assignment during enrollment** [Must] [P2] — manual or assisted assignment respecting capacity, gender balance, and program/strand constraints.
9. **Transferee handling** [Should] [P2] — subject/credit evaluation against the M5 curriculum, placement level recommendation, honor disposition policy.
10. **Waitlisting & slot management** [Should] [P2] — per-section/program capacity with waitlist promotion and notifications.
11. **Application fee collection** [Should] [P2] — integrates M9 checkout (GCash/Maya/counter) before an application is marked complete.
12. **Re-enrollment campaign for returning students** [Should] [P2] — pre-filled re-enrollment packets for continuing students with clearance checks.
13. **Registrar certificates & transfer credentials** [Must] [P2] — request-to-issue workflow for enrollment certificates, good moral requests, and transfer credentials with OR-linked release.

### Key User Stories
- As a **Parent/Guardian**, I can apply online, upload requirements, and pay the application fee from my phone, so that I don't take a half-day off to fall in line.
- As a **Registrar**, I can move approved applicants into enrolled students in one batch action, so that the first week of enrollment is not data entry.
- As a **Registrar**, I can track which approved applicants have incomplete checklists and nudge them by SMS, so that slots are not lost to silent drop-offs.
- As a **Principal (Basic Ed)**, I can see the enrollment funnel by grade level and strand, so that I can open additional sections before classes start.
- As a **Registrar**, I can evaluate a transferee's Form 137-A against our curriculum checklist and record credited subjects, so that the student's prospectus in M5 starts correct.
- As a **Dean (College)**, I can monitor freshman application conversion per program, so that we adjust marketing and section plans per semester.

### Data Entities Owned
`Application`, `ApplicationStage`/`PipelineConfig`, `EntranceExamSession`, `ExamResult`, `RequirementChecklist`/`RequirementItem`, `InterviewSlot`, `WaitlistEntry`, `TransfereeEvaluation`, `EnrollmentBatch`, `CertificateRequest`, `TransferCredential`.

### Integration Points
- **Publishes:** `application.submitted.v1`, `application.decided.v1`, `student.enrolled.v1` (co-owned with M3), `exam.scheduled.v1`, `credential.issued.v1`, `waitlist.promoted.v1`.
- **Consumes:** `invoice.paid.v1` (M9) to auto-complete fee-gated steps; `section.capacityChanged.v1` (M5) for waitlist logic; `ocr.documentProcessed.v1` (M14).
- **Talks to:** M3 (applicant → student), M9 (fees), M5 (sections/curriculum), M12 (applicant communications), M13 (SF1 seed data).

### Toggle/Config Notes
Pipeline stages, checklist requirements, and exam rules are configured **per level type and per campus**. College pipelines carry program choices and semester terms; Basic Ed pipelines carry grade levels and quarters. The M11 toggle adds optional parish/patron fields to applications for Catholic campuses.

---

## M5 — Academic Management

### Purpose & Scope
M5 is the academic engine's structural core: curriculum versioning, subject catalogs, SHS strand mapping, college curricula with prerequisite trees and unit rules, offerings per term, sections, and the timetable builder with conflict detection over a room and facility registry. Every behavior here is driven by level type — Basic Ed grades/quarters with adviser-based sections; College semesters/units with program block sections and individual class schedules.

### Core Features
1. **Curriculum versioning** [Must] [P2] — versioned curricula effective per academic year; historical student records always reference the version they followed.
2. **Subject catalog** [Must] [P2] — core, applied, specialized, and elective subjects with codes, MELC/CMO references, and level-type classification.
3. **SHS strand subject mapping** [Must] [P2] — per-strand subject sets (STEM, ABM, HUMSS, GAS, TVL) across core + applied + specialized tracks.
4. **College curriculum with prerequisite trees & unit rules** [Must] [P2] — prerequisite/corequisite graphs, total unit requirements, per-term load caps for program checkout.
5. **Offering management per term** [Must] [P2] — open/close subject offerings per quarter/semester with capacity, faculty assignment, and merged-class support.
6. **Section management** [Must] [P2] — creation, capacity, adviser (Basic Ed) or program block (College), heterogeneous/homogeneous rules, MAPEH/TLE splitting.
7. **Timetable builder with conflict detection** [Must] [P2] — drag-and-drop scheduling that blocks teacher, room, and section double-booking; publishing locks views in M6/M8.
8. **Room & facility registry** [Must] [P2] — rooms with capacity, type (lab, workshop, AVR), availability windows, and maintenance blocks.
9. **Academic calendar builder** [Must] [P2] — school days, holidays, exam periods, distribution days; consumed by M6 (SF2) and M12 (events).
10. **Faculty load view & overload warnings** [Should] [P2] — teaching loads vs DepEd/department maxima, flagging overloads before publishing.
11. **College scheduling types** [Should] [P2] — lecture/lab hours from units, MWF/TTh patterns, cross-enrolled subjects.
12. **Curriculum checklist / prospectus per student** [Should] [P2] — live progress vs curriculum with remaining subjects for advising.
13. **Smart sectioning assist** [Should] [P3] — balancing suggestions (gender, prior GWA, age) that admins accept/adjust — full AI optimizer arrives in M14/P4.
14. **Cross-level specialist scheduling** [Should] [P3] — shared MAPEH/TLE/specialist teachers across grade levels without double-booking.

### Key User Stories
- As a **Principal (Basic Ed)**, I can publish the Grade 7 timetable with zero teacher or room conflicts, so that the first day of classes runs without improvised patches.
- As a **Dean (College)**, I can define a new program curriculum with prerequisite trees and unit rules, so that advising and enrollment enforce the correct subject order automatically.
- As a **Registrar**, I can assign enrolling SHS students to strand sections respecting capacity, so that no section exceeds DepEd class size norms.
- As a **Faculty**, I can see my schedule, room assignments, and section lists in one view, so that I always know where and whom I teach.
- As a **Campus Admin**, I can version next year's curriculum while this year's records remain untouched, so that SF10 archives stay historically accurate.
- As a **Registrar**, I can print a student's prospectus showing completed, in-progress, and remaining subjects, so that advising conversations are grounded in data.

### Data Entities Owned
`Curriculum`, `CurriculumVersion`, `Subject`, `SubjectAssignment` (strand/program mapping), `PrerequisiteRule`, `Offering` (per term), `Section`, `SectionOffering` (subject × section), `TimetableSlot`, `Room`/`Facility`, `AcademicCalendarDay`, `StudentCurriculumChecklist`, `FacultyLoad`.

### Integration Points
- **Publishes:** `curriculum.published.v1`, `offering.opened.v1`, `section.created.v1`, `section.capacityChanged.v1`, `timetable.published.v1`, `calendar.updated.v1`.
- **Consumes:** `faculty.hired.v1` (M10) for load assignment; `sectioning.suggestionReady.v1` (M14).
- **Talks to:** M4 (enrollment sectioning), M6 (class roster for attendance), M7 (subject/level-type grading config), M8 (class spaces), M12 (schedule change alerts), M14 (sectioning/scheduling optimizers).

### Toggle/Config Notes
**Level-type behavior is the flagship toggle of M5:** Basic Ed mode surfaces quarter-based offerings, adviser sections, and DepEd subject classifications; College mode surfaces semester offerings, unit-based scheduling, and program blocks. A campus running JHS + SHS + College uses all three concurrently — one engine, three behaviors. Room registry and timetable rules are per campus.

---

## M6 — Attendance

### Purpose & Scope
M6 captures homeroom and per-subject attendance, late arrivals and early dismissals, with absence reason codes and an excuse-slip workflow for Basic Ed, plus threshold-based alerting to advisers and parents. It feeds SF2, powers attendance analytics, and is designed offline-tolerant for teachers, with RFID/biometric gate integration readiness for P4.

### Core Features
1. **Homeroom attendance** [Must] [P2] — daily per-section roll call (present/absent/late/excused) by adviser, consolidated to SF2.
2. **Per-subject attendance** [Must] [P2] — subject-teacher attendance per timetable slot, the college pattern and SHS subject-teacher pattern.
3. **Late & early dismissal logging** [Should] [P2] — time-stamped arrival/departure with guardian release tracking for early dismissals.
4. **Absence reason codes & excuse workflow** [Must] [P2] — configurable codes (sick, family matters, school activity, unexcused); guardian-submitted excuse slips with adviser approval.
5. **Threshold alerts** [Must] [P2] — automatic notifications to adviser/parent/guidance when absence or tardiness crosses configurable percentages or counts.
6. **SF2 feed** [Must] [P2] — monthly teacher attendance registers auto-composed for M13.
7. **Attendance analytics** [Should] [P2] — trends per student, section, grade level; chronic-absence lists feeding the M14 at-risk composite.
8. **Offline-tolerant capture** [Should] [P2] — attendance records locally during connectivity loss and syncs when restored (see Cross-Cutting Concerns).
9. **Perfect attendance recognition lists** [Could] [P3] — quarterly recognition candidates for awards and M12 announcements.
10. **RFID/biometric gate integration readiness** [Could] [P4] — event schema and ingest endpoints prepared for gate hardware; auto-notifies parents on entry/exit.

### Key User Stories
- As a **Faculty**, I can take subject attendance in under 30 seconds from my phone even with weak Wi-Fi, so that attendance never eats teaching time.
- As a **Parent/Guardian**, I receive a push notification minutes after my child is marked absent, so that truancy is caught the same morning.
- As a **Principal (Basic Ed)**, I can see chronic-absence students by grade before each quarter ends, so that interventions happen before promotion decisions.
- As a **Dean (College)**, I can enforce an attendance-linked exam permit policy per subject, so that class participation standards are applied consistently.
- As a **Registrar**, I can generate SF2 for any month from live data, so that DepEd submission is a download, not a re-encoding project.

### Data Entities Owned
`AttendanceSession`, `AttendanceEntry`, `TardinessRecord`, `EarlyDismissalRecord`, `AbsenceReasonCode`, `ExcuseSlip`, `AttendanceAlertRule`, `AttendanceAlert`, `GateEvent` (P4 ingest).

### Integration Points
- **Publishes:** `attendance.recorded.v1`, `absence.thresholdBreached.v1`, `excuse.approved.v1`, `gate.entryRecorded.v1` (P4).
- **Consumes:** `timetable.published.v1` (M5) for session scheduling; `student.enrolled.v1`/`student.moved.v1` (M3/M4) for roster accuracy.
- **Talks to:** M7 (attendance-linked policies), M12 (parent alerts), M13 (SF2), M14 (at-risk composite input), M11 (mass/liturgical attendance is a separate M11 capture, not homeroom attendance).

### Toggle/Config Notes
Homeroom mode activates for Basic Ed sections with advisers; subject mode activates per timetable for SHS/College. Threshold alert rules are per campus and per level type. RFID/biometric is a campus-level hardware toggle, disabled by default.

---

## M7 — Grading & Assessment

### Purpose & Scope
M7 is the level-type-driven assessment engine: Basic Ed implements DepEd Order 8, s. 2015-style WW/PT/QA component weighting per subject type, grade transmutation, quarterly consolidation, GWA, deliberation, and honors computation (with honors / high honors / highest honors); College implements unit-based term grading with GWA and INC/completion workflows. It owns grade locks with full audit trails, controls what students and parents see, and auto-generates SF9 and SF10.

### Core Features
1. **WW/PT/QA weighting per subject type** [Must] [P2] — DepEd-default component weights (e.g., Languages/AP/EsP 30/50/20; Science/Math 40/40/20; MAPEH/EPP/TLE 20/60/20), editable per campus policy.
2. **Component score encoding & auto-computation** [Must] [P2] — faculty encode written works, performance tasks, and quarterly assessments; HPS, PS, WS, and initial grade computed automatically.
3. **Grade transmutation table management** [Must] [P2] — the DepEd transmutation table applied to initial grades; versioned if campus policy customizes it.
4. **Quarterly consolidation & GWA** [Must] [P2] — quarterly grades per subject, General Weighted Average per student, and quarter-to-quarter movement.
5. **College term grading with INC/completion** [Must] [P2] — component schemes per course (from syllabi), unit-weighted GWA, Incomplete marking with a completion deadline and conversion workflow.
6. **Grade lock & unlock approval** [Must] [P2] — grades lock at quarter/term close; unlocks require Principal/Dean approval and are logged as audit events.
7. **Grade audit trail** [Must] [P2] — every score change stored with actor, timestamp, before/after values — PAASCU-ready evidence.
8. **Auto SF9 & SF10 generation** [Must] [P2] — report cards (SF9) and permanent records (SF10) composed from live grades, with M3 demographics and M13 template versions.
9. **Grade visibility rules** [Must] [P2] — publish/unpublish controls per quarter/term; portal views respect deliberation state.
10. **Faculty deliberation workflow** [Should] [P2] — quarterly deliberation sessions with per-section grade sheets, failure lists, and decision recording (promoted/retained/summer).
11. **Basic Ed honors computation** [Must] [P2] — with honors (≥90), high honors (≥92), highest honors (≥95) per campus-adopted thresholds, with conduct-grade rules.
12. **Dean's list computation** [Should] [P2] — per-term college recognition from GWA and load rules.
13. **Remedial / retention workflows** [Should] [P3] — summer class records, retake grading, promotion decisions recorded on SF10.
14. **Competency/MELC mastery tracking** [Should] [P3] — per-competency mastery capture as the base for standards-based reporting extensions.

### Key User Stories
- As a **Faculty**, I can encode my WW/PT/QA scores and watch the quarterly grade compute per the subject-type weights, so that I never hand-compute a transmuted grade again.
- As a **Principal (Basic Ed)**, I can run the quarterly deliberation from live grade sheets and record promotion decisions, so that retention is documented and defensible.
- As a **Dean (College)**, I can approve an INC completion request before the deadline and see the final grade replace the INC with a full audit trail, so that registrar records stay clean.
- As a **Parent/Guardian**, I can view my child's SF9 the moment grades are published, so that I no longer wait for card day.
- As a **Registrar**, I can print SF10 for a transferring student directly from locked historical grades, so that permanent records are never re-typed.
- As a **Faculty**, I can nominate computed honors candidates for review, so that recognition lists are accurate on graduation day.

### Data Entities Owned
`GradingScheme` (per level type), `ComponentWeight`, `TransmutationTable`, `ClassRecord` (per faculty × section offering), `ScoreEntry`, `QuarterGrade`/`TermGrade`, `GwaRecord`, `IncRecord`/`CompletionRecord`, `GradeLockEvent`, `DeliberationSession`/`DeliberationDecision`, `HonorsResult`, `ReligionGradeLink` (M11), `Sf9Payload`/`Sf10Payload`.

### Integration Points
- **Publishes:** `grade.submitted.v1`, `grade.locked.v1`, `grade.unlocked.v1`, `grades.published.v1`, `deliberation.completed.v1`, `honors.computed.v1`, `atrisk.signalRaised.v1` (with M14).
- **Consumes:** `timetable.published.v1` (M5) for class records; `attendance.recorded.v1` (M6) where conduct/attendance rules apply; `cle.scoresSubmitted.v1` (M11) for religion subject grades.
- **Talks to:** M8 (LMS assessment sync), M9 (clearance/hold checks at publishing), M12 (grade publication notices), M13 (SF9/SF10), M14 (grade analytics).

### Toggle/Config Notes
The engine switches behavior on **level type**: Basic Ed mode enforces WW/PT/QA + transmutation + quarterly locks; College mode enforces component syllabi + units + INC rules. Component weights, transmutation overrides, and honors thresholds are campus-level configs (with organization defaults from M1). M11 campuses add Religion/Christian Living Education as a graded subject routed through the same engine.

---

## M8 — LMS-lite

### Purpose & Scope
M8 gives every subject class a lightweight digital space: assignments, quizzes with auto-scoring, rubric-based submissions, a content library (video/PDF/slides), and per-subject discussions — deliberately "lite" to fit Philippine school realities (bandwidth, device constraints). All scored work syncs to the M7 gradebook rather than running a parallel gradebook, and teacher workflows are offline-tolerant.

### Core Features
1. **Assignment creation & distribution** [Must] [P3] — per section offering with due dates, attachments, and resubmission rules.
2. **Online quiz builder** [Should] [P3] — MCQ, true/false, matching, short answer; auto-scoring with item banks and time limits.
3. **Submission management** [Must] [P3] — timestamped submissions, file/text types, late-submission policies, and quick annotation feedback.
4. **Rubric-based scoring** [Should] [P3] — reusable rubrics applied to assignments; scores export into the M7 component mapping.
5. **Content library** [Should] [P3] — subject-organized video/PDF/slide materials with streaming-optimized delivery and download-for-offline.
6. **Per-subject discussion threads** [Should] [P3] — moderated class discussions with faculty controls and profanity filtering.
7. **Gradebook sync to M7** [Must] [P3] — LMS assessments map to M7 components (e.g., a quiz becomes a WW score); no second gradebook.
8. **Class announcement board** [Should] [P3] — per-class notices that also surface in M12 notification center.
9. **Offline-friendly materials & low-bandwidth mode** [Could] [P4] — progressive loading and mobile app offline viewing (ties to P4 React Native app).
10. **Plagiarism/AI-text screening hook** [Could] [P4] — pluggable screening service with results visible to faculty only.

### Key User Stories
- As a **Faculty**, I can post a quiz that auto-scores into my WW column overnight, so that I grade concepts, not multiplication.
- As a **Student**, I can see all my assignments, materials, and due dates per subject in one place, so that I never miss a deadline.
- As a **Faculty**, I can reuse last year's rubric for a performance task, so that scoring stays consistent across sections.
- As a **Parent/Guardian**, I can see my child's missing LMS submissions weekly, so that I can follow up before card day surprises.
- As a **Student**, I can download my teacher's video lessons at school Wi-Fi and watch them at home, so that poor home internet does not block learning.

### Data Entities Owned
`ClassSpace` (per section offering), `Assignment`, `Quiz`/`QuizItem`, `Submission`, `Rubric`/`RubricCriterion`, `ContentItem`, `DiscussionThread`/`DiscussionPost`, `LmsGradeSync` (mapping + status), `ClassAnnouncement`.

### Integration Points
- **Publishes:** `assignment.due.v1`, `submission.received.v1`, `quiz.scored.v1`, `lms.gradesSynced.v1`.
- **Consumes:** `timetable.published.v1` (M5) to auto-provision class spaces; `grade.locked.v1` (M7) to freeze syncing.
- **Talks to:** M7 (gradebook sync), M12 (notifications), M14 (engagement signals for at-risk composite), M5 (subject/section structure).

### Toggle/Config Notes
LMS-lite is per-campus toggleable and per-subject opt-in by faculty. Low-bandwidth mode is default-on; content storage limits per campus align with S3 quotas in M1 licensing.

---

## M9 — Finance & Billing

### Purpose & Scope
M9 covers the full money lifecycle: fee structures per level/program/strand with AY versioning, the assessment (matriculation) engine, payment plans, surcharges, scholarships and discounts, cashiering with BIR-compliant OR series management, GCash/Maya/Dragonpay/Xendit and over-the-counter/bank channels, reconciliation, SOA generation, and DepEd-conformant refund rules — with collection dashboards and clearance/hold flags that other modules honor.

### Core Features
1. **Fee structures per level/program/strand** [Must] [P2] — tuition and other school fees (matriculation, miscellaneous, lab, ID, etc.) versioned per academic year.
2. **Assessment engine** [Must] [P2] — computes a student's total charges from level/program + subjects (lab-based) + plan + discounts; produces the printed assessment form.
3. **Payment plans** [Must] [P2] — annual, semestral, quarterly, monthly schedules with due dates per campus policy.
4. **Scholarship & discount engine** [Must] [P2] — academic scholarships, sibling discounts, employee dependents, varsity, ministry/pastoral discounts, promos; stacking rules and approval workflow.
5. **Cashiering with OR series management** [Must] [P2] — teller screen with per-series Official Receipt numbering (BIR-aligned), split payments, part-payments, and reprint controls.
6. **Digital payment integration** [Must] [P2] — GCash, Maya, Dragonpay/Xendit checkout links and webhooks; bank transfer with proof upload; auto-posting to student ledgers.
7. **SOA generation & delivery** [Must] [P2] — statements of account on schedule or on demand, delivered via portal/email/SMS link.
8. **Reconciliation & daily cash summary** [Must] [P2] — teller end-of-day reports, gateway settlement reconciliation, discrepancy flags.
9. **Surcharges & late fees** [Should] [P2] — configurable late-payment surcharges and dunning notices via M12.
10. **DepEd-conformant refund rules** [Should] [P2] — withdrawal refund schedule (registration fee retained; percentage refunds by withdrawal week) applied automatically to withdrawals from M3/M4.
11. **Collection dashboards & aging** [Should] [P2] — real-time collections vs targets, aging buckets, delinquency lists by section/level.
12. **Clearance & hold flags** [Should] [P2] — finance holds (no-exam, no-credential, no-re-enroll) consumed by M7 publishing, M4 credentials, M4 re-enrollment.
13. **ESC/TSS voucher billing** [Should] [P3] — Government Assistance to Students and Teachers billing per DepEd cycles with recipient tracking from M3.
14. **Financial aid application workflow** [Could] [P3] — need-based aid requests with document upload and committee approval.

### Key User Stories
- As a **Parent/Guardian**, I can pay tuition via GCash from the payment link in my SOA and see my balance update within minutes, so that I never fall in line at the cashier.
- As an **Accounting/Cashier**, I can accept over-the-counter payments with auto-numbered ORs and end-of-day reconciliation, so that my cash report balances to the peso.
- As an **Accounting/Cashier**, I can assess a new Grade 11 STEM student with sibling and ESC discounts applied in one run, so that the assessment form is right the first time.
- As a **Campus Admin**, I can see collections vs plan and aging by level, so that cash flow surprises never reach the board meeting unannounced.
- As a **Registrar**, I can see which graduating students have finance holds before releasing credentials, so that clearance is enforced without confrontation.
- As a **Super Admin (network level)**, I can compare collection efficiency across campuses, so that best practices and outliers are visible to the network office.

### Data Entities Owned
`FeeStructure`, `FeeComponent`, `Assessment`, `AssessmentLine`, `PaymentPlan`, `Installment`, `Discount`, `Scholarship`, `ScholarshipAward`, `Invoice`, `Payment`, `PaymentChannel`, `OfficialReceipt` (series-managed), `Surcharge`, `Refund`, `FinanceHold`, `GatewayTransaction`, `SettlementBatch`, `StatementOfAccount`, `VoucherBillingRecord`.

### Integration Points
- **Publishes:** `invoice.issued.v1`, `invoice.paid.v1`, `payment.received.v1`, `hold.placed.v1` / `hold.released.v1`, `refund.processed.v1`, `assessment.finalized.v1`.
- **Consumes:** `student.enrolled.v1` (M3/M4) to trigger assessment; `student.withdrew.v1` (M3) to trigger refund computation; `gateway.webhook.v1` (external).
- **Talks to:** M4 (application fees, credential release), M7 (hold at grade publishing), M12 (SOA/dunning notifications), M13 (financial reports), M14 (collection analytics).

### Toggle/Config Notes
Fee structures, plans, surcharges, and discount stacking are per campus with optional organization-level fee templates. Payment channel enablement (GCash/Maya/Dragonpay/Xendit/OTC/bank) is campus-level. OR series are per campus per BIR registration. The refund schedule defaults to the DepEd withdrawal policy and is adjustable only at organization level.

---

## M10 — HR & Faculty Management

### Purpose & Scope
M10 manages the employee lifecycle for teaching and non-teaching staff: employee 360 profiles, PRC license and LET tracking with expiry alerts, teaching load management aligned to M5, evaluation forms (student evaluations plus supervisor evaluations), service credits, and a payroll-ready export — deliberately **not** a full payroll system.

### Core Features
1. **Employee 360 profile** [Must] [P3] — personal data, employment history, current assignments, documents, evaluations, leave balances.
2. **PRC license & LET tracking** [Should] [P3] — license numbers, validity dates, renewal alerts; LET/qualification data feeds PAASCU evidence.
3. **Teaching load management** [Should] [P3] — assign and track loads from M5 offerings; overload/underload visibility for Principals and Deans.
4. **Evaluation forms** [Should] [P3] — configurable student-evaluation instruments per term plus supervisor/peer evaluations with trend reports.
5. **Service credits & leave management** [Should] [P3] — leave balances, service credit accrual for extra work (remedial, weekend duties).
6. **Payroll-ready export** [Could] [P3] — standardized export (attendance/leave/load-adjusted pay items) for external payroll bureaus; no in-app payroll computation.
7. **Employment documents & contracts** [Should] [P3] — contracts, appointments, NBI/clearances in the shared document vault pattern.
8. **Faculty qualification matrix** [Should] [P3] — mapping of faculty qualifications vs subjects taught; supports M5 assignments and accreditation review.
9. **Non-teaching staff records** [Should] [P3] — registrars, cashiers, maintenance, security with role-appropriate profiles.
10. **Training/seminar records** [Could] [P3] — INSET/NEAP/external trainings with certificates attached, feeding development plans.
11. **Duty-time capture integration** [Could] [P4] — biometric/RFID attendance ingest for staff (shares M6 gate readiness).

### Key User Stories
- As an **HR Officer**, I can see every faculty PRC license expiring this school year and trigger renewal reminders, so that no permit or accreditation finding surprises us.
- As a **Principal (Basic Ed)**, I can review teaching loads and overload flags before publishing the timetable, so that loads are equitable and compliant.
- As a **Dean (College)**, I can view student evaluation results per faculty per term, so that faculty development conversations are data-informed.
- As an **HR Officer**, I can generate the monthly payroll-ready export with leaves and service credits applied, so that our external payroll bureau processes without re-encoding.
- As a **Campus Admin**, I can see the qualification matrix coverage per subject, so that hiring priorities target actual gaps.

### Data Entities Owned
`Employee`, `EmploymentRecord`/`Contract`, `PrcLicense`, `TeachingLoadAssignment`, `EvaluationInstrument`, `EvaluationResponse`, `EvaluationSummary`, `LeaveBalance`/`LeaveRequest`, `ServiceCredit`, `TrainingRecord`, `PayrollExportBatch`, `QualificationMatrixEntry`.

### Integration Points
- **Publishes:** `employee.hired.v1`, `employee.updated.v1`, `employee.separated.v1` (consumed by M2 for account lifecycle), `license.expiring.v1`, `evaluation.completed.v1`, `load.assigned.v1`.
- **Consumes:** `timetable.published.v1` (M5) for load reconciliation; `gate.entryRecorded.v1` (M6, P4) for duty-time.
- **Talks to:** M2 (provisioning), M5 (faculty assignment), M12 (HR announcements), M14 (workforce analytics), M13 (PAASCU faculty evidence).

### Toggle/Config Notes
Evaluation instruments are campus-configurable with organization templates. Payroll export is `[Could]` by design — full payroll remains out of scope (`[Won't-yet]`); the module guarantees export compatibility with common Philippine payroll bureaus instead.

---

## M11 — Faith Formation (Catholic — per-campus toggleable)

### Purpose & Scope
M11 is the comprehensive Catholic Faith Formation module, **enabled per campus via the M1 toggle** and entirely absent from non-Catholic schools. It manages Religion/Christian Living Education grades (through the M7 engine), highly sensitive sacramental records (baptism, first communion, confirmation), retreats and recollections, Mass/liturgical attendance, Christian service hours with an approval workflow, spiritual formation reports, per-student formation timelines, FFC/clergy dashboards, parent visibility controls, and an annual report builder.

### Core Features
1. **Campus-level enable toggle** [Must] [P3] — master switch (from M1) gating every M11 surface, role (FFC), and menu; toggling off hides all data behind feature-flag semantics without deletion.
2. **Religion/Christian Living Education grades** [Must] [P3] — CLE/Religion subjects flow through M7's normal grading engine; M11 adds formation-context views of those grades.
3. **Sacramental records** [Must] [P3] — baptism, first communion, confirmation records with certificate images, church/parish, dates, and celebrant; **classified highly sensitive** — restricted role access, field-level encryption, and separate audit logging.
4. **Retreats & recollections management** [Must] [P3] — event creation per year level, consent forms, facilitator assignment, attendance, and post-event reflections.
5. **Christian service hours logging + approval workflow** [Must] [P3] — students log outreach/service hours; FFC or faculty moderators approve with comments; per-year-hour targets tracked.
6. **Mass/liturgical attendance tracking** [Should] [P3] — scheduled liturgies with QR/bulk attendance capture, distinct from academic attendance in M6.
7. **Spiritual formation reports** [Should] [P3] — periodic per-student formation narratives (attitude, participation, growth) authored by FFC or advisers.
8. **Formation timeline per student** [Should] [P3] — chronological view of sacraments, retreats, service hours, liturgical participation, and report entries.
9. **FFC/clergy dashboards** [Should] [P3] — participation rates, service-hour completion, sacrament readiness by year level, retreat compliance.
10. **Parent visibility toggle** [Should] [P3] — per-family control over which formation information (if any) parents see in the portal, with school-set defaults.
11. **Annual formation report builder** [Should] [P3] — campus-level yearly report (participation, hours, sacraments) exportable for diocesan/parish reporting.
12. **Campus ministry event management** [Could] [P3] — choir, lectors, altar servers and other ministries with rosters and schedules.
13. **Retreat facilitator & external speaker registry** [Could] [P3] — vetted facilitators/speakers with credentials and contact records.

### Key User Stories
- As a **Faith Formation Coordinator (FFC)**, I can track every Grade 10 student's recollection attendance and completion, so that retreat requirements are never discovered missing in March.
- As a **Student**, I can log my 20 Christian service hours and see my approval status, so that I know exactly what remains before the deadline.
- As a **Faith Formation Coordinator (FFC)**, I can record a student's confirmation date and parish with restricted access, so that sacramental data stays confidential yet available for formation planning.
- As a **Parent/Guardian**, I can choose to see my child's formation timeline in the parent portal, so that faith formation is a family conversation, not a school surprise.
- As a **Principal (Basic Ed)**, I can view CLE grades alongside formation reports during deliberation, so that the formation dimension is considered holistically.
- As a **Campus Admin** (non-Catholic campus), I never see any M11 menus or fields, so that our staff experience is clean and our data catalog stays accurate.

### Data Entities Owned
`FormationProfile`, `SacramentalRecord` (type: baptism/communion/confirmation), `RetreatEvent`, `RetreatAttendance`, `ConsentForm`, `ServiceHourLog`, `ServiceHourApproval`, `LiturgicalEvent`, `LiturgicalAttendance`, `FormationReport`, `FormationTimelineEntry`, `MinistryMembership`, `FacilitatorRegistry`, `AnnualFormationReport`.

### Integration Points
- **Publishes:** `formation.profileUpdated.v1`, `sacrament.recorded.v1`, `retreat.completed.v1`, `serviceHours.approved.v1`, `cle.scoresSubmitted.v1` (to M7), `liturgy.attendanceRecorded.v1`.
- **Consumes:** `student.enrolled.v1` (M3) to open formation profiles; `grade.locked.v1` (M7) to freeze CLE grade views; `feature.toggled.v1` (M1) to activate/deactivate.
- **Talks to:** M3 (360 profile formation panel), M7 (religion subject grading), M12 (retreat announcements, consent reminders), M14 (formation participation analytics), M13 (annual report export).

### Toggle/Config Notes
**Everything in M11 is behind the per-campus Catholic toggle.** Turning it on runs an activation checklist: assign the FFC role (M2), map Religion/CLE subjects in M5/M7, configure service-hour targets per year level, set parent visibility defaults, and present sacramental-data consent language. Turning it off suppresses all M11 UI and API surfaces for that campus while preserving data for possible re-enablement; sacramental records additionally carry export/delete-on-request handling per DPA rules (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

---

## M12 — Communication & Portals

### Purpose & Scope
M12 is the platform's voice: a unified notification center (in-app, email, SMS), role portals for parents, students, and faculty/staff, an announcement composer with audience targeting and approval workflow, emergency broadcast, event calendar, parent-teacher conference booking, and moderated two-way messaging with delivery/read statistics. Portal skeletons ship in P1; full capability lands in P2.

### Core Features
1. **Unified notification center** [Must] [P2] — single in-app inbox fed by all modules, fan-out to email and SMS per user preference; P1 ships the skeleton.
2. **Parent portal** [Must] [P2] — children switcher, grades, attendance, balances/SOA, announcements, calendar, booking.
3. **Student portal** [Must] [P2] — schedule, assignments (M8), grades, attendance, service hours (M11), announcements.
4. **Faculty/staff portal** [Must] [P2] — schedule, class records, attendance taking, advising lists, HR documents.
5. **Announcement composer with audience targeting & approval** [Must] [P2] — targeted audiences (campus, level, section, program, roles), scheduled sending, and optional approver workflow.
6. **Emergency broadcast** [Must] [P2] — priority channel (SMS + push) with pre-approved templates, send confirmation reporting, and rate-limit bypass.
7. **Notification preference management** [Should] [P2] — per-category opt-in/out per channel (emergency cannot be opted out).
8. **Event calendar** [Should] [P2] — campus/level/section calendars fed by M5 academic calendar, subscribable (iCal) and portal-embedded.
9. **Parent-teacher conference booking** [Should] [P2] — PTC days with slot grids per faculty, self-service booking, reminders, and no-show tracking.
10. **Two-way messaging with safeguarding** [Should] [P2] — faculty–parent threads with moderation rules, boundary hours, transcript retention, and escalation flags to guidance.
11. **Read receipts & delivery stats** [Should] [P3] — per-announcement delivery/read dashboards so admins know who actually received critical notices.
12. **Template library & bilingual templates** [Should] [P3] — reusable English/Filipino templates with variable substitution.

### Key User Stories
- As a **Parent/Guardian**, I can see grades, attendance, balance, and announcements for all my children in one app, so that one login covers my whole family.
- As a **Campus Admin**, I can compose a typhoon-class-suspension emergency broadcast and confirm delivery to every parent, so that safety information reaches 100% of families.
- As a **Faculty**, I can book my PTC slots and see my day's schedule, so that conference day is organized instead of chaotic.
- As a **Registrar**, I can send a targeted announcement to Grade 12 parents about credential requirements, so that the right people get the right notice.
- As a **Parent/Guardian**, I can message my child's adviser directly with the school keeping a safeguarded transcript, so that concerns are addressed without group-chat chaos.
- As a **Faith Formation Coordinator (FFC)**, I can send retreat consent forms with read receipts, so that follow-ups target only non-responders.

### Data Entities Owned
`Notification`/`NotificationDelivery`, `NotificationPreference`, `Announcement`, `AnnouncementAudience`, `ApprovalWorkflow`, `EmergencyBroadcast`, `CalendarEvent`, `PtcSession`/`PtcSlot`/`PtcBooking`, `MessageThread`/`Message`, `Template`, `DeliveryStat`.

### Integration Points
- **Publishes:** `announcement.published.v1`, `broadcast.sent.v1`, `ptc.booked.v1`, `message.sent.v1`.
- **Consumes:** nearly everything — grade publications (M7), absences (M6), SOAs (M9), exam schedules (M4), retreat consents (M11), calendar updates (M5).
- **Talks to:** external gateways (SMS aggregator, email provider, push service) per [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md); M14 (engagement/read analytics).

### Toggle/Config Notes
Channel enablement (SMS provider, email domain, push) is per campus with organization-level templates. Announcement approval workflows are configurable (off / single approver / two-step for emergencies). Two-way messaging boundaries (allowed hours, moderation) are campus policy.

---

## M13 — Compliance & Government Reporting

### Purpose & Scope
M13 turns live system data into regulator-ready outputs: DepEd official school forms SF1, SF2, SF5, SF6, SF9, and SF10 generated from operational modules (not re-encoding), EBEIS/LIS interoperability, CHED semester enrollment reports and graduate tracer support, PAASCU accreditation evidence packs, and template versioning that tracks each DepEd issuance so historical forms render as the rules required at the time.

### Core Features
1. **SF1 — School Register (master list)** [Must] [P1] — auto-generated from enrollment data; the first compliance deliverable in P1.
2. **SF2 — Daily Attendance Register** [Must] [P2] — composed monthly from M6 attendance sessions.
3. **SF5 — Promotion Report** [Must] [P2] — per section/grade from deliberation outcomes in M7.
4. **SF6 — Summarized Promotion Report** [Must] [P2] — grade-level rollups of SF5 data.
5. **SF9 — Report Card / SF10 — Permanent Record** [Must] [P2] — learner-level forms from locked grades (M7) and demographics (M3), printable per learner or batch.
6. **EBEIS/LIS export/import interoperability** [Must] [P2] — DepEd-format export files and K-12 LIS import mapping; round-trip fidelity checklists.
7. **Report template versioning per DepEd issuance** [Must] [P2] — each form template versioned with its governing DepEd order; archived records re-render under the template version active at the time.
8. **CHED semester enrollment reports** [Should] [P3] — per-program, per-year-level enrollment and demographic reports in CHED formats.
9. **Graduate tracer support** [Should] [P3] — alumni employment/further-studies data capture (via M3 alumni records and surveys) feeding CHED tracer submissions.
10. **PAASCU accreditation evidence pack** [Should] [P3] — curated evidence bundles (faculty qualifications from M10, grade audits from M7, facilities registry from M5, outcomes from M14) organized per PAASCU survey areas.
11. **Consent & DSAR support tooling** [Should] [P2] — consent registry for processing activities and data-subject-request tracking supporting DPA obligations (deep design in doc 05).

### Key User Stories
- As a **Registrar**, I can generate SF1 for my campus on day one of enrollment from live data, so that the DepEd deadline never requires a weekend of re-encoding.
- As a **Registrar**, I can batch-print SF10 for all Grade 10 completers with historical grade fidelity, so that permanent records are accurate and archivable.
- As a **Dean (College)**, I can export the CHED semester enrollment report per program with one action, so that HEI compliance is a routine task.
- As a **Principal (Basic Ed)**, I can assemble a PAASCU evidence pack filtered by survey area, so that accreditation preparation is curation, not archaeology.
- As a **Campus Admin**, I can view which DepEd form versions are currently active and what changed in the latest issuance, so that submissions stay current.
- As a **Super Admin (network level)**, I can verify that every campus completed its SF submissions for the period, so that network compliance status is visible at a glance.

### Data Entities Owned
`SfTemplate` (versioned per issuance), `SfDocument` (rendered instance with snapshot), `LisExportBatch`/`LisImportBatch`, `ChedReportRun`, `TracerSurveyResponse`, `AccreditationEvidencePack`/`EvidenceItem`, `ConsentRecord`, `DsarRequest`.

### Integration Points
- **Publishes:** `sf.generated.v1`, `lis.exportReady.v1`, `compliance.deadlineApproaching.v1`.
- **Consumes:** `student.enrolled.v1`/`student.moved.v1` (M3/M4) for SF1; `attendance.recorded.v1` (M6) for SF2; `grade.locked.v1`/`deliberation.completed.v1` (M7) for SF5/SF6/SF9/SF10; `faculty.hired.v1` (M10) for accreditation packs.
- **Talks to:** external DepEd EBEIS/LIS and CHED portals (file-based interchange; see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)), M14 (compliance dashboards).

### Toggle/Config Notes
Form availability is **level-type driven**: DepEd forms render only for Basic Ed campuses/levels; CHED reports only for College. Template versions activate per campus by AY, defaulting to the latest DepEd issuance. PAASCU pack structure follows the campus's chosen accreditation level.

---

## M14 — Analytics, BI & AI

### Purpose & Scope
M14 converts operational exhaust into decisions: role-based dashboards and KPIs on Metabase BI (P3), enrollment funnel and forecasting, the at-risk early-warning composite (attendance + grades + behavior), smart sectioning and schedule optimizers, the production OCR pipeline for enrollment documents, an LLM parent FAQ chatbot with privacy guardrails, and natural-language school data Q&A. AI features ship in P4 behind explicit feature flags.

### Core Features
1. **Role-based dashboards** [Must] [P3] — tailored views: executive (network), Campus Admin, Principal, Dean, Registrar, Finance — Metabase-embedded.
2. **Data warehouse / ETL pipeline** [Must] [P3] — operational data flows into an analytics store (PostgreSQL warehouse; ClickHouse path at scale) with nightly + event-driven refresh.
3. **Enrollment funnel analytics** [Should] [P3] — application → exam → interview → enrolled conversion by level/program/campaign.
4. **Metabase report builder & embedding** [Should] [P3] — self-service custom reports for power users; embedded iframe/SSO-per-user dashboards.
5. **Standard KPI library** [Should] [P3] — DepEd/CHED/PAASCU-aligned indicators (participation, promotion, cohort survival proxies, collection efficiency).
6. **At-risk early warning** [Must] [P4] — composite scoring across attendance (M6), grade trends (M7), and behavior/discipline signals; adviser-facing watchlists with recommended actions.
7. **Smart sectioning optimizer** [Could] [P4] — AI-balanced section proposals (gender, ability mix, constraints) submitted to M5 for human approval.
8. **Timetable/schedule optimizer** [Could] [P4] — constraint-solving suggestions to minimize teacher gaps and room conflicts, consumed by the M5 builder.
9. **Enrollment forecasting** [Could] [P4] — historical + demographic trend models projecting next-AY enrollment per level/program.
10. **OCR enrollment document pipeline** [Should] [P4] — production-grade extraction from report cards/PSA documents feeding M4 verification queues.
11. **LLM parent FAQ chatbot** [Could] [P4] — answers routine questions (enrollment steps, fees, calendar) grounded in campus-approved content, with privacy guardrails: no student PII in prompts, no personalized decisions, full transcripts logged, human escalation.
12. **Natural-language school data Q&A** [Could] [P4] — admin-facing "ask your data" over warehouse metrics with permission-scoped results and query audit.

### Key User Stories
- As a **Principal (Basic Ed)**, I can see a weekly watchlist of students trending at-risk across attendance and grades, so that intervention starts weeks before failure becomes final.
- As a **Campus Admin**, I can ask "which sections have enrollment below 25 for next year?" in plain language, so that planning doesn't depend on the analytics team.
- As a **Registrar**, I can watch the enrollment funnel per grade and strand in real time, so that marketing and section planning respond to actual conversion.
- As a **Super Admin (network level)**, I can compare campus KPIs — collection efficiency, attendance, promotion rates — on one screen, so that network decisions are evidence-based.
- As a **Parent/Guardian**, I can ask the chatbot about enrollment requirements at 10 PM, so that routine questions don't require a phone call.
- As a **Dean (College)**, I can request optimizer-suggested semester schedules and accept them into the M5 builder, so that conflict resolution that took days takes an afternoon.

### Data Entities Owned
`WarehouseDataset`/`EtlRun`, `DashboardDefinition`, `KpiDefinition`/`KpiSnapshot`, `RiskScore`/`RiskSignal`/`RiskIntervention`, `ForecastModel`/`ForecastRun`, `OptimizerJob`/`OptimizerProposal`, `OcrJob`/`OcrExtraction`, `ChatbotSession`/`ChatbotMessage`, `NlQueryAudit`.

### Integration Points
- **Publishes:** `atrisk.signalRaised.v1`, `forecast.ready.v1`, `optimizer.proposalReady.v1`, `ocr.documentProcessed.v1`.
- **Consumes:** `attendance.recorded.v1` (M6), `grade.*` events (M7), `application.*`/`student.enrolled.v1` (M4/M3), `payment.received.v1` (M9), `message.sent.v1` (M12 engagement).
- **Talks to:** M5 (sectioning/scheduling proposals), M4 (OCR assist), M12 (chatbot surface), M13 (compliance KPIs), BI stack per [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md).

### Toggle/Config Notes
Every AI capability is **feature-flagged per campus** (M1 registry) with an explicit human-in-the-loop rule: optimizers propose, humans approve; the chatbot never exposes student-specific data; all LLM interactions are logged and reviewable (details in [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)). Risk-scoring weights are per-campus configurable with network defaults.

---

## M15 — Extended Campus Suite (Future — P4)

### Purpose & Scope
M15 scopes the future extended campus services — Library, Facilities, Clinic, Guidance, and Alumni — as pluggable sub-modules on the same tenancy, identity, and event backbone. These are deliberately out of the P1–P3 critical path and delivered in P4, initially as `[Could]` priorities that graduate based on demand.

### Future Scope Bullets
1. **Library** [Could] [P4] — barcode/ISBN catalog with copy management, circulation (borrow/return/renew), fines linked to M9, OPAC for students, and reading-list integration with M8 content library.
2. **Facilities** [Could] [P4] — room/venue booking with approval workflows, maintenance and incident logs tied to the M5 room registry, utilization analytics.
3. **Clinic** [Could] [P4] — student health records (extending the M3 health summary), medication and visit logs, incident reports, immunization tracking with strict DPA-sensitive access.
4. **Guidance** [Could] [P4] — confidential case notes with role-restricted, need-to-know access; counseling appointment booking; referral workflows from M6/M7/M14 at-risk signals.
5. **Alumni portal & giving** [Could] [P4] — alumni engagement off M3 alumni conversion: directory, chapters, events, mentorship sign-ups, and giving/donation campaigns with M9-style receipting.
6. **Sub-module framework** [Should] [P4] — shared M15 scaffolding (per-sub-module enablement flags, menus, role scoping) so each service activates independently per campus.

### Key User Stories
- As a **Campus Admin**, I can switch on Library alone for my campus, so that we adopt extended services at our own pace.
- As a **Student**, I can search the OPAC and reserve a book, so that library visits are purposeful.
- As a **Guidance Counselor**, I can keep case notes visible only to guidance staff, so that student confidentiality is structurally guaranteed.
- As a **Registrar**, I can refer an at-risk student to Guidance from the early-warning watchlist, so that intervention is coordinated, not ad hoc.
- As an **Alumni**, I can update my profile and register for a homecoming event, so that the school keeps a living relationship with its graduates.

### Data Entities Owned
`LibraryItem`/`LibraryCopy`/`CirculationRecord`, `FacilityBooking`/`MaintenanceLog`, `HealthRecord`/`ClinicVisit`/`IncidentReport`, `GuidanceCase`/`CaseNote`/`Referral`, `AlumniProfile`/`AlumniChapter`/`GivingCampaign`/`Donation`.

### Integration Points
- **Publishes:** `book.borrowed.v1`, `facility.booked.v1`, `clinic.visitRecorded.v1`, `guidance.caseOpened.v1`, `donation.received.v1`.
- **Consumes:** `student.alumniConverted.v1` (M3), `atrisk.signalRaised.v1` (M14), `invoice.paid.v1` (M9 fines/donations), `feature.toggled.v1` (M1 per-sub-module flags).
- **Talks to:** M2 (role scoping per sub-module), M12 (reminders), M13 (accreditation support evidence).

### Toggle/Config Notes
Each sub-module has an **independent per-campus toggle** under the M1 registry — no all-or-nothing M15 activation. Guidance case notes are always encrypted-at-rest and excluded from global search unless the searcher holds the Guidance role.

---

## Cross-Cutting Concerns

These capabilities are owned by the platform layer (see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)) but surface in every module; they are listed here so module teams do not re-invent them.

### Audit Trail
- Every state-changing write carries actor, timestamp, campus scope, before/after payload where meaningful; grade changes (M7), sacramental records (M11), and finance entries (M9) carry **enhanced** audit with immutable append-only storage.
- Audit views are exposed per module (e.g., a student's full access/change history on the 360 profile) and exported for PAASCU/DPA evidence via M13.
- Retention: minimum 10 years for academic records, aligned to Philippine permanent-record expectations.

### File & Document Vault
- One S3-backed vault service with checksums, antivirus scanning, signed URLs, expiry tracking, and per-campus storage quotas; M3 (student docs), M10 (HR docs), M11 (sacramental certificates), M4 (applicant uploads) are consumers, not owners, of vault infrastructure.
- Document retention schedules and DPA erasure workflows defined in [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md).

### Global Search
- Federated search across students, applicants, employees, subjects, sections, documents (titles/metadata — not contents unless indexed by role), and announcements; results are always permission-scoped at query time, never post-filtered.

### Notifications
- All modules emit intent-to-notify events; M12 owns channel fan-out, preference honoring, quiet hours, and delivery tracking. No module may send email/SMS directly.

### Feature Flags
- Per-campus flags live in M1's registry and gate: M11 (Catholic toggle), M15 sub-modules, M14 AI features, M8 LMS-lite, payment channels, and experimental UI. Flags are audited; stale flags are reviewed each release.

### Internationalization (i18n)
- English-first UI with Filipino (Tagalog) translations for parent-facing surfaces (portals, announcements, SOA templates, chatbot); locale packs versioned with releases. DepEd form output remains in official English formats.

### Accessibility (WCAG 2.1 AA)
- shadcn/ui-based components audited for contrast, keyboard navigation, and screen-reader semantics; portals target WCAG 2.1 AA; PDF outputs (SF9, SOA) checked for tagged-structure basics.

### Offline Tolerance for Teachers
- Attendance (M6) and class-record encoding (M7) are designed write-behind: actions queue locally during connectivity loss and sync with conflict-safe ordering; LMS materials (M8) support download-for-offline; the P4 React Native app deepens offline capability. Server-side idempotency keys prevent duplicate entries on retry.

---

## Per-Role Feature Matrix

Legend: **P** = Primary (daily driver, role cannot function without it) · **S** = Secondary (regular use) · **—** = None/no access beyond profile.

| Role | M1 Tenancy | M2 Identity | M3 SIS | M4 Admissions | M5 Academic | M6 Attend. | M7 Grading | M8 LMS | M9 Finance | M10 HR | M11 Faith | M12 Comms | M13 Compliance | M14 Analytics | M15 Extended |
|------|-----------|-------------|--------|---------------|-------------|-----------|------------|--------|------------|--------|-----------|-----------|----------------|---------------|--------------|
| Super Admin (network level) | P | P | S | S | — | — | — | — | S | S | S | S | S | P | S |
| Campus Admin | S | P | P | S | S | S | — | — | S | S | S | P | S | P | S |
| Registrar | — | — | P | P | S | S | S | — | S | — | — | S | P | S | — |
| Principal (Basic Ed) | — | — | S | S | P | P | P | S | S | S | S | S | S | P | — |
| Dean (College) | — | — | S | S | P | — | P | S | S | S | S | S | S | P | — |
| Faculty | — | — | S | — | S | P | P | P | — | S | S | P | — | S | — |
| Student | — | — | — | S | S | S | S | P | S | — | S | P | — | — | — |
| Parent/Guardian | — | — | — | S | — | S | S | S | P | — | S | P | — | S | — |
| Accounting/Cashier | — | — | S | S | — | — | — | — | P | — | — | S | S | S | — |
| Faith Formation Coordinator (FFC) | — | — | S | — | — | S | S | — | — | — | P | S | — | S | — |
| HR Officer | — | S | — | — | — | — | — | — | S | P | — | S | — | S | — |

Notes: Principal/Dean mirror each other across level types (homeroom attendance is Basic Ed; College deans rely on subject attendance reports via M14). Parent/Guardian M11 access is governed by the parent visibility toggle. FFC M7 access is limited to Religion/CLE subjects.

---

## Feature Count Summary by Phase

Counts reflect the numbered Core Features in this document (M15 counted at bullet level).

| Phase | Must | Should | Could | Total | Milestone Focus |
|-------|------|--------|-------|-------|-----------------|
| P1 — Foundation (months 2–5) | 21 | 2 | 0 | 23 | M1, M2, M3 core, M4, portal skeletons, SF1 |
| P2 — Academic Core (months 5–9) | 51 | 31 | 0 | 82 | M5, M6, M7, M9, full M12, SF9/SF10/SF2/SF5/SF6 |
| P3 — Formation & Intelligence (months 9–12) | 9 | 34 | 8 | 51 | M11, M8, M10, M14 dashboards, CHED reports |
| P4 — Scale & AI (year 2) | 1 | 2 | 15 | 18 | AI features, mobile, M15, integration marketplace |
| **Total** | **82** | **69** | **23** | **174** | — |

Distribution rules of thumb maintained by this catalog: no phase exits with an unmet `Must`; `Could` density rises in P4 by design (AI and optional services); M15 carries no `Must` items. Phase exit criteria and staffing per phase are governed by [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md).
