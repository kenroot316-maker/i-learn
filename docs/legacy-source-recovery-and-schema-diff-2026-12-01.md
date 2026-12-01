# Legacy Source Recovery and Production Schema Difference Report

**Inspection date:** 2026-12-01  
**Branch:** `integration/preservation-baseline-2026-12-01`  
**Purpose:** Record the new source-recovery leads and read-only production schema comparison.  
**Status:** Investigation only; no migration or production data/schema changes.

## 1. Recovery lead: preserved Vercel redesign sandbox

A stopped persistent sandbox named `aass-redesign-preview` was found in the legacy `sfc-csr` Vercel project. Its snapshot was still available and was resumed for read-only inspection.

- Vercel project: `prj_SfSbS0htOVKeuNqTfgdIQTa7u2cc`
- Snapshot inspected: `snap_ijiTqp7qbAcIhz9Dw1THp93zdgX1`
- Snapshot filesystem contained `/vercel/aass-project.zip` (44,340,630 bytes, modified 2026-11-16 12:25 UTC).
- SHA-256 of that ZIP: `e9df0a2caf18999fe7386e4ece233b55b0a0561cad62d09177376155895e0d78`.
- ZIP contains 2,137 entries and a monorepo layout with `apps/api`, `apps/web`, `packages`, `docs`, `scripts`, and `infra`.
- Its root manifest identifies it as `aass@0.1.0`, with workspaces `packages/*` and `apps/*`.
- The same sandbox working directory also contained `aass-redesign`, whose root manifest identifies it as `i-learn@0.1.0`.
- The ZIP did not contain any path matching `AASS_Web_Source_2026-11-09`, `AASS_Hub_V3`, or `v250_Recovered_Source`.

This is a useful related AASS monorepo/rewrite snapshot, but it is not proven to be the exact source used for the current production deployment. Its date and monorepo layout differ from the legacy production deployment's inspected `src/src/app` bundle paths. Do not deploy it over the live site or treat its payment module as the current production handlers.

The archive includes an `.env` filename. No environment file, credential file, token, private key, database file, or secret value was opened or copied. Do not publish or commit this ZIP as-is.

## 2. Remaining source archive leads in the live deployment

The READY legacy production deployment remains `dpl_9jvnBNts4L8oe6E5oVmUqp3hSPRa`.

Its partial source inventory (486 of 2,767 files returned) lists both:
- `src/download/AASS_Web_Source_2026-11-09.zip`
- `src/download/AASS_Hub_V3.1_Source.zip`

Vercel's deployment-file content response omits approximately 1.32 million characters for the first ZIP and 415 thousand characters for the second, so neither binary could be materialized from that response. The inventory is explicitly incomplete; 2,281 files are omitted and numerous source directories are partial.

A separate older READY `aass-web` deployment (`dpl_BkYDeH67kvUvWYnPPdQL7DYhH4F5`) has a monorepo-like source inventory with `apps/api/src/modules/finance/gateway`, but its file tree is also partial (447 of 1,174 files, including omitted files in the Finance gateway directory). It is an older deployment and cannot be assumed to match current Production.

The Library ZIP listing and title search did not find either exact legacy source archive. The available ZIPs are unrelated I-LEARN/Android/runner/QA artifacts.

**Conclusion:** source recovery is still incomplete. The exact archive or original Git repository used for current `sfc-csr` Production remains required before a clean replacement or a source-complete migration can be authorized.

## 3. Read-only structural differences between Production databases

These comparisons used Neon catalog metadata only; no personal row values were retrieved and no data/schema was modified.

### 3.1 Table-level differences

| Table | Legacy Production difference from I-LEARN Production | Migration implication |
|---|---|---|
| `Campus` | Legacy includes `address`, `city`, `email`, `phone`, and `status`; these are absent in I-LEARN. | Preserve campus identity/contact/status fields in an explicit target mapping. |
| `User` | Legacy includes `majorCourseId`; I-LEARN includes `sessionGeneration` instead. | Map legacy course assignment and initialize/derive session generation without invalidating existing identities. |
| `Student` | Same columns, nullability, indexes, and foreign-key shape in the compared metadata. | Still verify all referenced IDs, RLS, and row counts before transfer. |
| `Person` | Same columns, nullability, and principal FK/index shape in the compared metadata. | Structurally aligned in this pass, but its RLS posture differs (see below). |
| `Enrollment` | Legacy includes `previousEnrollmentId` (self-reference) and `source`; both are absent in I-LEARN. | Preserve enrollment movement lineage and source semantics. |
| `Payment` | Legacy includes `gatewayProvider`, `gatewayRef`, and `receiptSentAt`; I-LEARN lacks these columns. Legacy has a unique `(campusId, orNumber)` index and a `gatewayRef` unique index; I-LEARN has global `orNumber` uniqueness and no gateway-reference index. | Financial cutover is blocked until payment lifecycle, provider idempotency, receipt allocation, and OR uniqueness are reconciled. Do not copy payments using a naive insert. |
| `PaymentAllocation` | Same columns, nullability, and FK shape in the compared metadata. | Still reconcile payment/allocation totals and source-payment/assessment relationships. |
| `Grade` | Legacy includes `remedialRating` and `remedialTakenAt`; absent in I-LEARN. | Preserve remedial grading outcomes or implement a reviewed equivalent. |
| `Section` | Legacy includes `courseId` and a FK to `Course`; absent in I-LEARN. | Preserve college course-to-section association and map to the target academic model. |
| `CourseSubject` | Exists in legacy (with tenant RLS) but no corresponding table exists in I-LEARN Production. | Identify dependent legacy functionality before migration; do not drop or silently flatten these relations. |

Additional legacy-only tables identified in the earlier tree comparison include `AssessmentDiscount`, `AssessmentInstallment`, `ClassOfficer`, `Course`, `CrashReport`, `Department`, `DeviceReport`, `Discount`, `EnrollmentEvent`, `EnrollmentPeriod`, `IdCard`, `LearningMaterial`, `NotificationTemplate`, `OutboundBatch`, `OutboundMessage`, `PaymentPlan`, `PushSubscription`, `RateLimitWindow`, `RefreshToken`, `SmsGatewayState`, and other auth/game infrastructure tables.

Name-level overlap is not sufficient evidence of compatibility. A complete diff of every column, enum, unique index, FK, check constraint, trigger, generated value, migration, and business meaning is still required.

### 3.2 Row-level security comparison

Read-only catalog checks reported:

| Table | Legacy Production | I-LEARN Production |
|---|---|---|
| `Campus` | RLS disabled | RLS disabled |
| `Person` | RLS enabled, not forced; one tenant policy | RLS disabled; no policy |
| `Student` | RLS enabled and forced | RLS enabled and forced |
| `User` | RLS enabled and forced | RLS enabled and forced |
| `Enrollment` | RLS enabled and forced | RLS enabled and forced |
| `Payment` | RLS enabled and forced | RLS enabled and forced |
| `PaymentAllocation` | RLS enabled and forced | RLS enabled and forced |
| `Grade` | RLS enabled and forced | RLS enabled and forced |
| `Section` | RLS enabled and forced | RLS enabled and forced |
| `Subject` | RLS enabled and forced | RLS enabled and forced |
| `Task` | RLS enabled and forced | RLS enabled and forced |
| `Election` | RLS enabled and forced | RLS enabled and forced |
| `CourseSubject` | RLS enabled and forced; `CourseSubject_tenant_isolation` | Table absent |

The checked policies do not prove identical policy expressions or application session-context behavior. The `Person` difference is a major privacy/migration gate. The shared `Campus` RLS gap also needs a reviewed isolation plan; do not enable or force it without checking global/network-admin access and every calling service.

## 4. Existing production record inventory remains authoritative

See `docs/production-preservation-and-unification-baseline.md` for the tenant-scoped record counts. The legacy production database currently holds the school's live student, enrollment, payment, grade, attendance, elections, tasks, family, and faith-formation records. The separate I-LEARN production database does not contain those corresponding core records.

Do not point the school system at the I-LEARN database as a shortcut. The legacy database remains authoritative until migration rehearsal and reconciliation pass.

## 5. Integration and release gates

1. Recover the exact legacy application source (or original Git repository), including the deployed payment intent/webhook handlers and non-code assets.
2. Perform a full table/column/enum/index/FK/RLS/trigger comparison, not only this initial core-table sample.
3. Produce a reviewed mapping for every legacy-only column and table, especially payments, OR numbers, enrollment lineage, college course sections, remedial grading, and notifications/media.
4. Rehearse an idempotent migration on a disposable branch, preserving source IDs where possible and reconciling record counts and relationships per campus.
5. Test financial balances, OR uniqueness, webhook replay/idempotency, grades/locks, guardian links, tenant isolation, and file/media references.
6. Validate restore and rollback before any cutover.
7. Obtain explicit production release approval only after the exact source and all acceptance gates are satisfied.

## 6. Verification status and safety

- The documentation-only preservation baseline commit `7a3677a38424b2662a0c808adc68a7da322f79fd` passed I-LEARN CI run #1516: `46624918416`.
- The source-recovery work in this report used source file names, archive metadata, catalog metadata, and schema definitions. It did not print or retrieve secret values.
- No legacy or I-LEARN production data was changed.
- No production schema, application environment, deployment, domain, payment provider, or alias was changed.
- No draft PR was merged and no preview deployment was created.

**Current blocker:** the exact source archive or original repository behind the live `sfc-csr` production deployment is still not recovered. Treat all older monorepo snapshots as related predecessors until they are proven byte-for-byte or functionally equivalent to the live release.

## 3.3 RLS policy-expression comparison (additional read-only pass)

The actual policy expressions were queried from `pg_policies` on both Production branches. The following checked core policy expressions are textually equivalent on both sides:

- `Student_tenant_isolation`
- `Enrollment_tenant_isolation`
- `Grade_tenant_isolation`
- `Payment_tenant_isolation`
- `PaymentAllocation_tenant_isolation`
- `Section_tenant_isolation`
- `user_tenant_isolation`

The common campus-scoped policy predicate is:

```sql
"campusId" = NULLIF(current_setting('app.tenant_id'::text, true), ''::text)
```

Important differences and caveats:

1. **Person is not equivalent.** Legacy Production has RLS enabled but not forced. Its `person_tenant_isolation` policy admits every Person row when `app.tenant_id` is NULL or empty, and otherwise admits rows associated with Students or Guardians in the current campus. I-LEARN Production has RLS disabled and no `Person` policy. This requires a dedicated privacy/authorization migration design. Do not copy the legacy permissive no-tenant behavior into the target, and do not force a new policy without validating sign-in, guardian, registrar, HR, and network-admin flows.
2. **User global-account behavior is permissive in both.** Its SELECT/USING expression allows rows with NULL `campusId` or no tenant context; its WITH CHECK expression allows a NULL tenant context or rows in the current campus. These semantics must be mapped to explicit global-admin and authentication workflows rather than copied blindly.
3. **Campus has no RLS in either database.** Its visibility is therefore determined by database grants and application authorization; this is a shared risk, not a reason to enable RLS without a global-admin read/write plan.
4. **CourseSubject exists only in legacy.** It has forced RLS using the same campus predicate; there is no I-LEARN target table/policy to compare.
5. The remaining checked tenant policies (`Student`, `Enrollment`, `Grade`, `Payment`, `PaymentAllocation`, and `Section`) were equivalent in USING and WITH CHECK expressions in this catalog query. Full verification still needs all tables, policy roles/commands, grants, ownership, bypass attributes, and app tenant-context setup.

These observations are migration blockers and review inputs only. No policy, role, grant, table, or production row was changed in this additional pass.

## 7. CI checkpoint for this report

The application-code verification baseline is I-LEARN CI run #1519 (ID 46637953582) for commit 890f020f1ace047f1a40737df54614288f3ed3e6. It completed successfully: both the build/typecheck/API-test job and seeded PostgreSQL/browser integration job passed.

Documentation-only follow-up runs #1520 (46642759771), #1521 (46643087763), and #1522 (46643736891) were cancelled after newer report commits superseded them. Run #1523 (ID 46644402606) targets application commit 32a4e55406915ff1414150d9659c223ab959c48b. At the latest status check (2026-12-01, approximately 12:22 UTC):

- Build, typecheck, dependency advisory gate, API unit tests, and application production builds: passed.
- Seeded PostgreSQL and browser integration job: still in progress, with 18 of 43 steps completed and the mobile horizontal-overflow sweep active.
- The workflow job-log download endpoint returned a missing-blob response, so the detailed live logs were unavailable. No failed step was reported in the job status response.

Run #1523 URL: https://github.com/kenroot316-maker/i-learn/actions/runs/46644402606

This is verification of I-LEARN application code against a disposable CI database. It is not a production deployment, a legacy source-equivalence test, or proof that legacy production records have been migrated. The report commits after #1523 are documentation-only and were pushed with [skip ci].

## 3.4 Academic, guardian, and assessment schema differences (additional pass)

| Table | Additional legacy-only detail | Required treatment |
|---|---|---|
| `AcademicYear` | `isActive` (boolean, default false) and `gradingScheme` (text, default `DO8`) are absent in I-LEARN. | Preserve the active-year decision and the exact grading scheme used for the school's records; do not infer them solely from dates. |
| `Term` | Columns match in the inspected pass, but the legacy campus/year uniqueness index is `(campusId, academicYearId, code)`; I-LEARN instead has `(campusId, code)` plus `(academicYearId, code)`. | Reconcile actual duplicate semantics per campus and academic year; target index definitions can reject or permit different records. |
| `Subject` | Legacy has `departmentId`, a FK to legacy-only `Department`, and `Subject_departmentId_idx`; I-LEARN lacks these. | Map department structure and preserve subject-to-department ownership, particularly for College. |
| `Guardian` | Legacy adds `consentUpdatedAt`, `consentUpdatedById`, `emailConsent` (default true), and `smsConsent` (default true); I-LEARN lacks them. | Preserve the recorded communications consent and its audit trail; do not assume all guardians still consent after migration. |
| `Assessment` | Legacy adds nullable `paymentPlanId` and FK to legacy-only `PaymentPlan`; I-LEARN lacks it. | Map installment/payment-plan configuration and any outstanding schedule obligations. |
| `GuardianStudent` | Same composite primary key and guardian/student relationship columns in the inspected metadata. | Still reconcile all guardian links and ensure each link is tenant-safe. |
| `AssessmentItem` | Same columns and FK shape in the inspected metadata. | Still reconcile fee item identities and financial totals. |

This expands the migration mapping scope beyond raw row counts: it must preserve grading-policy choices, departmental ownership, communication consent, and installment/payment-plan semantics.


## 3.5 Admissions, elections, attendance, task, and enum comparison (additional read-only pass)

Additional catalog comparison of six tables found:

| Table | Result | Detail / migration implication |
|---|---|---|
| `AdmissionWindow` | Same inspected schema | Columns, nullability, defaults, indexes, and foreign keys matched in the two Production databases. |
| `Application` | Legacy-only relationships | Legacy has nullable `assessmentId`, `enrollmentPeriodId`, and `intendedSectionId`, with FKs to `Assessment`, legacy-only `EnrollmentPeriod`, and `Section`. These three columns/FKs do not exist in I-LEARN. Preserve admission-fee assessment, enrollment-period, and intended-section links explicitly. |
| `ElectionBallot` | Same inspected schema | Columns, nullability, defaults, indexes, and constraints matched in the inspected metadata; election lifecycle and privacy still require full data/replay validation. |
| `AttendanceSession` | Same inspected schema | Columns, nullability, defaults, indexes, and constraints matched in the inspected metadata. |
| `AttendanceRecord` | Same inspected schema | Columns, nullability, defaults, indexes, and constraints matched in the inspected metadata. Reconcile records, scan provenance, late minutes, and session references during any rehearsal. |
| `Task` | Same inspected schema | Columns, nullability, defaults, indexes, and constraints matched in the inspected metadata. The related task submission/question/answer tables still require full dependency and data reconciliation. |

The six checked enum types and their ordered values matched exactly in both databases: `AdmissionStatus`, `AdmissionWindowStatus`, `AttendanceMode`, `AttendanceStatus`, `ElectionStatus`, and `TaskStatus`. A match in these enum values does not establish that every enum in the two databases is equal.

For the following 13 shared tables, both databases had RLS enabled and forced, with one `ALL` policy for `public` and an identical USING/WITH CHECK tenant predicate (`campusId = NULLIF(current_setting('app.tenant_id', true), '')`):

- `AdmissionWindow`, `Application`, `ApplicationDocument`
- `AttendanceRecord`, `AttendanceScan`, `AttendanceSession`
- `Election`, `ElectionBallot`
- `Notification`, `Payment`, `PaymentAllocation`
- `Task`, `TaskSubmission`

This is a positive alignment for the sampled tenant policy, not a complete all-table RLS audit. It does not supersede the previously recorded `Person`, `Campus`, `User`, and `CourseSubject` differences or establish that every request sets tenant context correctly.

### Complete table-name delta from the current catalog listing

The table-list comparison returned **34 objects present in legacy Production but absent from I-LEARN Production**, and no object present only in I-LEARN Production:

- Legacy `neon_auth` schema: `account`, `invitation`, `jwks`, `member`, `organization`, `project_config`, `session`, `user`, `verification`.
- Legacy `public` schema: `AssessmentDiscount`, `AssessmentInstallment`, `ClassOfficer`, `Course`, `CourseSubject`, `CrashReport`, `Department`, `DeviceReport`, `Discount`, `EnrollmentEvent`, `EnrollmentPeriod`, `IdCard`, `LearningMaterial`, `NotificationTemplate`, `OutboundBatch`, `OutboundMessage`, `PaymentPlan`, `PushSubscription`, `RateLimitWindow`, `RefreshToken`, `SmsGatewayState`, `achievements`, `login_attempts`, `players`, and `scores`.

The absence of the nine legacy `neon_auth` tables in I-LEARN means the two databases do not have the same authentication-storage layout. Authentication, sessions, account linking, keys, and refresh-token handling must be mapped deliberately; do not assume that a matching `User` table means equivalent auth behavior. The legacy-only public tables above include active school workflows (course/department, discounts/installments, admissions lineage, IDs, learning materials, notifications/outbound messaging, push subscriptions, and refresh tokens) alongside diagnostics/game infrastructure. Their business criticality must be established before classifying or excluding them from the migration.

The catalog list is a name-level inventory. It does not replace a full diff of every shared table's columns, indexes, constraints, triggers, policies, ownership/grants, enum values, or application-level semantics.

## 8. Vercel deployment cancellation: ignored-build guard confirmed (read-only)

The canceled deployment `dpl_96ZAzD2qRbaiNuTFNs9NjgUYdMi5` was inspected using its build events and the repository file at the exact deployed commit.

- The build log says it cloned `github.com/kenroot316-maker/aass`, branch `main`, commit `8ba018329f09b4db3e441822b3ad4f9ad789f56e`.
- The logged commit message is Android-related (`v3.0.0: gradle version bump, MainActivity music teardown, LocalStore avatar/music prefs)`); this is not the recovered legacy school source.
- The build executed `bash .vercel-ignore.sh`.
- At that commit, `.vercel-ignore.sh` explicitly allows a build only when `VERCEL_PROJECT_NAME=aass-api` or `VERCEL_PROJECT_ID=prj_z6b1BN0D9fat3NQ5Bbj0GKFeOOnL`. For every other project it exits 0, which tells Vercel to skip the build.
- The file comment explicitly describes the repository as shared by multiple Vercel projects and says the guard prevents other projects, including `sfc-csr`, from being replaced by the game backend.

Therefore, the cancellation was caused by the repository's intentional ignored-build guard, not by a TypeScript/Next.js build error or a failed school-app health check. Do not remove or bypass this guard for `sfc-csr`: this repository/commit is not established as the exact school application source. The project-level latest-deployment pointer refers to the canceled Git attempt, while the previously verified CLI deployment `dpl_9jvnBNts4L8oe6E5oVmUqp3hSPRa` remains the READY deployment aliased to `sfc-csr.vercel.app`.

No Vercel project setting, Git connection, ignored-build command, alias, environment variable, deployment, or production service was changed. The safe next step is to recover and verify the school source, then establish a separate correctly linked school project/release path rather than repurposing the shared `aass` repository guard.


## 3.6 Voting, tasks, finance, notifications, and associated RLS (additional read-only pass)

### Voting and election lifecycle

The six-table structural pass found one legacy-only field in the parent `Election` table: nullable `resultsPublishAt` (timestamp without time zone). I-LEARN does not have that field. This records a separate results-publication timestamp and should not be discarded or silently merged into the election `status` lifecycle.

The inspected columns, defaults, indexes, and constraints for `ElectionCandidate`, `ElectionOfficer`, `ElectionPosition`, `ElectionVoter`, and `ElectionReaction` matched between the two databases. `ElectionBallot` was also matched in the prior pass. This is strong structural alignment for the voting family, but does not replace reconciliation of voter eligibility snapshots, candidate ordering, ballot secrecy, duplicate-vote prevention, vote tallying, results publication timing, and all existing ballot rows.

### Tasks and grading interactions

The inspected metadata for `TaskSubmission`, `TaskQuestion`, `TaskOption`, `TaskAnswer`, and `TaskStudentOverride` matched across the two Production databases. The parent `Task` table also matched. Preserve IDs, attempts, answer state, feedback/grades, override ownership, and submission timestamps in any rehearsal; schema similarity alone does not validate those state transitions.

### Finance and notification follow-up

- `FeeItem` and `AssessmentItem` matched in the inspected columns and FK/index metadata. This does not remove the legacy-only `AssessmentDiscount`, `AssessmentInstallment`, `Discount`, and `PaymentPlan` tables or the previously recorded `Assessment.paymentPlanId` difference.
- Legacy `Notification` includes nullable `entityId` and nullable `dedupeKey`, both absent in I-LEARN. Legacy also has a partial unique index on `dedupeKey` when non-null (`Notification_dedupeKey_key`). Preserve notification deep-link/entity association and idempotent deduplication behavior; do not bulk-copy rows while ignoring the unique index semantics.
- The inspected `ExcuseLetter`, `StaffAttendance`, `GradeUnlockRequest`, `ClassRecordReview`, and `MediaAsset` table metadata matched. Continue to reconcile file/object-storage keys, staff attendance events, approval histories, and review states at the row/reference level.

### Extended RLS comparison

An additional `pg_class` / `pg_policies` catalog comparison covered the shared voting and task families plus `FeeItem` and `Notification`. All 15 tables were RLS-enabled and forced in both databases, each had its corresponding `ALL` policy for `public`, and the USING/WITH CHECK expressions were textually identical:

- Voting: `Election`, `ElectionBallot`, `ElectionCandidate`, `ElectionOfficer`, `ElectionPosition`, `ElectionReaction`, `ElectionVoter`.
- Tasks: `Task`, `TaskSubmission`, `TaskQuestion`, `TaskOption`, `TaskAnswer`, `TaskStudentOverride`.
- Shared support: `FeeItem`, `Notification`.

This confirms consistent catalog policy definitions for these sampled tables; it does not prove the application consistently establishes `app.tenant_id` or that no privileged role bypasses policies. Role attributes, grants, connection pools, and app request context remain part of the full security review.


## 3.7 Cross-database catalog-wide comparison (additional read-only pass)

This pass queried PostgreSQL catalogs and `information_schema` across all non-system schemas on both Production branches. It compared table columns, indexes, primary/foreign/unique/check constraints (excluding version-dependent NOT NULL catalog objects), enum types and labels, user-defined triggers, and RLS/policy definitions. No application rows were selected.

### Inventory and shared-column differences

- Legacy Production lists 86 tables across `public` and `neon_auth`; I-LEARN Production lists 52. The catalog comparison found 34 legacy-only tables and no I-LEARN-only tables.
- Among shared tables, legacy-only columns appear in 13 tables: `AcademicYear`, `Application`, `Assessment`, `Campus`, `Election`, `Enrollment`, `Grade`, `Guardian`, `Notification`, `Payment`, `Section`, `Subject`, and `User`.
- Specifically, the legacy-only columns are:
  - `AcademicYear`: `isActive`, `gradingScheme`.
  - `Application`: `assessmentId`, `enrollmentPeriodId`, `intendedSectionId`.
  - `Assessment`: `paymentPlanId`.
  - `Campus`: `address`, `city`, `email`, `phone`, `status`.
  - `Election`: `resultsPublishAt`.
  - `Enrollment`: `previousEnrollmentId`, `source`.
  - `Grade`: `remedialRating`, `remedialTakenAt`.
  - `Guardian`: `consentUpdatedAt`, `consentUpdatedById`, `emailConsent`, `smsConsent`.
  - `Notification`: `entityId`, `dedupeKey`.
  - `Payment`: `gatewayProvider`, `gatewayRef`, `receiptSentAt`.
  - `Section`: `courseId`.
  - `Subject`: `departmentId`.
  - `User`: legacy has `majorCourseId`; I-LEARN instead has `sessionGeneration`.
- For the shared table columns, no other nullability/default/type differences were returned by this comparison. This does not prove semantic equivalence in application code.

### Index and foreign-key deltas

The catalog comparison confirmed these shared-table index differences:

- `Payment`: legacy has unique `(campusId, orNumber)`, unique `gatewayRef`, and `(gatewayProvider, paidAt)` support; I-LEARN instead has globally unique `orNumber`. Preserve campus-scoped receipt-number semantics and gateway idempotency/reference behavior before data transfer.
- `Notification`: legacy has a partial unique `dedupeKey` index for non-null keys; absent in I-LEARN.
- `Section`: legacy has `Section_courseId_idx`, paired with the legacy-only `courseId` column/FK.
- `Subject`: legacy has `Subject_departmentId_idx`, paired with the legacy-only `departmentId` column/FK.
- `Term`: legacy has unique `(academicYearId, code)` and `(campusId, academicYearId, code)`; I-LEARN has unique `(academicYearId, code)` and `(campusId, code)`. The second uniqueness rule differs and can reject/allow different term rows.

Shared-table foreign-key differences were also confirmed: legacy-only FKs from `Application` to `Assessment`, `EnrollmentPeriod`, and `Section`; `Assessment` to `PaymentPlan`; `Enrollment` to itself through `previousEnrollmentId`; `Section` to `Course`; and `Subject` to `Department`. The target lacks the corresponding legacy-only columns and/or tables.

### Enum, trigger, and engine-version findings

- Legacy has eight enum types absent from I-LEARN: `CampusStatus`, `DiscountAppliesTo`, `DiscountKind`, `EnrollmentPeriodStatus`, `NotificationCategory`, `OfficerScope`, `OutboundChannel`, and `OutboundStatus`.
- The shared `SubjectWeightGroup` enum is not equivalent. Legacy includes `SHS_CORE`, `SHS_ACADEMIC`, `SHS_TVL_SPORTS_ARTS`, and `SHS_WORK_IMMERSION`; I-LEARN contains only `LANG_AP_ESP`, `SCI_MATH`, and `MAPEH_EPP_TLE`. This is a specific Senior High School grading/configuration compatibility gap.
- No user-defined triggers were returned on either database in this catalog pass.
- Legacy Production reports PostgreSQL `18.7` (`180007`); I-LEARN Production reports PostgreSQL `17.12` (`170012`). PostgreSQL 18 exposes NOT NULL constraints differently in the catalogs than PostgreSQL 17; those version-dependent catalog objects were excluded from the semantic constraint delta. Any schema migration must still be tested against the target engine version and must not assume PostgreSQL 18-only catalog/DDL behavior exists in PostgreSQL 17.

### Additional shared-table RLS gaps

The complete RLS catalog comparison surfaced two shared tables with different posture:

1. **`GuardianStudent`:** Legacy has RLS enabled and forced, with `guardian_student_tenant_isolation` checking the linked student's campus. I-LEARN has RLS disabled and no policy. This is a family-portal privacy/isolation blocker; guardian-to-student links must not be exposed across campuses.
2. **`Person`:** Legacy has RLS enabled but not forced and retains the permissive no-tenant-context behavior previously documented. I-LEARN has RLS disabled and no policy. This remains a high-priority privacy/authentication migration gate.

The previously sampled matching tenant policies remain aligned. `Campus` still has RLS disabled in both databases, so the shared Campus visibility model remains a separate global-admin/network-admin authorization risk. No RLS setting or policy was changed.

**Overall interpretation:** the catalog-wide comparison materially improves the compatibility map, but it still does not inspect every runtime route, every role permission, every row relationship, all grant/ownership/bypass attributes, or external payment/media/notification provider behavior. Keep legacy Production authoritative and continue to require a disposable-branch migration rehearsal before any target data or production cutover.


## 3.8 Database roles, grants, and network-transfer routine (additional read-only pass)

The role, membership, schema ACL, table-grant, routine-grant, and default-privilege catalogs were inspected on both Production databases. No grant, role, password, function, or application row was changed.

### Runtime and owner role posture

**Legacy Production:**

- `aass_app` has privileges recorded across 77 public tables. Its aggregate grant set includes `DELETE`, `INSERT`, `REFERENCES`, `SELECT`, `TRIGGER`, `TRUNCATE`, and `UPDATE`; at least one grant is grantable. Its public-schema ACL also includes `CREATE`. This is materially broader than the restricted app role and should not be the intended long-term runtime identity.
- `aass_school_runtime` exists as a login role. Catalog flags show it is not superuser, cannot create roles or databases, cannot replicate, and does not bypass RLS. It has `DELETE`, `INSERT`, `SELECT`, and `UPDATE` on 74 public tables, without grant options, `TRUNCATE`, `TRIGGER`, or `REFERENCES`. Its public-schema grant is USAGE only (no CREATE). This is a safer baseline, but table-level DML is still broad and should be narrowed by actual service responsibilities when source wiring is verified.
- `neondb_owner` is not a superuser, but has `CREATEROLE`, `CREATEDB`, replication, and `BYPASSRLS` attributes plus owner-level object privileges. The active legacy deployment's previously inspected environment snapshot still uses the owner connection. The safer school runtime credential has not been activated in the live application; do not rotate or replace the current connection until a verified source release and rollback path exist.
- The legacy public-schema default privileges also grant future tables/sequences to `aass_app`, `aass_game_runtime`, and `aass_school_runtime`; this should be narrowed deliberately in a future reviewed release.

**I-LEARN Production:**

- `i_learn_app` is a login role without superuser, role/database creation, replication, or RLS-bypass attributes. Its table grants are DML-only (`DELETE`, `INSERT`, `SELECT`, `UPDATE`) on the 52 listed public tables, without grant options; the public-schema grant is USAGE only.
- `i_learn_owner` retains the privileged owner posture (including role/database creation, replication, and RLS bypass). Its default privileges grant DML on new tables/sequences to `i_learn_app`.
- Both databases list only the `plpgsql` extension (version 1.0) in the extension catalog.

These are grant/catalog findings for the inspected roles, not a complete assessment of credentials deployed in every application or serverless function. The owner-level role in the legacy runtime is a security concern, but changing live environment variables now would risk disconnecting the school system.

### Legacy-only SECURITY DEFINER student network-transfer function

Legacy Production contains a routine absent from I-LEARN:

`public.aass_network_transfer_student(p_student_id text, p_target_campus_id text) RETURNS text`

- It is a PL/pgSQL `SECURITY DEFINER` function owned by `neondb_owner`, with a fixed function search path of `pg_catalog, public, pg_temp`.
- It checks that the student exists, the target campus exists and is not archived, the source/target campuses belong to the same organization, and the target campus is not the source campus.
- It then updates only `Student.campusId` to the target campus and returns the source campus ID.
- Catalog grants give EXECUTE to `aass_api` and `aass_app` (not grantable); I-LEARN has no corresponding routine.

This routine is a migration-critical network/registrar capability. The database function itself does not move dependent enrollments, payments, grades, guardian links, attendance, or other student-linked records, and the function body does not itself write an audit entry or identify/authorize the calling human actor. Those behaviors may be orchestrated in application code, so the function alone is insufficient to conclude the full transfer flow is broken or unsafe. Recover and review the exact caller/source, transaction boundary, authorization checks, dependent-record handling, and audit behavior before replacing or porting it.

**Safety:** this function was inspected but never invoked. No role attributes, grants, default privileges, credentials, functions, production data, or production schema were changed.


## 3.9 I-LEARN network dashboard and student campus-transfer parity (source review)

The I-LEARN repository's `main` tree was inspected across all 24 API controller files, together with the relevant service, DTO, portal, and CI integration sources. The repository already implements important network-administration capabilities, but these must not be conflated with the legacy student-record transfer primitive.

### Capabilities already present in I-LEARN

- `GET /network/summary` is implemented by `NetworkController` and `NetworkService`. It is explicitly read-only and restricted to `SUPER_ADMIN` and `HR_OFFICER`. It computes per-campus and organization totals for seat fill, confirmed payment collection, attendance, and at-risk learners. Each campus metric calculation executes within `withTenant(campusId)`.
- `/admin/network` renders that read-only dashboard.
- `TenancyController` supports organization and campus creation, campus detail, and Super Admin campus configuration/feature-flag updates. Campus administrators are limited to their own campus detail and cannot create or reconfigure other campuses.
- `UsersController` supports guarded reassignment of a **User account** to a campus by Super Admin. A Campus Admin cannot move a user off their own campus, to another campus, or to a network-level role. This changes `User.campusId`; it does not move the associated `Student` record.
- Registrar enrollment supports `TRANSFERRED_OUT` as an enrollment status and permits section reassignment only within the same academic year. That endpoint updates an `Enrollment` row's status and/or section; it does not change `Student.campusId`.
- `StudentsController` exposes student listing and creation, not student update or inter-campus transfer.

The inspected controller inventory contained no student-campus transfer endpoint. The network module's own source comment describes it as read-only and says it writes nothing. The I-LEARN CI `network-tenancy.mjs` matrix verifies organization-scoped summaries, role boundaries, organization/campus CRUD, feature gates, and cross-organization isolation; it does not verify a student transfer lifecycle.

### Legacy transfer primitive and its dependencies

Legacy Production contains `public.aass_network_transfer_student(p_student_id, p_target_campus_id)`. Its SQL body validates the source student, target campus, target-campuses' archived status, same-organization boundary, and source/target inequality, then updates only `Student.campusId` and returns the source campus ID. The function is `SECURITY DEFINER`, owned by `neondb_owner`, and its catalog EXECUTE grants are to `aass_api` and `aass_app`; **the safer `aass_school_runtime` role does not currently have an EXECUTE grant on it**. I-LEARN has no matching SQL function or API route found in the reviewed tree.

The legacy Student table has a nullable `userId` FK to `User` as well as its `campusId`. A catalog query found 15 direct Student foreign-key dependents:

| Dependent table | Direct Student relation | Own `campusId` column | RLS enabled and forced |
|---|---|---:|---:|
| `Application` | `provisionedStudentId` | Yes | Yes |
| `Assessment` | `studentId` | Yes | Yes |
| `AttendanceRecord` | `studentId` | Yes | Yes |
| `AttendanceScan` | `studentId` | Yes | Yes |
| `ClassOfficer` | `studentId` | Yes | Yes |
| `Enrollment` | `studentId` | Yes | Yes |
| `Grade` | `studentId` | Yes | Yes |
| `GuardianStudent` | `studentId` | No | Yes (policy follows linked Student campus) |
| `IdCard` | `studentId` | Yes | Yes |
| `Payment` | `studentId` | Yes | Yes |
| `RetreatAttendance` | `studentId` | Yes | Yes |
| `SacramentRecord` | `studentId` | Yes | Yes |
| `ServiceHourLog` | `studentId` | Yes | Yes |
| `TaskStudentOverride` | `studentId` | Yes | Yes |
| `TaskSubmission` | `studentId` | Yes | Yes |

All 15 child references have non-deferrable foreign keys. The separate `Enrollment.previousEnrollmentId` field/FK in legacy also provides an explicit enrollment-lineage link that I-LEARN currently lacks.

Because the dependent records generally carry their own campus key and forced tenant RLS policy, moving only `Student.campusId` does not move those historical child rows into the target campus. Their old-campus data may intentionally remain as historical records, but the transfer workflow must define how the destination receives the student's active enrollment, guardian relationship, balances/payment history, grades, attendance, ID, learning records, faith records, overrides/submissions, and other required history. The Student's linked User account also has its own `User.campusId` and session/auth context; the SQL function does not update those fields or invalidate sessions by itself.

This is not evidence that the full legacy application transfer flow is broken: a caller may wrap the function in a larger transaction and perform companion operations. However, the database function alone is not a safe or complete transfer workflow. Recover and inspect the exact legacy caller before implementing a replacement. Required acceptance cases include same-organization authorization, cross-organization rejection, active/archived source and destination, transaction rollback on any dependent-record failure, enrollment lineage, guardian and login continuity, finance balance reconciliation, historic record access, notification routing, complete audit actor/trace, session invalidation/reissue, and idempotent retries.

**Decision:** I-LEARN has network-level dashboard and campus administration parity in part, but student inter-campus transfer parity is **not yet verified and no equivalent transfer API was found**. Do not mark this feature complete or implement a one-column Student update as a substitute. The exact legacy transfer caller and intended data-history semantics are required before implementing the destination workflow.


## 3.10 Connected GitHub source inventory (additional recovery check)

The connected GitHub account's repository listing for owner `kenroot316-maker` returned four repositories:

| Repository | Visibility | Observed purpose / relevant tree evidence |
|---|---|---|
| `kenroot316-maker/aass` | Public | The inspected default branch is an AASS/game backend repository; the Vercel ignored-build guard identifies `aass-api` as its intended Vercel project. This is not proven to be the live legacy school source. |
| `kenroot316-maker/i-learn` | Private | Current I-LEARN web/API monorepo and integration branch. |
| `kenroot316-maker/sfc-connect-android` | Private | Native Android client repository; its source tree includes the school-data repository/client layer, not the legacy web application archive. |
| `kenroot316-maker/kids-dance-video` | Private | Small runner/network-test repository; its inspected tree has no school source archive paths. |

The connected repository listing did not expose a separate original legacy-school repository. The exact archive names `AASS_Web_Source_2026-11-09.zip`, `AASS_Hub_V3.1_Source.zip`, and `v250_Recovered_Source` did not appear in the inspected GitHub search responses or the recovered sandbox ZIP inventory.

**Search-index limitation:** GitHub reported `is_code_search_indexed=false` for all four connected repositories. Therefore, empty GitHub code-search results are not evidence that matching text is absent from every repository file. This report does not claim that code search exhaustively scanned those repositories. The repository list and the inspected repository trees are the grounded evidence; source recovery remains blocked until the exact archive is materialized or its original repository/source location is supplied.

The Vercel production deployment still contains filenames for the two legacy ZIP archives, but its available deployment-file response truncates their binary content. The 44 MB recovered redesign sandbox ZIP is a different monorepo snapshot and includes an `.env` filename; it must not be deployed or committed as-is.

**Conclusion:** no exact source file or original repository has been recovered in this pass. Preserve the current legacy production deployment and database while pursuing a way to export the two original ZIPs from their existing source location or from a complete deployment artifact.


## 3.11 Sensitive artifact inventory and historical payment incident evidence (additional read-only pass)

### Deployment source inventory

The partial file inventory for the currently READY legacy production deployment dpl_9jvnBNts4L8oe6E5oVmUqp3hSPRa lists all of these paths:

- src/.env
- src/scripts/db_payment_nullable.js
- src/analysis/test_credentials.json
- src/analysis/vercel_env_aass-api.json
- src/analysis/vercel_env_aass-web.json
- src/download/AASS_Demo_Credentials_2026-11-14.csv
- src/download/AASS_Demo_Credentials_2026-11-16.csv
- src/download/AASS_Demo_Credentials_ROTATED_2026-11-08.csv
- src/download/AASS_Team_Credential_Handout_2026-11-08.pdf
- src/download/AASS_Web_Source_2026-11-09.zip
- src/download/AASS_Hub_V3.1_Source.zip

The inventory response is partial; it is a deployment-source file listing and does not prove that each listed file is publicly served by the application runtime. This pass deliberately did not fetch or open the .env, test credential JSON, environment export JSON, credential CSV/PDF, source ZIP, or the maintenance script. No credential value, test password, environment value, or database dump was read, reproduced, or stored in this report.

A preserved incident note dated 2026-11-17 states that src/scripts/db_payment_nullable.js contained a hard-coded Neon PostgreSQL credential and treats it as compromised. The path itself is present in the current READY deployment's file inventory, but the script content was intentionally not inspected during this pass. Therefore this is a high-priority reported credential exposure requiring secure remediation, not a fresh independent disclosure of the value or proof of public HTTP reachability.

### Historical payment incident evidence

The preserved incident note reports two Vercel production PostgreSQL constraint-error clusters for the frontend project sfc-csr:

- Payment_gatewayRef_key unique-constraint violations on POST /api/payments/webhook: 63 occurrences in the reported cluster; last observed 2026-11-16 09:54:26 UTC.
- Payment.orNumber NOT NULL violations on POST /api/payments/intent: 7 occurrences in the reported cluster; last observed 2026-11-16 09:32:30 UTC.
- The note also records a PostgreSQL SSL-mode compatibility/security warning in that same observation window.

These are historical observations from November 16, 2026, not evidence of a current outage. The live runtime-error check performed on 2026-12-01 returned no runtime errors for the legacy sfc-csr project in the selected 24-hour window. The original incident note itself states that the recovered redesign development baseline does not contain the current production webhook and payment-intent handlers; it therefore says those handlers must not be patched from that baseline.

The payment fix requirements recorded in the incident note remain appropriate acceptance criteria:
1. Webhook idempotency must handle duplicate and concurrent provider delivery without creating a second payment or mutating a different payment.
2. Payment-intent creation must respect the actual official receipt-number lifecycle; do not fabricate an OR number merely to satisfy a NOT NULL constraint.
3. Regression tests must cover duplicate/replayed/concurrent callbacks, late/missing receipt issuance, and transaction rollback.
4. Resolve PostgreSQL SSL mode for the actual Neon connection endpoint without weakening TLS.

### Required security response and safe sequencing

The presence of the files above plus the historical hard-coded-credential finding makes credential hygiene a release blocker. A safe remediation sequence must:

1. Recover and verify the exact school application source and identify every deployed environment connection variable/consumer without retrieving values into logs or reports.
2. Confirm the least-privilege school runtime role's required grants and complete missing function grants only after the actual service call graph is known. Do not assume the SQL network-transfer function is required by the current running bundle merely because it exists in the database.
3. Prepare a replacement release using verified source, with the intended runtime role, clean deployment inputs, and no .env, credential exports, handouts, test credential dumps, database dumps, or maintenance scripts in the deployment artifact.
4. Validate production-like preview health, login, registrar, finance, payment webhook replay/idempotency, OR allocation, guardian/student access, and role/tenant boundaries.
5. Switch live environment consumers and rotate the compromised owner credential in a coordinated release, only after the replacement deployment and rollback are ready. Verify that no old deployment, scheduled job, script, or service still needs the old credential.
6. Remove exposed artifacts from future build inputs and verify that public routes do not serve private files; where an artifact is stored in Git or deployment history, handle historical copies as potentially compromised and revoke/rotate the affected secrets rather than relying only on file deletion.

No credential rotation, environment-variable change, file deletion, build-input change, public-route change, deployment, domain/alias change, production SQL write, or payment row mutation was performed in this investigation. The production domain remains on its previously verified READY deployment. Do not treat this report as confirmation that the reported credentials have already been rotated.


## 3.12 Source archive materialization attempt from the preserved production deployment (additional read-only pass)

The newest persistent Vercel sandbox snapshot for aass-redesign-preview was resumed and inspected without changing the live application. It contains the same 44,340,630-byte /vercel/aass-project.zip and the existing /vercel/aass-redesign I-LEARN rewrite workspace. The upload and tool-results folders contain analysis assets, PDFs, screenshots, and text extracts, but no second legacy source ZIP was found in the bounded filesystem inventory. Exact legacy archive-name searches in the workspace's text documentation returned no match.

The production deployment file inventory confirms that both original archive entries remain present under src/download:
- AASS_Web_Source_2026-11-09.zip (file id df210798b098088835e0037d47d97bccccf84cee)
- AASS_Hub_V3.1_Source.zip (file id 6780acbe5e9323a04106d85fc2f0453ea619e5df)

Materialization was attempted without printing the archive contents. The Vercel deployment-file-content tool truncates the base64 response for the Web Source ZIP by approximately 1,323,428 characters and the Hub v3.1 ZIP by approximately 415,016 characters. The same endpoint truncates even the smaller handover / enrollment-fix / E2E documents. Direct HTTP requests to the deployment host and the production alias for the two ZIP paths returned HTTP 403 (59-byte responses), not downloadable archive bytes.

The resumed sandbox did not have a Vercel CLI executable or a Vercel/token-like environment variable available for an authenticated CLI export. No attempt was made to read environment files, use a credential from the deployment source inventory, or fetch the content of the hard-coded-credential maintenance script.

**Conclusion:** the two ZIPs are demonstrably present as source files in the READY deployment inventory, but the connected Vercel interfaces available in this session cannot materialize them intact. This is a tooling/access limitation, not evidence that the archives are missing. The exact legacy source still needs an authorized complete export from the deployment/source owner or a direct upload of the original ZIP. Do not use the truncated base64 as a source archive. The 44 MB aass-project.zip remains an unrelated/unverified rewrite snapshot and must not be substituted.

The temporary inspection session was stopped after the read-only checks. The persistent named sandbox and its latest snapshot were retained; no sandbox or snapshot was deleted.
