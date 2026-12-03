# Student transfer finalization: security and transaction design

**Status:** Technical design draft for a separately reviewed implementation stage.  
**Implementation status:** Not implemented. No finalization endpoint, RLS exception, production migration, or student movement is enabled by this document.  
**Foundation:** `feature/student-transfer-lifecycle-2026-12-02` at PR #50 head `4d9dfd44e725f9b7bbf6d6852bb569f6f53d7b8b`; database role and enrollment-capacity prerequisites are tracked in PRs #53 and #52.

## 1. Why finalization is a separate stage

The current workflow intentionally ends at `READY_TO_FINALIZE`. That is a safe approval boundary: source release, destination acceptance, and any required guardian consent are recorded, but the Student, linked student User, and source Enrollment remain unchanged.

The existing tenant rules make a direct campus move fail closed:

- Student, Enrollment, Section, and AcademicYear use forced campus RLS. Their normal `USING` and `WITH CHECK` conditions require the row's `campusId` to equal `app.tenant_id`.
- User has a special read policy for login and network accounts, but its write check still prevents a tenant-bound update from changing a user's campus to another campus.
- The API's `withTenant` helper opens a transaction and sets `app.tenant_id` locally. It does not provide a cross-campus finalization primitive.
- `aass_app` is a non-superuser, non-owner runtime role. It has only the application DML and sequence privileges; it has no database/schema/table ownership, schema `CREATE`, `TRUNCATE`, or membership in `aass_migrator`. `FORCE ROW LEVEL SECURITY` therefore applies to its tenant queries. The `aass_migrator` role owns the schema and data tables, but is not used by application requests and has no `BYPASSRLS`.
- The current transfer trigger deliberately rejects `COMPLETED` and reserves destination-enrollment/finalization fields. Those protections must remain until a separately tested implementation replaces them.

A sequence of separately committed source and destination operations is unacceptable: a failure between commits could leave a released student with no destination enrollment, or a destination enrollment without the matching source release and ledger event.

## 2. Database identity split is a prerequisite

The runtime and schema-owner identities must be separate before cross-campus
finalization is introduced. The original local bootstrap made `aass_app` the
database/schema owner, while CI started its API as a non-owner only after
creating the schema through a privileged connection. Local development and CI
therefore did not exercise the same DDL boundary.

The database-role separation change establishes:

- `aass_migrator`: operator-only database/schema/table owner for reviewed schema
  pushes, seed fixtures, and RLS/index sidecars. It must remain `NOSUPERUSER`,
  `NOBYPASSRLS`, and `NOINHERIT`. Its URL is `MIGRATION_DATABASE_URL`; it
  must never be present in the API/Vercel runtime.
- `aass_app`: API runtime login, non-owner, `NOBYPASSRLS`, `NOINHERIT`, with
  only required DML and sequence privileges. It must have no ownership, no
  CREATE/TRUNCATE/DDL grants, and no membership in `aass_migrator` or any
  future transfer-executor role.
- RLS SQL and the StudentTransfer trigger helpers in the dedicated `app`
  schema are owned by the migration identity. Tenant-owned tables remain
  `FORCE ROW LEVEL SECURITY`. The runtime role cannot change policies, RLS
  flags, trigger helpers, table ownership, or database role memberships.

The disposable PostgreSQL role-boundary matrix checks role attributes,
database/schema/table ownership, DML grants, absence of memberships, and
direct-SQL denials for DDL/RLS/trigger/role changes. Production Neon role
attributes and ownership still require a separate non-destructive catalog
audit; they are not inferred from CI or local Docker state. No credentials or
student rows are needed for that audit.

A finalization executor, if required, must be a distinct `NOLOGIN`,
`NOBYPASSRLS`, non-owner role with narrowly scoped grants and no ability for
`aass_app` to `SET ROLE` to it. A narrowly granted `SECURITY DEFINER` function
could be owned by that role; it must use a hardened trusted `search_path`
(for example `pg_catalog, app_private, pg_temp`, with `pg_temp` last), schema-
qualify sensitive objects, and revoke default `PUBLIC EXECUTE` in the same
transaction before granting execution only to the intended runtime role. It
must validate a short-lived, one-time HMAC-signed capability binding actor,
role, transfer, student, source/destination campuses, expiry, and nonce. A
caller-settable GUC alone is never authorization. These are design constraints,
not an implemented bypass/finalization feature; prove them against forced RLS
and adversarial direct-SQL tests before enabling cross-campus movement.

## 3. Required authorization contract

The proposed finalization action is initiated in the **source-campus context** by a source-campus `REGISTRAR` or `CAMPUS_ADMIN`. A `SUPER_ADMIN` may act only after the authenticated tenant context has explicitly selected the transfer's source campus. The controller must still enforce the authenticated role and source-campus binding; a caller-supplied tenant header or transfer ID is never authority by itself.

Before any mutation, the service must verify all of the following inside the database transaction:

1. The transfer exists, belongs to the selected source campus and remains `READY_TO_FINALIZE`.
2. The source and destination campuses still belong to the same organization and are both active.
3. The Student is still active and belongs to the source campus.
4. The referenced source Enrollment still belongs to that Student/source campus and is still `ENROLLED`.
5. The chosen destination AcademicYear and Section still belong to the destination campus and match each other.
6. The transfer's guardian-consent requirement is satisfied. When consent was required, the acknowledgement actor and home-campus Guardian–Student link must still be valid.
7. There is no destination Enrollment for the Student and selected AcademicYear.
8. The destination section still has capacity at the instant of finalization, not merely when it was accepted.
9. Classify the Student's linked `User` before moving any account. The current admissions provisioning code may link an existing account found by guardian email to `Student.userId` without checking its role. A `STUDENT` account owned by the source campus may move with the Student. A `PARENT` account must stay at its home campus and may be retained only when it is the verified linked Guardian login for this child; destination access is granted through `GuardianCampusAccess`, never by moving the parent's account. Any other role, campus mismatch, or ambiguous link must fail closed for manual data correction.

The source office is the final actor because the Student still belongs to the source campus until the atomic operation commits. Destination acceptance remains a separately recorded prerequisite, not an implied source-office permission to choose a different placement.

## 4. One transaction; no RLS bypass

The implementation must use one Prisma interactive transaction on the normal non-owner application connection. It must not use a superuser, `BYPASSRLS`, `SET row_security = off`, or a broad cross-campus policy.

### Proposed narrow RLS mechanism

Use a transaction-local `app.student_transfer_finalize_id` context value, set by server code only after the source-campus actor has been authenticated and the matching transfer row has been locked and revalidated. The value must never be accepted from a request body, query parameter, or header. A custom PostgreSQL setting is not a credential: a database session can generally set custom `app.*` settings itself. The setting must never be the sole authorization condition. A direct-SQL adversarial test must try to set it manually. The final database capability must combine the exact locked transfer, Student, source/destination campus, and state checks with a server-authenticated execution path that an ordinary `aass_app` SQL session cannot forge. If the normal runtime role can authorize a move merely by setting this GUC, reject this design and use a separately protected, non-`BYPASSRLS` executor role/function with narrow grants or another proof-carrying capability.

A separately reviewed policy change may permit exactly one Student row, identified by the locked transfer's `studentId`, to be read/updated from its declared source campus to its declared destination campus while:

- `app.tenant_id` remains the transfer's source campus for the identity move;
- the context transfer ID matches the row being finalized;
- the transfer remains `READY_TO_FINALIZE`;
- the Student's old campus is the transfer source and its new campus is the transfer destination.

The User policy exception may permit only a dedicated `STUDENT` User row linked to the exact Student and only from the same source to destination pair. Update that account before changing the Student row so the pre-move link remains provable while the Student is source-visible. The current `authVersionForUser` fingerprint includes `campusId`; changing the student's User campus therefore invalidates the old source-campus bearer token at the next request. The student must sign in again and receive a destination-campus session. Do not preserve or rebind a stale source-campus token. A linked `PARENT` account is not moved: validate that it is the child's linked Guardian login, retain its home-campus identity, and add destination access through GuardianCampusAccess. Parent tokens remain tied to the home-campus account; the Auth guard grants requested destination scope only while an active matching `GuardianCampusAccess` exists. If the link is ambiguous or another role is present, abort. If the Student has no linked User, skip the User update.

The ordinary policy path remains unchanged for every other row and every other transaction. The exception must not expose other students, accounts, enrollments, or historical records. If this exact policy shape cannot be proven with forced RLS tests under `aass_app`, do not implement finalization using an alternate privileged role.

A custom PostgreSQL setting is transaction context, not an end-user credential. Its use is safe only inside the trusted API transaction after authentication and row-lock validation; the application must never expose raw SQL access or accept the setting from clients. Adversarial tests must attempt to forge, reuse, mismatch, and omit the setting.

## 5. Proposed atomic operation order

Keep a consistent lock order so cancellation, retries, and concurrent finalization serialize predictably:

1. Begin one transaction and set the source-campus tenant.
2. Lock the StudentTransfer row `FOR UPDATE`. A retry after successful completion returns the existing completed result without repeating work.
3. Lock and revalidate the Student and source Enrollment rows. Lock the destination Section row and revalidate its AcademicYear and capacity.
4. Collect the Student's linked guardian IDs and any guardian User IDs while the source-campus relationships are visible. Build the immutable transfer packet from an explicit source-record allow-list.
5. Set the validated finalization capability. Move a linked User only when it is a dedicated `STUDENT` account owned by the source campus; this changes the account's campus-bound auth-version fingerprint, so its previous source-campus token must fail closed and the student must authenticate again at the destination. Keep a verified linked `PARENT` account at home campus; its destination requests remain gated by GuardianCampusAccess. Then update the Student campus from source to destination. Do not move Guardian records or guardian User accounts.
6. Mark the old source Enrollment `TRANSFERRED_OUT`.
7. Switch `app.tenant_id` locally to the destination campus, revalidate destination-owned placement, and create exactly one destination Enrollment for the selected AcademicYear and Section.
8. Grant/re-activate `GuardianCampusAccess` for linked guardians who have portal accounts. Respect the unique `[guardianId, campusId]` key: do not create duplicate memberships. Existing active memberships are retained; previously revoked memberships may be reactivated with the new transfer provenance.
9. Insert the immutable, versioned `StudentTransferPacket` and its SHA-256 digest. The payload must be built from a documented field allow-list, not by serializing broad Prisma objects.
10. Switch back to the source tenant, update the transfer to `COMPLETED` with its destination Enrollment and finalization actor/time, append the matching `COMPLETED` event, and insert the campus audit row inside the same transaction.
11. Commit only after all database constraints and deferred transfer-event checks pass. Any error at any point rolls back every mutation, including the Student/User campus changes.

All status, destination Enrollment, packet, guardian membership, event, and audit writes belong to this same transaction. An audit write after commit is insufficient for this operation because it could fail after the student move has already committed.

## 6. Capacity and concurrency are hard gates

A count performed at acceptance time is not sufficient. Finalization must recheck capacity while coordinating with **every** Enrollment creation/reactivation path. Locking the Section row in the finalization service alone is not a global guarantee if another Enrollment writer does not acquire the same lock.

Before enabling finalization, every Enrollment writer must use one shared capacity lock protocol. The code audit identified these paths: `EnrollmentService.create` and `batch` count then insert; `EnrollmentService.update` rechecks section moves but currently allows reactivation to `ENROLLED` without a capacity recheck; `AdmissionsService.provision` counts then creates an enrollment; and `AcademicService.updateSection` can reduce capacity without comparing it to current `ENROLLED` count. The companion capacity change introduces `lockSectionCapacityRows`, which locks affected Section rows in stable order before the count/write in manual create, batch, reassignment/reactivation, admissions auto-placement, and capacity reductions. The broader API-service scan found no fourth Enrollment writer; the other API modules only read enrollment/roster data, while `StudentTransferService.accept` performs a destination capacity preflight but does not reserve or create an Enrollment. Normal batch enrollment still respects capacity; the explicit registrar `overrideCapacity` remains a deliberate override and must never be used by transfer finalization. Keep the lock and count in one transaction, and prove both create and cross-section reassignment last-seat races with independent API transactions. If an existing section is already over capacity, do not demote or delete learners to hide it.

The destination database unique key on `[studentId, academicYearId]` remains the final duplicate-enrollment guard. `AcademicYear` is campus-scoped (`campusId` is required and `[campusId, code]` is unique), so the source and destination rows for the same school-year code have different IDs. A same-school-year transfer must use the validated destination campus's `targetAcademicYearId` when creating the destination Enrollment; it must not reuse the source campus's AcademicYear ID. This allows the source `TRANSFERRED_OUT` Enrollment to remain as history while the destination campus receives its own Enrollment for that same school-year code, without weakening the one-enrollment-per-student-per-campus-year uniqueness rule. Translate uniqueness and capacity conflicts into safe API conflicts, with the entire transaction rolled back.

## 7. Records, packet, and guardian handling

Historical grades, attendance, tasks, finance, receipts, and other source-campus records remain in their original campus tables. Do not bulk-reassign those rows to the destination or widen their tenant policies. The destination receives only the versioned transfer packet and its approved allow-listed records.

**Post-move visibility consequence:** after `Student.campusId` changes, source-campus RLS continues to expose the old source `Enrollment` row (with status `TRANSFERRED_OUT`), but it no longer exposes the live `Student` row. An inner join from the source Enrollment to Student therefore no longer returns the learner, and a left join cannot hydrate the Student relation. This is not data deletion, but existing source-side API paths that require the live Student relation are not a reliable archival interface after finalization. Examples in current code include `AcademicReportsService.sf9Card` (Enrollment with Student/Person), `GradingService.sheet`, `AttendanceService.roster`, and `EnrollmentService.profile` (which first looks up Student under the active campus). Finalization must generate the immutable allow-listed `StudentTransferPacket` before moving Student, and provide an explicit, audited transfer-archive view for the source and destination offices through the shared transfer aggregate. It must not solve this by widening Student RLS or making source historical tables visible to the destination. The existing transfer packet RLS permits both participating campuses to read that one packet while unrelated campuses remain excluded.

The packet allow-list must be explicitly reviewed against the actual Prisma models before implementation. It must exclude payment gateway data, raw payment instruments, receipt internals, unrelated guardian details, security/audit metadata, and private staff notes. It should include only the official identity and academic records required by the school's transfer policy. Canonicalize the packet JSON before hashing; keep the packet immutable after insertion.

Guardian records remain home-campus-owned. The transfer may grant the linked guardian's portal account access to the destination through `GuardianCampusAccess`; it must not move the Guardian or Parent User to the destination campus. A guardian without a portal User does not receive a portal membership row.

## 8. Required adversarial integration tests

All tests run against a disposable PostgreSQL database using the same non-superuser `aass_app` role with `FORCE ROW LEVEL SECURITY`. No Neon/production database or student records are used.

**Success cases:** consent-required and consent-not-required transfers; mid-year transfer where source and destination AcademicYear rows have the same code but distinct campus-owned IDs; Student with no linked login; dedicated `STUDENT` login moved with the Student and forced to re-authenticate because its campus-bound auth version changes; old source token rejected after the move; linked `PARENT` login retained at home campus and destination scope available only through active GuardianCampusAccess; multiple guardians and siblings; guardian with no portal account; existing active membership; revoked membership reactivation; correct source and destination enrollments; immutable packet hash; contiguous event sequence; atomic audit entry; idempotent retry.

**Authorization/RLS negatives:** wrong source tenant, destination tenant attempting to finalize, unrelated campus, wrong organization, wrong transfer ID in the transaction setting, a manually forged GUC, setting omitted, forged destination, another Student ID, another User ID, non-`STUDENT`/non-`PARENT` linked user, parent account not linked to the child's Guardian, non-ready transfer, missing guardian consent, stale Guardian–Student link, and direct SQL attempts under the ordinary runtime role.

**Race and rollback cases:** two concurrent finalizers; finalization racing cancellation; two students competing for the last seat; a destination enrollment created after acceptance; source Enrollment status changed after release; Student disabled after acceptance; duplicate destination Enrollment; failure injected after each mutation stage (source Enrollment, User, Student, destination Enrollment, guardian membership, packet, status/event, and audit). Every injected failure must leave the database exactly as it was before the transaction.

**Post-transfer visibility:** simulate the post-move row state under existing forced RLS policies in a disposable transaction: source retains the `TRANSFERRED_OUT` Enrollment row but cannot hydrate its moved Student through a join; destination sees the moved Student but not the source Enrollment; both participating campuses can read the one immutable transfer packet; unrelated campuses cannot read the Student, User, Enrollment, guardian memberships, or packet. Verify the simulation rolls back exactly. Historical source-campus records remain source-scoped.

## 9. Delivery gates

1. Verify the shared Section-row capacity lock across all new Enrollment writers and finish the exact packet field allow-list.
2. Implement the RLS policy and trigger changes in a separate migration step with direct SQL positive/negative tests.
3. Implement the transaction service and endpoint; keep the route unavailable until all forced-RLS and rollback tests pass.
4. Run the standard CI matrix and the WSL self-hosted matrix on the same commit.
5. Review the diff, SQL policy behavior, packet contents, and rollback artifacts before changing this draft status.

Until those gates are met, `READY_TO_FINALIZE` remains a review-only state. No production migration, deployment, or student movement is authorized by this design document.
