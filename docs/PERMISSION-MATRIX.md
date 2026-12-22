# Permission Matrix — role × module × action

Rebuild v2 deliverable (GROK-REBUILD-V2 §1 C4). This documents what the API
**enforces today**, not what it should do someday — every row cites the
controller (and the role constant) that implements it. If the table and the
code disagree, the code wins and this file is stale.

## How to read this

- `✅` — allowed by the route's `@Roles(...)` guard.
- `🔒` — passes the route guard but is **narrowed inside the service** (own
  load / own campus / own data / state machine).
- `—` — rejected by the route guard (403).

Role abbreviations (`enum Role`, `apps/api/prisma/schema.prisma`):

| Abbr | Role | Seat |
|------|------|------|
| SA | `SUPER_ADMIN` | Network owner (cross-campus) |
| CA | `CAMPUS_ADMIN` | Campus owner |
| REG | `REGISTRAR` | Records & enrollment desk |
| PRIN | `PRINCIPAL` | Basic-Ed leadership |
| DEAN | `DEAN` | College leadership |
| FAC | `FACULTY` | Teacher |
| ACCT | `ACCOUNTING` | Finance office |
| FFC | `FFC` | Faith formation coordinator |
| HR | `HR_OFFICER` | Network people ops |
| STU | `STUDENT` | Learner portal |
| PAR | `PARENT` | Parent portal |

## Cross-cutting rules (apply to every row below)

1. **Tenant boundary is RLS, not route logic.** Campus-scoped tables carry a
   PostgreSQL row-level-security policy pinning reads/writes to the caller's
   campus (`x-tenant-id` header → `app.tenant_id`; see `scripts/db/001-rls.sql`).
   Services enter it through `withTenant()` (`apps/api/src/common/with-tenant.ts`).
   Network roles (SA, HR) cross campuses by switching the tenant context.
2. **Route roles are the coarse gate; the service refines.** `@Roles` cannot
   express "your own load" or "only when REVIEWED" — those live in the service
   and are marked 🔒 here.
3. **Feature flags gate before roles.** Campus-level flags (e.g. Faith
   Formation, Tasks) return 403 from *every* route of the module — reads
   included — when off for the active campus.
4. **Every governance action is audited** with actor name + before/after meta
   (`apps/api/src/modules/audit/audit.service.ts`), e.g. `grade.finalized`,
   `grade.review_reviewed`, `grade.locked`, `grade.unlocked` (break-glass),
   `grade.unlock_requested`, `grade.unlocked_via_request`.

---

## Grading — `apps/api/src/modules/grading/grading.controller.ts`

Constants: `GRADE_READ`, `GRADE_WRITE`, `GRADE_APPROVE`, `GRADE_UNLOCK_BREAK_GLASS`,
`GRADE_META_READ` (= `GRADE_READ` + STUDENT, PARENT — subject metadata only, no grades).
FACULTY ownership: `GradingService.resolveScope()` refuses any load whose
`SectionSubject.facultyId ≠ caller.sub` (`grading.service.ts`).

The class-record state machine (C3): `DRAFT ──finalize──▶ FINALIZED ──review──▶ REVIEWED ──lock──▶ LOCKED`.
A locked record reopens only via an APPROVED unlock request (or SA/CA
break-glass), after which the record is re-finalized and re-reviewed.

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | ACCT | FFC | HR | STU | PAR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| View gradebook sheet — `GET /grading/sheet` | ✅ | ✅ | ✅ | ✅ | ✅ | 🔒 own loads | — | — | — | — | — |
| Encode scores (batch) — `POST /grading/scores` | ✅ | ✅ | ✅ | — | — | 🔒 own loads; 409 while term locked | — | — | — | — | — |
| Finalize (compute/transmute finals) — `POST /grading/finalize` | ✅ | ✅ | ✅ | — | — | 🔒 own loads; 409 while locked | — | — | — | — | — |
| Lock term — `POST /grading/lock` | ✅ | ✅ | ✅ | — | — | 🔒 own loads; 409 unless record is REVIEWED | — | — | — | — | — |
| Break-glass unlock — `POST /grading/unlock` | 🔒 break-glass, audited | 🔒 break-glass, audited | — | — | — | — | — | — | — | — | — |
| Class-record review queue — `GET /grading/reviews` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | — | — | — |
| Mark record reviewed — `POST /grading/review/reviewed` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | — | — | — |
| Request unlock (teacher) — `POST /grading/unlock-requests` | ✅ | ✅ | ✅ | — | — | 🔒 own loads; only when locked; one PENDING per load+term | — | — | — | — | — |
| View unlock requests — `GET /grading/unlock-requests` | ✅ | ✅ | ✅ | ✅ | ✅ | 🔒 sees only own requests | — | — | — | — | — |
| Decide unlock request — `POST /grading/unlock-requests/:id/decide` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | — | — | — |
| Subject metadata (weight families / MAPEH grouping) — `GET /grading/subject-groups` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | ✅ | ✅ |

State-machine 409s (not role denials) to expect in the UI:
`lockBlocker` → *"Principal/Registrar review required before lock"*;
`reviewBlocker` → *"must be finalized before it can be reviewed"*;
duplicate unlock request → *"already pending approval"*;
already-decided request → *"has already been decided"*.

**Tasks → gradebook bridge (H1, deliberate design).**
`POST /tasks/:id/push-to-gradebook` writes task aggregates onto the existing
`Grade` component rows through `pushComponentAggregate()`
(`grading.service.ts`): it reuses the same `resolveScope()` ownership and
`assertUnlocked()` gate as manual entry, and the audit row carries
`sourceTaskId`. Grades are never silently auto-synced — a teacher previews
(`GET /tasks/:id/push-preview`), then pushes.

## Academic setup — `apps/api/src/modules/academic/academic.controller.ts`

Constants: `ACADEMIC_READ`, `ACADEMIC_WRITE` ("leadership is read-only").

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| View years/terms/sections/subjects/faculty/loads — `GET academic/*` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Create/edit years, terms, sections, subjects — `POST/PATCH academic/*` | ✅ | ✅ | ✅ | — | — | — | — |
| Assign teaching loads (with faculty/room/time conflict check) — `POST/PATCH academic/loads*` | ✅ | ✅ | ✅ | — | — | — | — |
| Post an academic announcement — `POST academic/announcements` | ✅ | ✅ | ✅ | — | — | — | — |
| Registrar overview (enrollment counts per level + one day's attendance) — `GET academic/overview` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Campus Pulse leadership aggregate (+ CSV twin) — `GET academic/campus-pulse(.csv)` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |

## College — `apps/api/src/modules/college/college.controller.ts`

Constants: `COLLEGE_READ` (SA, CA, REG, PRIN, DEAN, FAC), `COLLEGE_WRITE` (SA, CA, REG,
DEAN — "deans run the college"), `OFFICER_WRITE` (= `COLLEGE_WRITE` + FAC).
Service narrowing (`college.service.ts`): a FACULTY caller may save the officer slate
of — and read the roster of — only a section they teach this term or advise
(`assertSectionAuthority`); the PROGRAM_LEVEL/DEPARTMENT officer scopes and every
department/course write stay `COLLEGE_WRITE` (`assertCollegeAuthority`). Officer saves
are roster-locked: every picked student must be ENROLLED in the unit's sections
(`assertEnrolledIn`). Writes audit `college.*` after commit.

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| List departments / courses / officers / department students — `GET academic/departments`, `GET academic/courses`, `GET academic/officers`, `GET academic/department-students` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Create / edit departments and courses; link legacy sections to courses — `POST/PATCH academic/departments*`, `POST academic/departments/link-sections`, `POST/PATCH academic/courses*` | ✅ | ✅ | ✅ | — | ✅ | — | — |
| Save a class-officer slate / delete an officer — `POST academic/officers`, `DELETE academic/officers/:id` | ✅ | ✅ | ✅ | — | ✅ | 🔒 own/advisee section only; roster-locked | — |
| One section's enrolled roster (the officers picker) — `GET academic/sections/:id/roster` | ✅ | ✅ | ✅ | ✅ | ✅ | 🔒 own/advisee section only | — |

## DepEd reports — `apps/api/src/modules/academic/reports.controller.ts`

Constants: `REPORTS_ROLES`, `REMARKS_ROLES` (= reports + FACULTY).

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| SF9 / SF10 / SF5 / SF6 — print (JSON) + CSV — `GET academic/reports/sf*` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| SF9 remarks suggestion — `GET academic/reports/remarks-suggestion` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Honors sheet (DO 36 s. 2016 award computation) — `GET academic/reports/honors` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |

## Early warning / at-risk — `apps/api/src/modules/academic/reports.controller.ts`

A second controller class in the reports file (`EarlyWarningController`) — the frozen C-b
contract paths hang off `/academic`, not `/academic/reports`. No service ring beyond the
route; tenant scoping is RLS.

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| At-risk watchlist (grade and/or attendance flags), JSON + CSV — `GET academic/at-risk(.csv)` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |

Constant: `AT_RISK_ROLES` = SA, PRIN, REG, DEAN, CA — the registrar desk plus the
principal's early-warning duty.

## Enrollment — `apps/api/src/modules/enrollment/enrollment.controller.ts`

Constants: `ENROLLMENT_READ`, `ENROLLMENT_WRITE` ("movement is a registrar act").

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| Read enrolled learners, learner 360°, candidates, SF1 (+CSV) — `GET enrollment/*` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Enroll / batch-enroll / transfer-section — `POST enrollment`, `POST enrollment/batch`, `PATCH enrollment/:id` | ✅ | ✅ | ✅ | — | — | — | — |
| Bulk CSV import (dry-run wizard) — `POST enrollment/import` | ✅ | ✅ | ✅ | — | — | — | — |
| Wave-6 seasons: periods list + season/campus stats — `GET enrollment/periods`, `GET enrollment/periods/:id/stats`, `GET enrollment/stats` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Wave-6 seasons: create/edit periods; promote returning learners — `POST/PATCH enrollment/periods*`, `POST enrollment/promote` | ✅ | ✅ | ✅ | — | — | — | — |
| Wave-6 masterlist (school-wide SF1 roll-up; CSV export audited, 5000-row cap) — `GET enrollment/masterlist(.csv)` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Learner directory (one row per learner) — `GET enrollment/students` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Transferee credit evaluation (read) — `GET enrollment/students/:id/transferee-evaluation` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Transferee credit evaluation (save) — `POST enrollment/students/:id/transferee-evaluation` | ✅ | ✅ | ✅ | — | — | — | — |

## Admissions — `apps/api/src/modules/admissions/admissions.controller.ts`

Constants: `ADMISSIONS_READ`, `ADMISSIONS_WRITE`. Public, unauthenticated
applicant routes live separately in `admissions.public.controller.ts`
(apply by campus code + reference number; document upload/defer/declare).

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| View windows, applications, checklist — `GET admissions/*` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Decide / reopen application — `POST admissions/applications/:id/decision|reopen` | ✅ | ✅ | ✅ | — | — | — | — |
| Rotate campus admission code — `POST admissions/campus-code/rotate` | ✅ | ✅ | ✅ | — | — | — | — |
| Checklist config CRUD — `POST/PATCH/DELETE admissions/*requirements*` | ✅ | ✅ | ✅ | — | — | — | — |
| Document verdicts (RECEIVED/REJECTED/WAIVED) — `POST …/documents/:documentId/status` | ✅ | ✅ | ✅ | — | — | — | — |

## Attendance — `apps/api/src/modules/attendance/attendance.controller.ts`

Constants: `ATTENDANCE_READ` = `ATTENDANCE_WRITE` = `ATTENDANCE_SCAN`
(a scanner operator is deliberately broader than "owns the class"; learners
and parents are excluded), `ATTENDANCE_OVERSIGHT`.

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | …rest |
|---|---|---|---|---|---|---|---|
| Roster, mark, summary, SF2, class sessions, gate scan — `GET/POST attendance/*` | ✅ | ✅ | ✅ | ✅ | ✅ | 🔒 own sections (service) | — |
| Whole-campus staff attendance — `GET attendance/staff` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Own staff attendance record — `GET attendance/staff/me` | any authenticated account (no `@Roles`) — the service returns only the caller's own rows 🔒 self |||||||
| NFC ID-card registry — `GET attendance/cards` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Gate lookup (Android NFC app) — `GET attendance/cards/resolve/:cardUid` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Register / re-issue a card — `POST attendance/cards` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Revoke a lost card — `DELETE attendance/cards/:id` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Staff badge scan at a gate — `POST attendance/staff/scan` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| Scan ledger + kiosk ticker — `GET attendance/scan-log`, `GET attendance/scans/recent` | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |

*(The specific Phase-2/C14 rows above refine the catch-all first row; where they name a
narrower ring — card issue/revoke, the scan ledger — the specific row wins.)*

## Finance — `apps/api/src/modules/finance/finance.controller.ts`

Constant: `FINANCE_ROLES` = ACCT, SA, CA. Student/parent self-service payments
live in `portal/portal.controller.ts` (`POST portal/me/payments`,
`POST portal/me/payments/:id/confirm` — STU, PAR).

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | ACCT | …rest |
|---|---|---|---|---|---|---|---|---|
| Overview, fee items CRUD — `GET/POST/PATCH finance/*` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Assessments (single + bulk preview/bulk by section/grade level) — `GET/POST finance/assessments*` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Record/confirm/refund payments — `POST finance/payments*` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Void / reissue receipt — `POST finance/payments/:id/void` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Collections & aging reports (+CSV) — `GET finance/reports/*` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Payment plans CRUD — `GET/POST/PATCH finance/payment-plans*` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Discounts CRUD — `GET/POST/PATCH finance/discounts*` | ✅ | ✅ | — | — | — | — | ✅ | — |
| One assessment detail + plan regeneration — `GET finance/assessments/:id`, `POST finance/assessments/:id/regenerate-plan` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Compose pickers: academic years, sections — `GET finance/academic-years`, `GET finance/sections` | ✅ | ✅ | — | — | — | — | ✅ | — |
| Learner statement of account — `GET finance/students/:studentId/statement` | ✅ | ✅ | — | — | — | — | ✅ | STU 🔒 own, PAR 🔒 own children (`assertStatementAccess`) |

## Audit — `apps/api/src/modules/audit/audit.controller.ts`

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | HR | …rest |
|---|---|---|---|---|---|---|---|---|
| Read audit trail — `GET audit` | ✅ | ✅ | — | ✅ | — | — | ✅ | — |
| CSV export — `GET audit/export` | ✅ | ✅ | — | ✅ | — | — | ✅ | — |

PRINCIPAL audit access is the rebuild-v2 C4/C5 decision: the principal signs
off class records, so the principal can see the governance trail behind them.

## Users — `apps/api/src/modules/users/users.controller.ts`

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | HR | …rest |
|---|---|---|---|---|---|---|---|---|
| List users — `GET users` | ✅ | 🔒 own campus only | — | — | — | — | ✅ | — |
| Create user — `POST users` | ✅ | 🔒 campus roles only; cannot create network roles | — | — | — | — | — | — |
| Update user (role/campus/active/reset) — `PATCH users/:id` | ✅ | 🔒 own campus, never network roles | — | — | — | — | — | — |
| Cross-campus learner directory — `GET users/network/learners` | 🔒 org-clamped (`networkCampuses`); each campus probed inside its own RLS tenant session | — | — | — | — | — | — | — |
| Cross-campus learner transfer — `POST users/network/learners/:id/transfer` | 🔒 target must be a same-org campus; closes enrollments, moves the Student row via the audited SECURITY DEFINER `aass_network_transfer_student` | — | — | — | — | — | — | — |

## Tenancy — `apps/api/src/modules/tenancy/tenancy.controller.ts`

| Action (route) | SA | CA | HR | …rest |
|---|---|---|---|---|
| Create/list organizations — `POST/GET tenancy/organizations` | ✅ | — | — | — |
| Create campus — `POST tenancy/campuses` | ✅ | — | — | — |
| Edit campus / feature flags — `PATCH tenancy/campuses/:id` | ✅ | — | — | — |
| Rename organization (N3, audited) — `PATCH tenancy/organizations/:id` | ✅ | — | — | — |
| Copy feature flags campus-to-campus (N5, audited) — `POST tenancy/campuses/:id/flags/copy` | 🔒 source must be a same-org campus (`assertFlagsCopySource`) | — | — | — |
| List campuses — `GET tenancy/campuses` | any authenticated user (no `@Roles`; needed by campus pickers) ||||
| Campus detail (live counts) — `GET tenancy/campuses/:id` | ✅ | 🔒 own campus only | ✅ | — |

## Announcements — `apps/api/src/modules/announcements/announcements.controller.ts`

| Action (route) | Who |
|---|---|
| Read feed + active class suspension — `GET announcements`, `GET announcements/suspension/active` | All roles (`ALL_ROLES`); audience-filtered per role in the service |
| Publish announcement — `POST announcements` | SA, CA |
| Post class-suspension notice — `POST announcements/suspension` | SA, CA, REG, PRIN |
| Delete — `DELETE announcements/:id` | Guard passes all roles, but the **service** allows only the author, SA, or the owning campus's CA (403 otherwise) |

## Notifications inbox — `apps/api/src/modules/notifications/notifications.controller.ts`

Read/mark routes carry NO `@Roles()` on purpose (the same convention as `GET/PATCH
profiles/me`): every signed-in role sweeps its own inbox, and the service pins every
query to `userId = caller.sub`. Only the campus broadcast is restricted.

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | ACCT | FFC | HR | STU | PAR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Inbox list, unread-count, mark all read, mark one read — `GET notifications`, `GET notifications/unread-count`, `POST notifications/read-all`, `POST notifications/:id/read` | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self | 🔒 self |
| Campus broadcast into every inbox on the campus (audited) — `POST notifications/announce` | ✅ | ✅ | ✅ | — | — | — | — | — | — | — | — |

## Outreach (parent messaging) — `apps/api/src/modules/notifications/outreach.controller.ts`

Constants: `OUTREACH_SENDERS` (SA, CA, REG, ACCT — the research spec's FINANCE_OFFICER
is this system's ACCOUNTING), `TEMPLATE_WRITERS` (SA, CA), `CONSENT_WRITERS`
(SA, CA, REG), `STAFF_ROLES` (every role except STU/PAR). The route rings are the coarse
gate; the per-category matrix is `assertCanSend` (`outreach.rules.ts`): EMERGENCY is
CAMPUS_ADMIN/SUPER_ADMIN only, REGISTRAR is OPERATIONAL/ANNOUNCEMENT only, ACCOUNTING is
OPERATIONAL only, and AUTOMATED is refused for every human role (400 — system triggers
only). Batches and delivery logs are campus-scoped in the service; every mutation audits
after commit.

| Action (route) | SA | CA | REG | PRIN | DEAN | FAC | ACCT | FFC | HR | STU | PAR |
|---|---|---|---|---|---|---|---|---|---|---|---|
| List templates — `GET notifications/templates` | ✅ | ✅ | ✅ | — | — | — | ✅ | — | — | — | — |
| Create / edit templates — `POST/PATCH notifications/templates*` | ✅ | ✅ | — | — | — | — | — | — | — | — | — |
| Outreach log: list batches / one batch + delivery log (recipients masked) — `GET notifications/batches`, `GET notifications/batches/:id` | ✅ | ✅ | ✅ | — | — | — | ✅ | — | — | — | — |
| Compose + send a batch — `POST notifications/batches` | ✅ incl. EMERGENCY | ✅ incl. EMERGENCY | 🔒 OPERATIONAL/ANNOUNCEMENT only | — | — | — | 🔒 OPERATIONAL only | — | — | — | — |
| Flush remaining QUEUED rows of a batch — `POST notifications/batches/:id/flush` | 🔒 campus-scoped | 🔒 campus-scoped | 🔒 campus-scoped | — | — | — | 🔒 campus-scoped | — | — | — | — |
| Flip a guardian's per-channel consent flags (DPA opt-out recorded) — `PATCH notifications/consent/:guardianId` | ✅ | ✅ | ✅ | — | — | — | — | — | — | — | — |
| Reach estimate for the compose screen — `GET notifications/audience-preview` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Which adapter is live per channel — `GET notifications/providers` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |

## Tasks (M17) — `apps/api/src/modules/tasks/tasks.controller.ts`

**Ownership note — no `@Roles()` on these routes, and that is deliberate.**
The real rule is "are you this load's faculty?", a row-level fact
(`SectionSubject.facultyId`) that static route metadata cannot read. Every
handler authorizes inside the service via `resolveLoad()` — the same ownership
column `resolveScope()` reads for grading and attendance — so an admin who
genuinely teaches a class is not locked out, and one who does not is not waved
through. Feature gates (`tasks`, `tasks.onlineQuizzes`, `tasks.analytics`) are
likewise first-in-service. Learners use the sibling `student/tasks` routes,
narrowed to their own submissions in the service.

| Action | Who |
|---|---|
| All teacher routes (loads, tasks, boards, quizzes, grading, analytics, `push-to-gradebook`) | the load's FACULTY (resolved per-request), regardless of role seat |
| `POST /tasks/:id/push-to-gradebook` | additionally governed by the grading state machine — refused while the term is locked; audited with `sourceTaskId` |

**Oversight read:** `resolveLoad(mode: 'read')` additionally admits `OVERSIGHT_ROLES`
= SA, CA — they may VIEW any load's boards on the selected campus; author-mode
(create/edit/grade) stays faculty-of-load only (`tasks.service.ts`).

## Materials (S22) — `apps/api/src/modules/tasks/materials.controller.ts`

Two classes, both NO `@Roles()` by design — the same `resolveLoad()` ownership model as
the Tasks section above, under the same `tasks` feature flag. `/tasks/loads/:loadId/materials`
is what a teacher manages; `/student/materials` is what a learner sees.

| Action | Who |
|---|---|
| Author routes — `GET/POST tasks/loads/:loadId/materials`, `PATCH tasks/materials/:id`, `POST tasks/materials/:id/archive`, `POST tasks/materials/:id/unarchive` | the load's FACULTY — 🔒 own-load ownership in service (`loadOf` / `materialOfAuthor`); the list view also admits oversight SA, CA (`resolveLoad` mode `read`) |
| Learner read — `GET /student/materials` | STUDENT — 🔒 own enrolled sections' visible materials only (the service resolves the caller's Student row) |

## Other modules (one-line contracts)

| Module (file) | Contract |
|---|---|
| Profiles — `profiles/profiles.controller.ts` | Read: SA, HR, CA, REG, PRIN, DEAN, FAC; PAR narrowed to their children in-service. Edit official records: SA, CA, REG. Everyone edits their own `GET/PATCH profiles/me`. |
| Portal — `portal/portal.controller.ts` | STU self-service (`/me/*`); PAR reads children; STU+PAR submit/confirm own payments. |
| Excuses — `excuses/excuses.controller.ts` | PAR submits + reads own; decide (approve/reject → attendance EXCUSED): `EXCUSE_REVIEWER_ROLES` = FAC, REG, PRIN, DEAN, CA, SA. SUPER_ADMIN may also submit, for any student on the selected campus (testing convenience; the student must exist on that campus). |
| Faith formation — `faith/faith.controller.ts` | `FAITH_ROLES` = FFC, SA, CA (+ campus feature flag). |
| Network dashboard — `network/network.controller.ts` | SA, HR only. |
| Elections — `elections/elections.controller.ts` | No `@Roles()` by design (documented in-file); committee ownership resolved in-service; voting restricted to eligible STUDENTs. `MANAGER_ROLES` = SA, CA, REG administer any election on the selected campus without being committee. |
| Students — `students/students.controller.ts` | List: SA, CA, REG, PRIN, DEAN, FAC, ACCT (ACCT needs the picker for assessments). Create: SA, CA, REG. |
| Media — `media/media.controller.ts` | Upload: any authenticated user, but kinds beyond AVATAR/TASK_SUBMISSION are `ADMIN_ROLES` = SA, CA, REG, PRIN, DEAN only; delete = the uploader or `ADMIN_ROLES` (campus-scoped); reads via short-lived signed URLs. |
| Health — `health/health.controller.ts` | Public probe (`{"status":"ok","db":"up"}`). |
| Auth — `auth/auth.controller.ts` | `POST login` public; `GET me` self. |

---

*Maintained by the grades/permissions work package (rebuild v2 WP-1). Update
this file in the same change that touches any `@Roles(...)` constant above.*
