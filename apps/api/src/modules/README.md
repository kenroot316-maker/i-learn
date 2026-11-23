# I-LEARN API — Current Module Map

The API is a NestJS modular monolith. This file describes the module directories
and controller entry points that exist in the current source tree. It is a
source inventory, not a claim that every route, workflow, or permission has
passed integration testing.

| Module | Directory | Controller entry points | Main responsibility represented in the source |
|--------|-----------|--------------------------|-----------------------------------------------|
| Academic | `modules/academic` | `academic.controller.ts`, `reports.controller.ts` | Academic years, terms, sections, subjects, teaching loads, and academic reports |
| Admissions | `modules/admissions` | `admissions.controller.ts`, `admissions.public.controller.ts` | Public application intake, document submission, registrar review, decisions, and requirements |
| Announcements | `modules/announcements` | `announcements.controller.ts` | Campus/network announcements and class-suspension notices |
| Attendance | `modules/attendance` | `attendance.controller.ts` | Attendance rosters, marks, sessions, scan stations, scan logs, and staff attendance |
| Audit | `modules/audit` | `audit.controller.ts` | Audit feed and CSV export |
| Auth | `modules/auth` | `auth.controller.ts` | Sign-in, current session, and password change |
| Elections | `modules/elections` | `elections.controller.ts` | Election setup, candidate/officer management, voting, verification, and results |
| Enrollment | `modules/enrollment` | `enrollment.controller.ts` | Enrollment records, student directory, and enrollment reporting |
| Excuses | `modules/excuses` | `excuses.controller.ts` | Family excuse submissions, review queues, and decisions |
| Faith | `modules/faith` | `faith.controller.ts` | Sacraments, formation events, attendance, service logs, and faith reports |
| Finance | `modules/finance` | `finance.controller.ts` | Fee items, assessments, payments, statements, refunds, and financial reports |
| Grading | `modules/grading` | `grading.controller.ts` | Gradebook writes, finalization, review, locking, and unlock requests |
| Health | `modules/health` | `health.controller.ts` | Service health, readiness, and liveness endpoints |
| Media | `modules/media` | `media.controller.ts` | Authenticated media upload, removal, signed URLs, and serving |
| Network | `modules/network` | `network.controller.ts` | Organization/network summary |
| Notifications | `modules/notifications` | `notifications.controller.ts` | Per-user inbox, read state, push-installation registration, and campus announcements |
| Portal | `modules/portal` | `portal.controller.ts` | Student self-service and parent linked-child portal endpoints |
| Profiles | `modules/profiles` | `profiles.controller.ts` | Current-user profile and authorized person-profile read/update endpoints |
| Students | `modules/students` | `students.controller.ts` | Student directory and student creation entry points |
| Tasks | `modules/tasks` | `tasks.controller.ts` | Faculty task authoring/grading and student task/submission endpoints (two controller prefixes in one file) |
| Tenancy | `modules/tenancy` | `tenancy.controller.ts` | Organization/campus administration and school controls |
| Users | `modules/users` | `users.controller.ts` | User directory, account creation/update, and administrative password reset |

## Shared infrastructure

Common API infrastructure lives in `src/common`, including Prisma access,
tenant context, the `withTenant()` transaction helper, rate limiting, API
security helpers, and CSV utilities.

## Authorization and verification notes

- Most protected module controllers declare `JwtAuthGuard` and
  `RolesGuard` at controller level. Auth and public admissions have distinct
  access patterns; health endpoints are operational probes.
- Controller decorators are only one layer of authorization. Service-level
  ownership, campus scope, record relationships, feature flags, and database
  row-level security must also be reviewed.
- This map intentionally does not replace the role × module × action ×
  record-scope permission matrix or the authenticated integration tests.
- A route's presence here does not mean its workflow is complete or release
  verified. Consult `docs/engineering/REMAINING-DEEP-AUDIT-2026-11-22.md`
  for unresolved governance, privacy, security, and release gates.
