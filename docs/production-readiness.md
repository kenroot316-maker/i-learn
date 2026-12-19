# I-LEARN production readiness and operations

**Last verified:** 2026-12-16 (UTC)
**Production repository:** [kenroot316-maker/i-learn](https://github.com/kenroot316-maker/i-learn)
**Production frontend:** [https://i-learn-ten.vercel.app](https://i-learn-ten.vercel.app)
**Production API:** [https://i-learn-api.vercel.app](https://i-learn-api.vercel.app)

This document supersedes the earlier AASS deployment checklist for the current I-LEARN deployment. It records observed state, not assumed configuration. Historical architecture and feature specifications remain in the numbered planning documents.

## 1. Current production release

The currently inspected production frontend deployment was built from main commit `83dcd51b877ce530638f7bef2b1e2909d6461328` (deployment `dpl_2H7AAuC6gCbrJwQnDzUsjjyswBSv`, READY, created 2026-12-15). The earlier API deployment identifiers below are historical until independently rechecked; do not treat them as the current API release.

| Service | Production deployment | State |
|---|---|---|
| Frontend | `dpl_2WeHp2n1d2JUHmpLxxqNJFMmZ39n` | READY |
| API | `dpl_8oCWNN7oFZ2mTu88wHLuUtKpconT` | READY |

The production API health endpoint returned **HTTP 200**, `status=ok`, and `db=up` during the latest check. The frontend root returned HTTP 200. Portal path smoke checks also returned HTTP 200, but an HTTP 200 on an App Router route shell is not proof that its authenticated client UI rendered or that a user workflow completed. Use the browser-pass and role-based checks for those claims.

- Health: `GET /v1/health`
- Sign in: [I-LEARN sign in](https://i-learn-ten.vercel.app/sign-in)
- Network admin: [Admin portal](https://i-learn-ten.vercel.app/admin)
- Registrar: [Registrar portal](https://i-learn-ten.vercel.app/registrar)
- Faculty: [Faculty portal](https://i-learn-ten.vercel.app/faculty)
- Finance: [Finance portal](https://i-learn-ten.vercel.app/finance)
- Voting: [Vote portal](https://i-learn-ten.vercel.app/vote)
- Account security: [Account settings](https://i-learn-ten.vercel.app/account)

## 2. Build, tests, and dependency security

Historical CI baseline (API runtime-hardening change): Node.js 22 install, production dependency audit, workspace typecheck, **26 API test suites / 411 tests**, and shared/API/web production builds passed in that earlier run. Its all-dependency audit reported 48 high and 0 critical advisories; the production-only audit gate passed. Treat those results as historical, not as validation of the current production commit.

**Current CI status checked 2026-12-16:** the latest run associated with production commit `83dcd51` (run #1872) failed in the first `Typecheck, API tests, and production builds` job; run #1873 was cancelled. The feature-parity documentation branch run #1881 and Tasks sub-feature test branch run #1884 also failed in that same first job, and their PostgreSQL/browser integration jobs were skipped. GitHub's job-log download currently returns `BlobNotFound`, and job summaries contain no step details, so the failing step is not yet identified. Do not claim the current branch has passed CI or that the Tasks end-to-end matrix has run successfully. Resolve this CI blocker before merging or deploying.

The full audit report is uploaded as a 14-day CI artifact when GitHub Actions retains it. Do not equate a clean production dependency audit with a clean developer toolchain.

Routine Dependabot updates are limited to compatible minor/patch versions. Major framework, ORM, React/Next, or compiler migrations require a dedicated branch, migration notes, and full CI/preview verification. Do not merge major updates just because Dependabot opens a PR.

## 3. Live tenant and database state

I-LEARN has its own Neon project, separate from the older SFC-CSR and other legacy projects.

| Item | Observed state |
|---|---|
| Neon project | `cold-cloud-49256663` (`i-learn-db`) |
| Region | `aws-ap-southeast-1` |
| PostgreSQL | 17 |
| Branch | `production` |
| Database | `i_learn` |
| Application role | `i_learn_app` |

The application role was verified as a login role with **no superuser, BYPASSRLS, CREATEDB, or CREATEROLE privileges**.

The live database contains 52 public tables. **48 campus-scoped tables have RLS enabled, forced, and one isolation policy each.** Four shared/relationship tables (Campus, Organization, Person, GuardianStudent) do not have direct RLS; the Person/GuardianStudent access path must continue to be guarded by tenant-scoped Student/Guardian resolution. Do not add ad hoc policies to these tables without reviewing every service path and the network-level use cases.

The current live dataset is a small, partially configured tenant. Counts below were read from the production `i_learn` database on 2026-12-16 using SELECT-only queries:

| Records | Count |
|---|---:|
| Organization | 1 |
| Campus | 1 |
| Users | 4 (all roles/statuses; not a claim that all are active) |
| Students | 4 |
| Academic years / terms | 1 / 4 |
| Sections / subjects / teaching loads / enrollments | 1 / 7 / 7 / 4 |

The campus is **Main Campus** under **I-LEARN Network**. Its `levelTypes` are `{JHS,SHS,COLLEGE}`. The stored `featureFlags` currently enable Standard Elections only; there is no `tasks` entry. The feature-flag contract fails closed, so Academic Tasks, Online Quizzes, Task Analytics, and Attendance ID Scanning are disabled unless explicitly enabled. These counts and settings replace prior readiness snapshots and were rechecked directly against the production branch.
## 4. Feature map and activation status

The application source includes working modules and portals for:

- Identity and administration: authentication, user/staff administration, organizations/campuses, network overview, audit log, account/profile and media.
- Registrar and academics: admissions intake/review, student records, academic year/term setup, sections, subjects, teaching loads, enrollment, gradebook, class-record review, and DepEd-oriented reports.
- Teaching and attendance: faculty workload, grading, academic tasks, attendance sheets, scan sessions and scan ledger.
- Family/student portals: profiles, grades, attendance, schedules, tasks, announcements, fees/payment history, and excuse-letter workflows.
- Finance: assessments, fees, payment recording/allocation and collection reporting.
- Elections: election setup, candidates/positions/officers, eligibility/voter roll, ballot casting, receipt verification and tally-integrity workflow.
- Faith Formation: sacramental records, formation events, retreat attendance and service-hour records.

A source module being present does not mean its campus data, entitlement, external provider, or operating process is configured.

| Feature | Current production status |
|---|---|
| Main Campus | Exists; JHS, SHS, and COLLEGE selected |
| Academic year / terms | 1 academic year and 4 terms exist; active-state selection still requires operational verification |
| Sections / subjects / teaching loads | 1 / 7 / 7 exist |
| Students / enrollments | 4 / 4 exist |
| Admissions public code/windows | No admission code configured |
| Standard Elections | Feature enabled; no election or voters |
| Advanced Elections | Not enabled |
| Academic Tasks | Not enabled (`tasks.enabled` absent); faculty/student/parent UI and API modules exist in source |
| Online Quizzes | Not enabled (`tasks.onlineQuizzes` absent/off) |
| Task Analytics | Not enabled (`tasks.analytics` absent/off) |
| Attendance ID scanning | Not enabled |
| Faith Formation | Off |
| Live payment gateway | Not connected |

Do not unlock gated modules or generate operational records to make dashboard counts look complete. Confirm the academic-year/term state, class assignments, enrollments, faculty ownership and role-specific workflows first. Activate each optional feature only after its readiness checks pass and the owner approves the production change.

## 5. Payment safety

Production mock payments are disabled (`PAYMENTS_MOCK=false`). The mock GCash/Maya paths must not mark an amount as paid without real money moving. No live merchant/provider credentials or webhook integration have been confirmed for this I-LEARN tenant. Until a provider is selected and its credentials, webhook verification, idempotency, reconciliation, official-receipt lifecycle and sandbox tests are in place, use the approved manual accounting workflow and do not represent online payment as live.

## 6. Database safety, retention, and recovery

The current Neon project is on the Free plan with a **six-hour history-retention window**. No manual snapshots or scheduled snapshot policy were present during inspection. The production branch is not protected; Neon rejected an attempt to protect it because the current plan has no remaining protected-branch allowance.

These are real recovery limitations. Do not imply that automatic daily backups or protected-branch rollback are active. Do not upgrade a plan, add paid backup capacity, or change billing without explicit owner approval.

The checked-in schema and production schema still require a formal migration baseline. The production database does not have a Prisma `_prisma_migrations` history table. Therefore:

- Do not run `prisma db push`, `db:seed`, or arbitrary DDL against production.
- Do not change RLS policies, unique indexes, or constraints ad hoc.
- Test schema evolution on an isolated Neon branch first; review the complete schema diff and rollback plan before production.
- Seed scripts are for disposable development environments only, not the live school tenant.

## 7. Release and operational controls

1. Make each change on an isolated branch and open a pull request.
2. Require successful CI: production dependency audit, workspace typecheck, API tests and all production builds.
3. Wait for matching frontend and API Vercel preview deployments to be READY; check their Git commit SHA.
4. Exercise the affected role-based workflow with non-production data. For UI work, use browser rendering/interaction checks, not HTTP status alone.
5. Inspect API runtime errors and logs. Promote only the tested commit to main.
6. Verify the production aliases, API health/database connection, and the specific changed workflow after deployment.
7. Keep the last known-good production deployments available for rollback.

### Known limitations to track

- The local/process rate limiter is a per-instance abuse control; it is not a distributed cross-instance rate limit.
- Password change is available from Account settings. The current signed-in user still needs to perform the change; a deployed feature or passing test does not mean a user's password was changed.
- A password change does not currently revoke already-issued JWTs immediately; existing tokens remain valid until expiry.
- Neon Free-plan history, snapshots and branch protection do not provide a production-grade recovery guarantee.
- Role-based production browser walkthroughs and real-school data workflows still require operational onboarding and acceptance testing.

## 8. Safe first-campus launch order

Use the [current setup checklist](../NEXT-STEPS.md). In order: secure the administrator account; confirm the actual academic level mix; create the real academic year and term; create sections/subjects and teaching loads; provision staff accounts; register and enroll real learners; configure admissions; then create elections only after eligible users exist. Activate optional modules only when the campus is ready to operate them.
