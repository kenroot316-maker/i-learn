# M11–M14 Initial Implementation Review

**Baseline branch:** `test/11-role-tenant-qa`  
**Scope:** M11 Faith Formation; M12 Communication & Portals; M13 Compliance & Government Reporting; M14 Analytics, BI & AI  
**Review result:** No feature in these modules is declared fully Complete. M15 is intentionally deferred by the original roadmap. Statuses are reflected in `docs/FEATURE-TRACEABILITY-MATRIX.md`.

## 1. M11 — Faith Formation

| Requirement | Finding | Status |
|---|---|---|
| M11.1 Campus-level enable toggle | Campus has `faithFormationEnabled`; FaithController calls `assertFaithEnabled` on every /faith endpoint and the student portal faith view also checks the gate. This is a working server-side foundation. | Partially complete |
| M11.2 Religion/CLE grades | Religion/CLE subjects can use the normal M7 gradebook, but a formation-context grade view/dashboard was not found. | Partially complete |
| M11.3 Sacramental records | An isolated implementation encrypts the student link and sacrament fields with AES-256-GCM, indexes student lookups using a keyed HMAC blind index, and restricts individual register CRUD to FFC. Student/parent self-service remains closed. Production backfill, approved key custody/KMS, disclosure policy, restricted certificate storage, retention controls and stronger tamper-evident audit remain release gates. | Partially complete |
| M11.4 Retreats & recollections | FormationEvent and RetreatAttendance support event creation and attendance. Consent forms, facilitator assignment and post-event reflections are absent. | Partially complete |
| M11.5 Christian service hours | ServiceHourLog supports hours, description, FFC review and audit. The reviewed endpoints are FFC-only; student self-submission and per-year hour targets are not implemented. | Partially complete |
| M11.6 Mass/liturgical attendance | Generic FormationEvent and RetreatAttendance can represent liturgical events. Dedicated Mass schedules and QR/bulk capture are not present. | Partially complete |
| M11.7 Spiritual formation reports | No narrative report model or authoring workflow for attitude/participation/growth was found. | Missing |
| M11.8 Formation timeline | Student faith payload returns service logs, sacrament records and events, but as separate collections rather than one chronological formation timeline. | Partially complete |
| M11.9 FFC/clergy dashboards | FFC overview and reports aggregate sacrament, event and service-hour counts. Year-level sacrament readiness and retreat-compliance dashboards are absent. | Partially complete |
| M11.10 Parent visibility toggle | No per-family visibility preference exists. The current parent child-detail payload omits faith data entirely, rather than providing a configurable school default/family override. | Missing |
| M11.11 Annual formation report builder | Aggregate reports exist, but no annual diocesan/parish export builder was found. | Partially complete |
| M11.12 Campus ministry event management | Generic formation events exist; ministry rosters, roles and recurring schedules are absent. | Partially complete |
| M11.13 Retreat facilitator & external speaker registry | No facilitator/speaker registry or credential vetting model was found. | Missing |

### M11 source evidence reviewed

- `apps/api/prisma/schema.prisma`: Campus.faithFormationEnabled, SacramentRecord, FormationEvent, RetreatAttendance and ServiceHourLog.
- `apps/api/src/modules/faith/faith-gate.ts`: explicit campus toggle gate.
- `apps/api/src/modules/faith/faith.controller.ts`: FFC CRUD for sacraments, events, event attendance, service logs and reports.
- `apps/api/src/modules/portal/portal-data.ts`: student faith payload includes service logs and events; sacrament records are deliberately excluded from student self-service pending disclosure-policy approval.
- `apps/api/src/modules/faith/sacrament-crypto.ts` and `faith.controller.ts`: the isolated branch encrypts the complete sacrament payload, keeps the student link in ciphertext, uses a key-versioned blind index for campus-scoped lookups, and restricts individual record CRUD to FFC.
- `apps/api/src/modules/portal/portal-data.spec.ts` and `scripts/verify/faith.mjs`: regression coverage verifies the student payload neither queries nor returns sacramental rows while authorized FFC access remains available.

### M11 sensitive-data warning

Sacramental information is explicitly classified as highly sensitive in the original specification. The isolated branch now includes AES-256-GCM payload encryption (including the student ID), a keyed HMAC blind index, an FFC-only individual-record API boundary, and a database trigger that rejects ordinary application-role updates/deletes of sacramental audit rows. CI applies the storage safeguards and backfills synthetic records only in disposable PostgreSQL. No production migration or backfill has been run. Production use still requires an approved secret/key custodian and KMS/HSM design, a tested restore/rotation process, a reviewed production-like backfill, owner-approved student/guardian disclosure rules, restricted certificate/document storage, retention controls, and an independently reviewed tamper-evident audit policy. The trigger is not a cryptographic audit ledger and cannot constrain a database owner/superuser. See `docs/security/SACRAMENTAL-DATA-SECURITY.md`.

## 2. M12 — Communication & Portals

| Requirement | Finding | Status |
|---|---|---|
| M12.1 Unified notification center | Notification rows provide per-user in-app inbox, unread count and read state. No email/SMS/push channel fan-out or user channel preferences were found. | Partially complete |
| M12.2 Parent portal | Parent child switcher and linked-child detail, grades, attendance and finance are implemented. Calendar and conference booking are absent; grade publication gate is incomplete. | Partially complete |
| M12.3 Student portal | Student schedule, tasks, grades, attendance, finance and faith views exist. Grades are not publication-gated; student service-hour self-submission is absent. | Partially complete |
| M12.4 Faculty/staff portal | Faculty schedule, gradebook, attendance and tasks exist. HR documents and full staff workspace are absent. | Partially complete |
| M12.5 Announcement composer | Campus/network announcements can target role audiences. Section/level/program targeting, scheduled sending and an approver workflow are absent. | Partially complete |
| M12.6 Emergency broadcast | Suspension-of-classes announcements create pinned all-audience portal notices. The controller explicitly states delivery is portal-only; SMS/push and recipient confirmation reports are absent. | Partially complete |
| M12.7 Notification preference management | No per-user/category/channel preference model was found. | Missing |
| M12.8 Event calendar | No general campus/level/section calendar event model, iCal subscription or portal calendar integration was found. Faith Formation events are not a general school calendar. | Missing |
| M12.9 Parent-teacher conference booking | No PTC slot grid, self-service booking, reminders or no-show tracking was found. | Missing |
| M12.10 Two-way messaging with safeguarding | No message/thread model or faculty-parent conversation moderation, boundary-hours and escalation workflow was found. | Missing |
| M12.11 Read receipts & delivery stats | Notification.readAt supports per-user in-app read state. Announcement delivery/read receipts and delivery analytics are absent. | Partially complete |
| M12.12 Template library & bilingual templates | No reusable English/Filipino template library with variable substitution was found. | Missing |

### M12 source evidence reviewed

- `apps/api/prisma/schema.prisma`: Notification and Announcement.
- `apps/api/src/modules/notifications/notifications.controller.ts` and `notifications.service.ts`: in-app list/read/unread/fan-out.
- `apps/api/src/modules/announcements/announcements.controller.ts`: role audience, campus/network announcements and suspension notices.
- `apps/api/src/modules/portal/portal.controller.ts` and `portal-data.ts`: student and parent self-service data surfaces.
- `scripts/verify/family-communications.mjs`: linked-child isolation, excuse workflow, notification recipient scoping and read-state behavior.

## 3. M13 — Compliance & Government Reporting

| Requirement | Finding | Status |
|---|---|---|
| M13.1 SF1 School Register | EnrollmentService provides SF1 roster and CSV export. Official template versioning and round-trip validation are not established. | Partially complete |
| M13.2 SF2 Daily Attendance Register | AttendanceService exposes monthly SF2 output. Official output validation and full M13 workflow evidence remain. | Partially complete |
| M13.3 SF5 Promotion Report | SF5 endpoint composes section-level grade/promotion summaries. Approved deliberation decisions are not modeled in M7, so this is not yet a full decision-driven compliance workflow. | Partially complete |
| M13.4 SF6 Summarized Promotion Report | SF6 grade-level rollup endpoint exists. Official template/output validation remains. | Partially complete |
| M13.5 SF9/SF10 | SF9/SF10 endpoints and CSV exports exist. Reports query Grade rows without requiring a locked/published class record, and report templates are not versioned by issuance. | Partially complete |
| M13.6 EBEIS/LIS interoperability | No DepEd EBEIS/LIS import/export mapping, round-trip fidelity checks or interoperability adapter was found. | Missing |
| M13.7 Report template versioning | No DepEd issuance-based report template version/archive model was found. | Missing |
| M13.8 CHED semester enrollment reports | No CHED program/year-level enrollment export workflow was found. | Missing |
| M13.9 Graduate tracer support | No alumni employment/further-study survey or tracer submission workflow was found. | Missing |
| M13.10 PAASCU evidence pack | No PAASCU survey-area evidence registry or exportable evidence bundle builder was found. | Missing |
| M13.11 Consent & DSAR tooling | No consent registry or data-subject access request/correction/deletion tracking workflow was found. | Missing |

### M13 source evidence reviewed

- `apps/api/src/modules/academic/reports.controller.ts` and `reports.service.ts`: SF5, SF6, SF9 and SF10 report payloads and CSV exports.
- `apps/api/src/modules/enrollment/enrollment.service.ts`: SF1 roster and CSV.
- `apps/api/src/modules/attendance/attendance.service.ts`: SF2 report.
- `apps/api/src/modules/academic/reports.service.ts`: SF9 reads all Grade rows for enrollment/term and does not filter on locked/published state.

## 4. M14 — Analytics, BI & AI

| Requirement | Finding | Status |
|---|---|---|
| M14.1 Role-based dashboards | Role-specific portals and a Super Admin network dashboard exist. Metabase embedding and SSO-per-user dashboards are absent. | Partially complete |
| M14.2 Data warehouse / ETL | No separate analytics warehouse, ETL, nightly refresh or event-driven data pipeline was found. | Missing |
| M14.3 Enrollment funnel analytics | No application → exam → interview → enrolled funnel reporting was found. | Missing |
| M14.4 Metabase report builder & embedding | No Metabase integration or self-service embedded report builder was found. | Missing |
| M14.5 Standard KPI library | Network dashboard calculates enrollment, capacity, collections, attendance and at-risk metrics. No formal DepEd/CHED/PAASCU KPI definitions/library was found. | Partially complete |
| M14.6 At-risk early warning | Network dashboard computes an at-risk count from failing Basic Ed FINAL grades or low 30-day attendance. It does not provide adviser watchlists/recommended actions; College grade signals and behavior/discipline signals are excluded. | Partially complete |
| M14.7 Smart sectioning optimizer | No AI sectioning optimizer was found. | Missing |
| M14.8 Timetable/schedule optimizer | Academic schedule conflict prevention exists, but no constraint optimizer/suggestion engine was found. | Missing |
| M14.9 Enrollment forecasting | No historical/demographic enrollment forecast model was found. | Missing |
| M14.10 OCR enrollment document pipeline | No OCR extraction pipeline was found; admissions documents are stored but not read. | Missing |
| M14.11 LLM parent FAQ chatbot | No campus-grounded LLM FAQ chatbot or privacy/escalation workflow was found. | Missing |
| M14.12 Natural-language school data Q&A | No permission-scoped natural-language analytics query interface was found. | Missing |

### M14 source evidence reviewed

- `apps/api/src/modules/network/network.controller.ts` and `network.service.ts`: per-campus metrics and network totals.
- `apps/api/src/modules/network/network.metrics.ts`: explicit at-risk formula and metric definitions.
- The actual dashboard route is `apps/web/src/app/(admin)/admin/network/page.tsx`.
- Current API module inventory has no dedicated analytics/warehouse/AI module or dedicated analytics verification suite.

## 5. M15 — Extended Campus Suite: deferred by roadmap

All six M15 entries are explicitly P4 Future Scope and are deferred by the original plan: Library, Facilities, Clinic, Guidance, Alumni portal & giving, and the sub-module framework. They are not current P1–P3 launch blockers unless the owner changes the roadmap.

## 6. Important cross-module cautions

- Student portal grade payload and SF9/SF10 report service do not enforce the intended grade publication/lock gate.
- Sacramental records are highly sensitive, currently stored as ordinary fields and returned in the student portal; encryption and disclosure policy are unresolved.
- Emergency announcements are portal-only, not SMS/push.
- No native Android source is present in this I-LEARN repository snapshot; SFC Connect remains a separate audit track.
- The network at-risk formula is a useful starting metric, not a full intervention system.

No application code, schema, production data, credentials, environment variables or production deployment were modified during this review.
