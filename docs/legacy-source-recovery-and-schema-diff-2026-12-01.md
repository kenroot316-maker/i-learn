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

The I-LEARN CI workflow for the report commit `2d42c7b7ea0dd22d0d4aaff4be35da765cb0532d` reached these successful steps on the first job:

- Locked dependency installation.
- High/critical production dependency advisory gate.
- Shared package build for type resolution.
- Typecheck across workspaces.
- API unit tests.

At the time of this update, the final shared/API/web production build step was still running. Do not treat the workflow as fully passed until its final conclusion is `success`.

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
