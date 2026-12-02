# Student transfer finalization: security and transaction design

**Status:** Technical design draft for a separately reviewed implementation stage.  
**Implementation status:** Not implemented. No finalization endpoint, RLS exception, production migration, or student movement is enabled by this document.  
**Foundation:** `feature/student-transfer-lifecycle-2026-12-02` at `06d414555d83ed2e919c5165a41a98c2b75d610f`.

## 1. Why finalization is a separate stage

The current workflow intentionally ends at `READY_TO_FINALIZE`. That is a safe approval boundary: source release, destination acceptance, and any required guardian consent are recorded, but the Student, linked student User, and source Enrollment remain unchanged.

The existing tenant rules make a direct campus move fail closed:

- Student, Enrollment, Section, and AcademicYear use forced campus RLS. Their normal `USING` and `WITH CHECK` conditions require the row's `campusId` to equal `app.tenant_id`.
- User has a special read policy for login and network accounts, but its write check still prevents a tenant-bound update from changing a user's campus to another campus.
- The API's `withTenant` helper opens a transaction and sets `app.tenant_id` locally. It does not provide a cross-campus finalization primitive.
- `aass_app` is a non-superuser application role and the owner of the schema/tables. `FORCE ROW LEVEL SECURITY` therefore still applies to it.
- The current transfer trigger deliberately rejects `COMPLETED` and reserves destination-enrollment/finalization fields. Those protections must remain until a separately tested implementation replaces them.

A sequence of separately committed source and destination operations is unacceptable: a failure between commits could leave a released student with no destination enrollment, or a destination enrollment without the matching source release and ledger event.

## 2. Required authorization contract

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
9. Any linked student login is actually the Student's linked `User`, has the expected `STUDENT` role, and is still owned by the source campus. If a linked login exists but those checks fail, finalization must stop rather than silently detach or reassign it.

The source office is the final actor because the Student still belongs to the source campus until the atomic operation commits. Destination acceptance remains a separately recorded prerequisite, not an implied source-office permission to choose a different placement.

## 3. One transaction; no RLS bypass

The implementation must use one Prisma interactive transaction on the normal non-owner application connection. It must not use a superuser, `BYPASSRLS`, `SET row_security = off`, or a broad cross-campus policy.

### Proposed narrow RLS mechanism

Use a transaction-local `app.student_transfer_finalize_id` context value, set by server code only after the source-campus actor has been authenticated and the matching transfer row has been locked and revalidated. The value must never be accepted from a request body, query parameter, or header.

A separately reviewed policy change may permit exactly one Student row, identified by the locked transfer's `studentId`, to be read/updated from its declared source campus to its declared destination campus while:

- `app.tenant_id` remains the transfer's source campus for the identity move;
- the context transfer ID matches the row being finalized;
- the transfer remains `READY_TO_FINALIZE`;
- the Student's old campus is the transfer source and its new campus is the transfer destination.

The User policy exception must be even narrower: it may permit only the linked User row for that exact Student, only with role `STUDENT`, and only from the same source to destination pair. Update the linked User before changing the Student row so the RLS check can prove the pre-move User–Student link while the Student remains source-visible. If the Student has no linked User, skip that update.

The ordinary policy path remains unchanged for every other row and every other transaction. The exception must not expose other students, accounts, enrollments, or historical records. If this exact policy shape cannot be proven with forced RLS tests under `aass_app`, do not implement finalization using an alternate privileged role.

A custom PostgreSQL setting is transaction context, not an end-user credential. Its use is safe only inside the trusted API transaction after authentication and row-lock validation; the application must never expose raw SQL access or accept the setting from clients. Adversarial tests must attempt to forge, reuse, mismatch, and omit the setting.

## 4. Proposed atomic operation order

Keep a consistent lock order so cancellation, retries, and concurrent finalization serialize predictably:

1. Begin one transaction and set the source-campus tenant.
2. Lock the StudentTransfer row `FOR UPDATE`. A retry after successful completion returns the existing completed result without repeating work.
3. Lock and revalidate the Student and source Enrollment rows. Lock the destination Section row and revalidate its AcademicYear and capacity.
4. Collect the Student's linked guardian IDs and any guardian User IDs while the source-campus relationships are visible. Build the immutable transfer packet from an explicit source-record allow-list.
5. Set the transaction-local finalization context. Update the linked student User from source to destination (when one exists), then update the Student campus from source to destination. Do not move Guardian records or guardian User accounts.
6. Mark the old source Enrollment `TRANSFERRED_OUT`.
7. Switch `app.tenant_id` locally to the destination campus, revalidate destination-owned placement, and create exactly one destination Enrollment for the selected AcademicYear and Section.
8. Grant/re-activate `GuardianCampusAccess` for linked guardians who have portal accounts. Respect the unique `[guardianId, campusId]` key: do not create duplicate memberships. Existing active memberships are retained; previously revoked memberships may be reactivated with the new transfer provenance.
9. Insert the immutable, versioned `StudentTransferPacket` and its SHA-256 digest. The payload must be built from a documented field allow-list, not by serializing broad Prisma objects.
10. Switch back to the source tenant, update the transfer to `COMPLETED` with its destination Enrollment and finalization actor/time, append the matching `COMPLETED` event, and insert the campus audit row inside the same transaction.
11. Commit only after all database constraints and deferred transfer-event checks pass. Any error at any point rolls back every mutation, including the Student/User campus changes.

All status, destination Enrollment, packet, guardian membership, event, and audit writes belong to this same transaction. An audit write after commit is insufficient for this operation because it could fail after the student move has already committed.

## 5. Capacity and concurrency are hard gates

A count performed at acceptance time is not sufficient. Finalization must recheck capacity while coordinating with **every** Enrollment creation/reactivation path. Locking the Section row in the finalization service alone is not a global guarantee if another Enrollment writer does not acquire the same lock.

Before enabling finalization, inspect all Enrollment writes and introduce one shared database-enforced or universally shared locking rule for transitions into `ENROLLED`. The rule must serialize the seat check with the insert/update and must account for moves between sections. Validate behavior when an existing section is already over capacity; do not silently delete or demote existing enrollments.

The destination database unique key on `[studentId, academicYearId]` remains the final duplicate-enrollment guard. Translate uniqueness and capacity conflicts into safe API conflicts, with the entire transaction rolled back.

## 6. Records, packet, and guardian handling

Historical grades, attendance, tasks, finance, receipts, and other source-campus records remain in their original campus tables. Do not bulk-reassign those rows to the destination or widen their tenant policies. The destination receives only the versioned transfer packet and its approved allow-listed records.

The packet allow-list must be explicitly reviewed against the actual Prisma models before implementation. It must exclude payment gateway data, raw payment instruments, receipt internals, unrelated guardian details, security/audit metadata, and private staff notes. It should include only the official identity and academic records required by the school's transfer policy. Canonicalize the packet JSON before hashing; keep the packet immutable after insertion.

Guardian records remain home-campus-owned. The transfer may grant the linked guardian's portal account access to the destination through `GuardianCampusAccess`; it must not move the Guardian or Parent User to the destination campus. A guardian without a portal User does not receive a portal membership row.

## 7. Required adversarial integration tests

All tests run against a disposable PostgreSQL database using the same non-superuser `aass_app` role with `FORCE ROW LEVEL SECURITY`. No Neon/production database or student records are used.

**Success cases:** consent-required and consent-not-required transfers; Student with and without a linked login; multiple guardians; guardian with no portal account; existing active membership; revoked membership reactivation; correct source and destination enrollments; immutable packet hash; contiguous event sequence; atomic audit entry; idempotent retry.

**Authorization/RLS negatives:** wrong source tenant, destination tenant attempting to finalize, unrelated campus, wrong organization, wrong transfer ID in the transaction setting, setting omitted, forged destination, another Student ID, another User ID, User role not `STUDENT`, non-ready transfer, missing guardian consent, stale Guardian–Student link, and direct SQL attempts under the runtime role.

**Race and rollback cases:** two concurrent finalizers; finalization racing cancellation; two students competing for the last seat; a destination enrollment created after acceptance; source Enrollment status changed after release; Student disabled after acceptance; duplicate destination Enrollment; failure injected after each mutation stage (source Enrollment, User, Student, destination Enrollment, guardian membership, packet, status/event, and audit). Every injected failure must leave the database exactly as it was before the transaction.

**Post-transfer visibility:** destination can see the moved Student, destination Enrollment, and allowed packet; source cannot read the moved Student through ordinary tenant access; unrelated campuses cannot see the Student, User, Enrollment, guardian memberships, or packet. Historical source-campus records remain source-scoped.

## 8. Delivery gates

1. Finish the enrollment-write/capacity audit and the exact packet field allow-list.
2. Implement the RLS policy and trigger changes in a separate migration step with direct SQL positive/negative tests.
3. Implement the transaction service and endpoint; keep the route unavailable until all forced-RLS and rollback tests pass.
4. Run the standard CI matrix and the WSL self-hosted matrix on the same commit.
5. Review the diff, SQL policy behavior, packet contents, and rollback artifacts before changing this draft status.

Until those gates are met, `READY_TO_FINALIZE` remains a review-only state. No production migration, deployment, or student movement is authorized by this design document.
