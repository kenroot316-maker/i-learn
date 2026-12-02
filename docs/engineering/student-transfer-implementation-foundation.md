# Student-transfer foundation: schema and access contract

**Status:** Isolated implementation foundation; transfer APIs are not yet complete.  
**Branch:** `feature/student-transfer-foundation-2026-12-02`  
**Baseline:** `integration/preservation-baseline-2026-12-01` at `05ce9bc930fe49f910cdd967c0f152af82591d15`

## This change includes

- `Campus.status`: ACTIVE, SUSPENDED, ARCHIVED; existing/new campuses retain an ACTIVE default. ARCHIVED is terminal through the SUPER_ADMIN campus update API.
- `StudentTransfer`: same-organization source/destination workflow, tied to Student and source Enrollment, with immutable identity/provenance fields, approval actors, target section/year, guardian acknowledgement, idempotency key, and finalization metadata.
- `StudentTransferEvent`: append-only state/event history.
- `StudentTransferPacket`: one immutable, versioned JSON packet per transfer with SHA-256 integrity metadata. Its future builder must use a documented field allow-list; it must exclude raw payment/gateway data, official receipt internals, security/audit metadata, unrelated guardian details, and private staff notes.
- `GuardianCampusAccess`: explicit campus membership for one guardian's authenticated User. This is not a generic user campus switch and does not replace the GuardianStudent relationship.

## Tenant access contract

- StudentTransfer is visible only in the source or destination campus context; events and packet inherit that limited visibility.
- GuardianCampusAccess is protected by campus RLS.
- Guardian remains owned by its home campus. An active membership permits the same Guardian row to be resolved in an additional campus context.
- A PARENT's alternate `x-tenant-id` is checked against GuardianCampusAccess in a transaction with `app.tenant_id` set to the requested campus. The verified account's actual home campus and authVersion remain unchanged.
- Student, User, Enrollment, finance, attendance, grades, tasks, and generic tenant policies do not gain broad cross-campus access in this foundation.

## SQL sidecar safeguards

- Distinct source/destination campuses within the same Organization.
- Both campuses must be ACTIVE for forward transfer transitions.
- Source Student and source Enrollment ownership are checked at request creation.
- Target Section and AcademicYear must match the destination campus and each other when selected.
- Transfer state transitions are monotonic; one non-terminal transfer per Student is enforced.
- Transfer identity/provenance fields cannot be rewritten after creation.
- Event and packet rows are append-only.

## Still required before this feature is complete

1. Implement request, source release, destination accept/reject, guardian acknowledgement, cancellation/expiry, and SUPER_ADMIN finalization APIs.
2. Implement one atomic finalization transaction that updates Student + linked User, marks source Enrollment TRANSFERRED_OUT, creates destination Enrollment, grants parent access, writes events, and builds the allow-listed packet.
3. Design/test a narrowly scoped RLS transfer context permitting only the exact approved Student/User move. No BYPASSRLS, generic policy broadening, or direct cross-campus data reads.
4. Run PostgreSQL integration tests with the least-privilege runtime role and FORCE RLS enabled, including forged transfer IDs, unapproved requests, third-campus target, concurrency, and rollback injection.
5. Add parent campus-selection UI and E2E tests for partial sibling transfers.
6. Validate and build on the WSL runner. Production rollout still needs a separate migration/rollback/release plan.
