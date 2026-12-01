# Production Preservation and Unification Baseline

**Inspection date:** 2026-12-01  
**Status:** Preservation inventory recorded; integration and production cutover are not authorized by this document.  
**Scope:** Existing AASS/school production deployment, I-LEARN, SFC Connect Android, and their separate Neon databases.

## Non-negotiable preservation rules

1. The existing `sfc-csr.vercel.app` production system and its legacy database remain operational and authoritative for the school's existing records until a replacement is proven complete.
2. Do not delete or overwrite the legacy deployment, legacy database, existing source archives, historical feature branches, or previous fixes.
3. Do not point the Android app or I-LEARN at a different database as a substitute for data migration.
4. Do not merge draft pull requests, run production seed/verification writes, change production schemas, rotate the legacy owner credential, or promote a new school deployment as part of this preservation phase.
5. Any future migration must be additive/rehearsed on isolated QA first, with row-count and relationship reconciliation, backup/restore evidence, and a tested rollback.

## Verified production and repository locations

| Component | Verified location / identifier | Observation |
|---|---|---|
| Legacy AASS school website | `https://sfc-csr.vercel.app` | Domain is assigned to READY deployment `dpl_9jvnBNts4L8oe6E5oVmUqp3hSPRa`; homepage returned HTTP 200. Unauthenticated `/admin` resolves to the sign-in selector. |
| Legacy Neon database | Project `misty-dew-52943732`, Production branch `br-withered-butterfly-b4wtuo78`, database `neondb` | Contains the two-campus school data inventory below. |
| Legacy database preservation branch | `br-holy-wind-b4yiitas`, `preservation-live-state-2026-12-01` | Created from the Production branch at LSN `0/13EC4510`; verified READY, no compute, zero bytes written after creation. |
| Legacy historical snapshot | `snap-bold-night-b4xzd7wl` | Existing manual snapshot from 2026-11-16. A newer manual snapshot request was rejected because the Neon snapshot quota was full. |
| I-LEARN web frontend | `https://i-learn-ten.vercel.app` | Verified domain; homepage returned HTTP 200. |
| I-LEARN API | `https://i-learn-api.vercel.app` | `/v1/health/live`, `/v1/health`, and `/v1/health/ready` returned HTTP 200; readiness reported database up. The API uses the `/v1` prefix, not `/api`. |
| I-LEARN QA API | `https://i-learn-qa-api.vercel.app` | Separate QA endpoint; `/v1/health/ready` returned HTTP 200. |
| I-LEARN Neon database | Project `cold-cloud-49256663`, Production branch `br-wispy-cake-azuskgdx`, database `i_learn` | Separate project/branch from the legacy production database. |
| I-LEARN database snapshot | `snap-steep-firefly-azeewisi` | Manual Production snapshot created 2026-12-01, named `preservation-before-unification-2026-12-01`. |
| I-LEARN source checkpoint | `kenroot316-maker/i-learn`, branch `preservation/main-2026-12-01` | Pins `main` at `4536a086de0141fb8c1ff61f666f48721a3f78b9`. |
| Android source checkpoint | `kenroot316-maker/sfc-connect-android`, branch `preservation/main-2026-12-01` | Pins `main` at `0e835755a95d1ef1fdf319e947f49708fd0dc2c4`. |

## Read-only, tenant-scoped record inventory

Counts were queried on 2026-12-01 through the application runtime roles. The tenant setting was explicitly established for each campus in a read-only transaction. These are aggregate counts only; no student, family, payment, or other personal row values were retrieved.

| Record type | Legacy campus A | Legacy campus B | Legacy total |
|---|---:|---:|---:|
| Campus records | 1 | 1 | 2 |
| Students | 31 | 30 | 61 |
| Enrollments | 30 | 30 | 60 |
| Payments | 13 | 31 | 44 |
| Payment allocations | 16 | 17 | 33 |
| People | 39 | 32 | 71 |
| Users | 19 | 16 | 35 |
| Academic years | 2 | 1 | 3 |
| Sections | 5 | 5 | 10 |
| Subjects | 64 | 30 | 94 |
| Section-subject assignments | 10 | 7 | 17 |
| Grades | 97 | 72 | 169 |
| Assessments | 31 | 30 | 61 |
| Fee items | 6 | 4 | 10 |
| Guardians | 8 | 2 | 10 |
| Guardian-student links | 8 | 3 | 11 |
| Attendance records | 74 | 1 | 75 |
| Elections | 5 | 1 | 6 |
| Election ballots | 12 | 0 | 12 |
| Tasks | 25 | 0 | 25 |
| Task submissions | 6 | 0 | 6 |
| Notifications | 618 | 45 | 663 |
| Formation events | 2 | 0 | 2 |
| Sacrament records | 3 | 0 | 3 |

The I-LEARN Production branch was queried under its application tenant context. It currently has **one Campus and one User**, and zero rows in the checked core learner, enrollment, payment, attendance, grading, election, task, guardian, academic-year, subject/section, notification, and faith-formation tables. This is not evidence that the I-LEARN application code is empty; it means the checked school-record data is not present in that separate Production database.

**Data migration rule:** do not replace the legacy database with the current I-LEARN database. A migration must preserve the 61 existing students and all associated records, identifiers, audit data, payments, attachments, and relationships. Reconcile counts per campus and per table after every rehearsal.

## Schema and feature reconciliation findings

- The two databases are separate Neon projects and separate Production branches.
- A name-level tree inventory shows significant overlap in school-domain tables, but also legacy-only structures such as `CourseSubject`, `Course`, `Department`, `Discount`, `EnrollmentPeriod`, `EnrollmentEvent`, `AssessmentDiscount`, `AssessmentInstallment`, `IdCard`, `LearningMaterial`, `NotificationTemplate`, `OutboundBatch`, `OutboundMessage`, `PaymentPlan`, `PushSubscription`, and `SmsGatewayState`.
- Table-name overlap does **not** prove that column types, nullability, foreign keys, indexes, unique constraints, RLS policies, triggers, or business semantics are compatible. A complete structural diff is still required.
- The I-LEARN API's live health check is green and its Production environment is mapped to the least-privilege `i_learn_app` database role. The legacy school's current running deployment still uses its existing environment snapshot; the prepared `aass_school_runtime` variables apply only to a future deployment.
- The original deployed school source is still not fully recovered. The `sfc-csr` deployment is a Vercel CLI upload, not connected to the I-LEARN repository. Its deployment file inventory was partial and included sensitive/operational artifacts; incomplete or absent files must not be treated as a complete source export.
- The recovered I-LEARN source is not a byte-for-byte substitute for the deployed legacy school website. Exact payment intent/webhook handlers from the legacy production deployment are still a source-recovery dependency. Do not patch or redeploy those handlers from an approximate source.

## Existing development and QA evidence

- I-LEARN's current `main` checkpoint is dated 2026-11-18. Its preservation ref is separate from the open feature branches and draft pull requests.
- The I-LEARN audit on `test/11-role-tenant-qa` records a 176-row original feature traceability inventory: 95 partially complete, 75 missing, and 6 roadmap-deferred; it explicitly records zero as verified Complete at the time of that initial inventory. These are conservative requirement statuses, not a percentage-complete metric for all later work.
- I-LEARN has open feature/security/QA pull requests, including grade publication, sacramental privacy containment, finance verification requirements, network/tenant QA, user directory pagination, notifications, and other improvements. Their presence is not equivalent to merge or release. Review each change and its exact CI evidence before incorporating it.
- The Android main checkpoint records a successful tested app merge on 2026-11-26. The Android role/feature parity audit is a static crosswalk and lists unfinished dedicated workspaces and workflows for Accounting, Faith Formation, HR, governance, full Registrar/SIS, and other functions. Do not claim full 11-role feature parity from a successful APK build alone.
- The Android app must continue to call the authenticated I-LEARN HTTPS API; it must never connect directly to Neon/PostgreSQL. Production writes must be initiated only by a signed-in human user. Automated QA must use isolated QA data.

## Required sequence before a unified production cutover

1. **Recover legacy source:** obtain the exact archive used for the current `sfc-csr` Production upload or reconnect its original Git repository. Preserve this source immutably before editing.
2. **Inventory legacy behavior:** extract all runtime routes, API handlers, assets, background jobs, payment callbacks, environment dependencies, schema/migrations, roles, and deployed feature flags.
3. **Structural reconciliation:** diff legacy and I-LEARN schemas at the column/constraint/index/RLS/trigger level. Map every legacy table and important workflow, including the legacy-only structures above.
4. **Feature reconciliation:** compare all working legacy features and fixes against I-LEARN's feature catalog, implementation, test evidence, and Android parity matrix. No existing feature may be silently dropped.
5. **Migration rehearsal:** create a disposable target branch, build an idempotent migration/import, and reconcile per-campus row counts, foreign keys, unique keys, financial balances, audit history, document/file references, and authentication identities. Test repeat, partial failure, resume, and rollback.
6. **End-to-end QA:** verify all 11 roles, JHS/SHS/College behavior, campus isolation, payments, grades, elections, attendance, tasks, admissions, family portal, reporting, notifications, mobile workflows, and recovery.
7. **Cutover readiness:** capture final backup/snapshot, validate rollback deployment and DB path, review secrets and runtime privileges, and obtain explicit release approval.
8. **Retirement:** only after stable production acceptance may any old deployment or branch be considered for retirement, with separate explicit approval.

## Actions performed in this preservation pass

- Created a current no-compute legacy database branch; verified it READY.
- Created a current I-LEARN Production manual snapshot.
- Created independent GitHub preservation branches for I-LEARN and Android at their exact current `main` commit SHAs.
- Verified the legacy public site, I-LEARN frontend, live I-LEARN API readiness, and QA API readiness.
- Retrieved aggregate record counts via application tenant context.
- No production school records were written or deleted by this pass.
- No application deployments, production schema migrations, production branch swaps, payment operations, code merges, or legacy credential rotations were performed by this pass.

## Current hard blocker

The exact source archive or original Git repository used for the live `sfc-csr` school deployment is required to complete a safe source-level feature and migration reconciliation. Without it, a new deployment could omit legacy routes, payment behavior, fixes, assets, or operational jobs. Keep the existing production deployment and database intact while source recovery is completed.
