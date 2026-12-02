# ADR-0001: Safe inter-campus student transfer

- **Status:** Draft — design gate, not implemented
- **Date:** 2026-12-02
- **Related issue:** [#46 — Implement safe, auditable inter-campus student transfer workflow](https://github.com/kenroot316-maker/i-learn/issues/46)
- **Baseline:** `integration/preservation-baseline-2026-12-01` (source reviewed at commit `506e86a17ef30fd2472d032274abe5d9d883106a`)
- **Scope:** Same-organization campus-to-campus student transfer only. Cross-organization movement is explicitly out of scope.

## Context and verified constraints

The current API has two different operations that must not be confused with a student transfer:

1. `PATCH /enrollment/:id` can change an enrollment status (including `TRANSFERRED_OUT`) or reassign a learner to another section in the same academic year. It does not change `Student.campusId`.
2. `PATCH /users/:id` can reassign an account's campus under role restrictions. It does not move the linked Student, enrollments, guardian relationships, or student history.

The application enforces tenant scope in more than one layer:

- `bindTenantToUser()` pins campus-bound roles to the campus on their User row. A requested `x-tenant-id` for another campus is rejected.
- `withTenant()` sets the transaction-local `app.tenant_id` and all normal tenant reads/writes are subject to PostgreSQL RLS.
- `Student`, `Guardian`, `Enrollment`, and the principal academic, finance, attendance, task, and faith records use ENABLE + FORCE RLS with a campus equality predicate.
- `GuardianStudent` has no direct RLS policy; its access is explicitly checked by the parent portal, while the related Student and Guardian rows are tenant-scoped.
- A `PARENT` account is tied to one `User.campusId` today. The portal resolves the Guardian from `Guardian.userId` inside that campus context.

The Student record has direct or relation-backed dependencies including GuardianStudent, Enrollment, AttendanceRecord, AttendanceScan, Grade, Assessment, Payment, SacramentRecord, RetreatAttendance, ServiceHourLog, TaskSubmission, TaskStudentOverride, Application.provisionedStudentId, ExcuseLetter, and the optional linked User. Several child records have their own `campusId` and forced tenant RLS. The linked User also has its own campus and session generation.

**Consequence:** updating only `Student.campusId` is not a valid transfer. It can strand source-campus history behind source-campus RLS, break student login, and make a parent unable to select the destination campus. Moving every child record to the destination would be worse: it would rewrite the historical tenant that created the record and may violate the retention, accounting, and audit meaning of the source record.

## Decision principles

1. **Preserve provenance.** A record remains owned by the campus that created or legally maintains it. Do not bulk-rewrite historic attendance, grades, payments, assessments, task submissions, faith records, audit logs, or original enrollment rows to the destination campus.
2. **Require bilateral workflow.** A transfer must have a source-campus release and destination-campus acceptance. Neither campus administrator can unilaterally move a learner across campuses.
3. **Constrain scope.** A normal transfer is allowed only between active, non-archived campuses in the same Organization. Cross-organization moves are refused and require a separately designed process.
4. **Make identity and access explicit.** The Student, linked student User, Guardian relationships, parent User, campus context, and session invalidation must be handled as one reviewed operation.
5. **Use one atomic finalization boundary.** Finalization must be idempotent, concurrency-safe, fully audited, and all-or-nothing. A partial failure must leave the student at the source campus with the request still in its prior state.
6. **Fail closed.** Missing source/target acceptance, unresolved parent access, conflicting active enrollments, target capacity failure, or inconsistent user/guardian links prevent finalization.
7. **No direct production experimentation.** Schema and RLS changes must be proven on disposable CI PostgreSQL and an isolated Neon branch. Production schema/data remain untouched until a separately reviewed release plan exists.

## Proposed workflow and state machine

A `StudentTransfer` record should be a first-class workflow entity, not an informal enrollment status:

`REQUESTED → SOURCE_RELEASED → DESTINATION_ACCEPTED → READY_TO_FINALIZE → COMPLETED`

Terminal alternatives: `REJECTED`, `CANCELLED`, and `EXPIRED`.

The exact sequence may be represented with fewer statuses if the event history preserves the same approvals and actors. At minimum the record must capture:

- Student, source campus, destination campus, and Organization.
- Requester and request timestamp.
- Transfer reason and effective date.
- Source-campus release actor, timestamp, and decision note.
- Destination-campus acceptance actor, timestamp, and decision note.
- Required guardian acknowledgement/consent for minors, with evidence and timestamp.
- Target academic year and section, if known at acceptance time.
- Finalization actor/time, resulting destination enrollment ID, and idempotency key.
- Rejection/cancellation/expiry actor, timestamp, and reason.

### Roles and approval boundaries

- A source-campus Registrar or Campus Admin may prepare and submit a request for a student in their own campus.
- A destination-campus Registrar or Campus Admin may accept or reject the incoming request for their own campus, subject to target section/year validation.
- A source-campus decision is required before target acceptance can finalize.
- The actual cross-campus state mutation must be performed by a dedicated network-level authorization path (initially SUPER_ADMIN only) after both campus decisions are present. It must not be implemented by loosening the existing campus role guard.
- HR_OFFICER should not receive student-record mutation rights merely because it is network-scoped; grant that authority only through an explicit product/security decision.
- Guardian acknowledgement is required where the student's legal/consent status makes it applicable. It must not be treated as a substitute for source release or destination acceptance.

## Identity, parent portal, and history requirements

### Student login

If the Student has a linked User account, finalization must move the User's campus assignment in the same transaction as the Student campus change and increment `sessionGeneration`. The auth version check then forces old access tokens to be renewed. The operation must not silently convert a campus role into a network role or leave a campus-scoped account without a campus.

### Parent / Guardian continuity — blocking dependency

The existing PARENT model supports one campus per account. A guardian may have multiple linked children, and not all children necessarily transfer together. Changing `Guardian.campusId` or `User.campusId` to the destination can therefore break access to siblings who remain at the source. Leaving both at the source means the parent cannot select the destination under current `bindTenantToUser()` rules.

Before a transfer can be finalized, one of these designs must be implemented and tested:

- **Preferred:** explicit multi-campus Guardian membership/authorization (for example, a `GuardianCampusAccess` relation scoped to a campus), a parent tenant-selection path that verifies membership before changing request context, and matching RLS predicates for the Guardian/User access required by the portal; or
- A clearly enforced business rule that forbids partial sibling transfers and proves all linked children/guardian accounts move together without losing access. This is a less flexible fallback and must not be silently assumed.

Any multi-campus parent design must continue to return only children explicitly linked to that Guardian. Campus membership must not grant access to every learner in a campus. Student detail, finance, grades, attendance, and documents still require the GuardianStudent relationship check and tenant RLS.

### Historical records

- Original source-campus records keep their original `campusId`, identifiers, creator, timestamps, and financial/audit meaning.
- The destination must receive a deliberate, read-only transfer packet or a narrowly authorized historical-record view. It must identify the source campus and record provenance; it must not pretend the source created the record.
- Do not implement a generic "read both campuses" mode or a broad RLS exception for all records. The access design must be limited to a specific completed transfer and the record families approved for sharing.
- Define which historical records are transmitted (e.g. official academic transcript, attendance summary, and authorized transfer documents) and which are not (e.g. payment gateway internals, internal audit/security events, unrelated guardian data, private staff notes). Finance history requires explicit accounting and reconciliation rules.
- The source campus retains the authoritative original. Any destination copy is marked as a received, immutable transfer record with source attribution and verifiable linkage to the transfer event.

## Transaction and RLS design gates

Do not attempt finalization as a sequence of ordinary controller calls or two separate `withTenant()` transactions. There must be one database transaction and a fixed lock order for:

1. Student row.
2. Existing transfer request row (or idempotency key reservation).
3. Relevant active enrollment rows.
4. Source and destination campus rows (stable ID ordering).
5. Guardian relationships and the linked student/parent User rows.
6. The destination Section row and capacity check.

The transaction must revalidate all conditions after acquiring locks: current source campus, same Organization, target active/non-archived, request state, source release, destination acceptance, guardian approval, no conflicting active enrollment, target year/section ownership, and capacity.

RLS is the main technical design issue. A source tenant transaction cannot simply update a Student row so that its new `campusId` is the target: the existing forced `WITH CHECK (campusId = app.tenant_id)` correctly rejects that write. Do not solve this by disabling FORCE RLS, granting BYPASSRLS to the runtime role, or changing the generic tenant policy to admit arbitrary source/target campuses.

The implementation must choose one narrowly scoped mechanism and document its threat model before schema work:

- a small SECURITY DEFINER database routine with a fixed safe `search_path`, explicit caller/role/request/organization validation, row locks, strict input checks, and EXECUTE granted only to the runtime role; or
- a purpose-built transaction context/policy that is set only by the server-side transfer service, is transaction-local, is checked against a persisted accepted transfer, and is incapable of broadening ordinary API queries.

The selected mechanism must be tested using the real least-privilege runtime DB role with FORCE RLS enabled. Unit tests that mock the DB are not sufficient.

Audit events for source release, destination acceptance, guardian approval, and finalization should be committed atomically with the state transition (or through an atomic outbox). A post-commit audit call that can fail independently is not enough for this operation.

## Required tests

### Authorization and tenant isolation
- Source-campus Registrar/Admin can request only for a student in their own campus.
- Destination-campus Registrar/Admin can see and decide only transfers addressed to their own campus.
- Neither campus admin can finalize a cross-campus move or reassign a User to a different campus through the existing Users endpoint.
- SUPER_ADMIN can coordinate/finalize only after all required approvals.
- HR_OFFICER, faculty, student, parent, accounting, and unrelated campus roles cannot perform transfer mutations unless a separately documented permission is approved.
- Cross-organization, self-transfer, archived/inactive target, unknown target, and wrong-source requests are refused without leaking student PII.
- Transfer lists and details do not reveal records for unrelated campuses or organizations.

### State, concurrency, and atomicity
- Request, release, accept, reject, cancel, expire, and complete transitions obey the state machine.
- Duplicate/replayed requests are idempotent.
- Concurrent finalizations produce exactly one completion and one conflict/no-op.
- Concurrent destination section enrollment honors capacity.
- A failure injected after each write rolls back the entire finalization.
- A student cannot have two active campus transfers.
- A conflicting enrollment or student-status change during approval invalidates the transfer or forces explicit review.

### Identity and records
- Student and linked User campus IDs match after completion; session generation increments and old tokens are rejected.
- Parents retain access to each child who remains linked to them, including children at both source and destination after a partial sibling transfer.
- Parent authorization never expands to unrelated students.
- Source history remains source-owned and source campus data remains intact.
- Destination receives only the approved read-only transfer packet, with source attribution and integrity linkage.
- Old and new enrollment records have correct campus ownership and status; destination section/capacity checks are valid.
- Finance totals, official receipt identity, allocations, payment references, and audit provenance do not get rewritten or duplicated.

## Delivery plan

1. **This ADR / design review:** establish parent membership, transfer authorization, historical packet, and RLS mechanism before coding.
2. **Schema/API foundation:** add transfer workflow records and guardian campus membership in a dedicated feature branch. Generate migrations from the current Prisma schema and manually review the SQL. Do not apply to production.
3. **Request and decision APIs:** implement source release, destination acceptance, guardian acknowledgement, cancellation, expiry, and immutable audit events.
4. **Finalization routine:** implement the one-transaction move, new enrollment, student User/session update, parent membership, and transfer packet.
5. **Verification:** extend disposable PostgreSQL CI with the least-privilege role and forced RLS; add real HTTP role matrices, parent multi-campus tests, concurrency races, and rollback injection.
6. **Preview and release:** wait for matching frontend/API preview deployments and full acceptance checks. Production migration and deployment require a separate reviewed release/rollback plan.

## Explicit non-goals

- No cross-organization student migration.
- No automatic bulk movement of student history rows.
- No generic campus switching for campus-bound roles.
- No disabling or bypassing RLS.
- No direct changes to production schema, records, credentials, domains, or deployments as part of this ADR.

## Approval checklist before implementation

- [ ] Confirm that source release + destination acceptance + SUPER_ADMIN finalization is the intended authority model.
- [ ] Confirm guardian multi-campus access as the preferred policy, including parent access to siblings left at the source.
- [ ] Confirm the exact historical record packet visible to the destination and its finance/accounting rules.
- [ ] Review and approve the SECURITY DEFINER vs transaction-context RLS implementation threat model.

## Implementation-readiness review (2026-12-02)

This review was performed against `integration/preservation-baseline-2026-12-01` after the verified type-check ordering fix at commit `05ce9bc930fe49f910cdd967c0f152af82591d15`. The fix changes only the root `package.json`; no transfer schema or application implementation has been made.

### Verified schema constraints that must shape the migration

1. **Same-year enrollment uniqueness currently blocks a correct transfer.** `Enrollment` has `@@unique([studentId, academicYearId])`. If the source-campus enrollment is retained as `TRANSFERRED_OUT`, a new destination-campus enrollment for the same learner and academic year cannot be inserted. Do not move or relabel the source enrollment. The migration proposal must change the uniqueness boundary to `[campusId, studentId, academicYearId]`, and the enrollment create/duplicate-check paths must explicitly scope duplicate detection to the campus. Add a regression test proving both source and destination enrollment records coexist for one student/year while duplicate enrollment within either campus is rejected.

2. **The same conflict exists in finance assessments.** `Assessment` also has `@@unique([studentId, academicYearId])`. A destination-campus assessment for the same academic year would collide with the source assessment even though the original source assessment must remain immutable and source-owned. The migration proposal must make that uniqueness campus-scoped (`[campusId, studentId, academicYearId]`) and update all generated Prisma unique selectors and finance service lookups accordingly. Keep source payments, OR numbers, allocations, and void/reissue history in the source campus; do not transfer, reissue, renumber, or duplicate those rows as part of the student move. The destination's new assessment/payment ledger is a distinct destination-campus financial relationship.

3. **Campus lifecycle is not currently represented.** The current `Campus` model has no active/suspended/archived status or `archivedAt` field. The requested precondition “active, non-archived campus” therefore cannot be reliably enforced today. Before transfer implementation, add an explicit campus lifecycle representation with a safe migration default for all existing campuses, and make request, destination acceptance, and finalization recheck it. Define whether `SUSPENDED` and `ARCHIVED` differ operationally; neither may be a transfer target. Do not infer campus activity from the presence of sections or an academic year.

4. **Enrollment and assessment history is linked to other source-owned structures.** `Enrollment` points to a source `Section` and `AcademicYear`; `Grade` points to source `Enrollment`, `Subject`, `Term`, and optionally `SectionSubject`. Those related rows are tenant-scoped too. Source-owned attendance, grades, scan evidence, tasks/submissions, service hours, faith records, excuses, assessments, payment allocations, admission applications, and audit rows must keep their original campus ownership. A destination history packet must be generated from an explicitly allow-listed set of fields/record types, be immutable and attributable to the source, and must not expose raw payment provider internals, private audit/security metadata, unrelated guardian data, or internal staff notes.

### Verified tenant, identity, and audit behavior

- `withTenant()` opens a transaction and sets transaction-local `app.tenant_id`. The generic tenant policies use `USING (campusId = app.tenant_id)` and the same `WITH CHECK`, and FORCE RLS is enabled for the tenant-owned tables. A normal source-campus transaction therefore cannot simply update `Student.campusId` to the destination.
- `bindTenantToUser()` currently treats `PARENT` as campus-bound just like other non-network roles: the authenticated account's single `User.campusId` pins the tenant, and a different `x-tenant-id` is rejected. `PortalController.resolveIdentity()` then finds one `Guardian` by `userId` inside that tenant. The `Guardian` row itself has campus RLS. A parent membership table alone is insufficient: the auth-time tenant-selection check, Guardian RLS visibility, and parent portal identity resolution must all be changed together and tested. Keep the actual `GuardianStudent` relationship check for every child detail; campus membership must never imply access to every child in that campus.
- `GuardianStudent` has no direct RLS policy today. Portal child-detail routes explicitly verify the Guardian–Student link. A new `GuardianCampusAccess`-style table must itself be tenant-scoped and must grant a parent only explicit access to the linked guardian record and linked children. Any custom Guardian policy must avoid a recursive/broad RLS bypass and must be tested with FORCE RLS and the runtime DB role.
- Student account tokens already carry an `authVersion` fingerprint derived from password hash, role, and campus ID; `JwtAuthGuard` resolves the current account on every request and rejects a stale fingerprint. Changing the linked student's `User.campusId` should therefore invalidate the old token. Still test this end-to-end. Incrementing `sessionGeneration` during transfer is an additional explicit revocation safeguard, not the only mechanism that makes the campus change visible to auth.
- The current enrollment service records audit through a separate call after the enrollment transaction completes. Do not copy that two-step pattern for finalization. The transfer's state change, destination enrollment, identity change, immutable transfer event(s), and any allowed transfer-packet rows must commit or roll back together. A dedicated transfer-event ledger is preferred over relying solely on an after-commit `AuditService` call.

### Required adjustments to the proposed data/API contract

- Add a first-class `StudentTransfer` aggregate with source/destination organization and campus IDs, student ID, state, requester, reason, effective date, source decision, destination decision, guardian consent/evidence when required, target academic year/section, idempotency key, and finalization outcome. Add append-only `StudentTransferEvent` records capturing each state transition and actor. The event must preserve actor name/role and the source and destination IDs as historical facts.
- The transfer aggregate must be readable by the source campus and destination campus only for their respective workflow purposes, with SUPER_ADMIN oversight through a separate network-authorized path. Its RLS policy must be deliberately different from the generic single-`campusId` policy and must not grant tenant-wide cross-campus record access. Every list/detail/decision endpoint must also filter by the caller's role and side of the transfer.
- Keep the state machine monotonic and explicit. Rejection, cancellation, and expiry are terminal; a new attempt creates a new transfer record. Retries of the same idempotency key return the existing outcome. Never revive a rejected or expired record by changing its status back to a pending state.
- Keep existing `PATCH /enrollment/:id` for same-campus enrollment status and section changes only. It must not serve as the transfer endpoint or as a way to set `TRANSFERRED_OUT` and then manually create a target record. Cross-campus movement is available only through the dedicated bilateral workflow and finalization boundary.
- Recheck same-organization membership, both campuses' lifecycle state, current Student source campus, linked User consistency, Guardian membership/consent, destination Section and AcademicYear campus consistency, destination capacity, conflicting enrollment/assessment, and pending transfers under locks at finalization—not only when the request is first submitted.
- The current `Campus` and `AcademicYear` models do not expose a general archived/active workflow in the fields reviewed. The transfer implementation must use explicit lifecycle fields and date/term rules that actually exist, rather than treating an arbitrary status or active-year helper as a permanent source of truth.

### RLS implementation decision gate — refine before coding

The generic RLS policies must remain unchanged for normal tenant operations. The implementation branch must include a written threat model and a working integration test using the actual least-privilege runtime role with FORCE RLS enabled. Compare these options before choosing:

1. A narrowly scoped, audited database finalization function with a fixed safe `search_path`, explicit grants, persisted-approval checks, deterministic row locks, and no general-purpose arbitrary-campus update interface; or
2. A transaction-local transfer context whose RLS policy verifies the context against a persisted, fully approved transfer record and exact student/source/destination tuple. Merely setting a custom PostgreSQL variable is not authorization: the policy must prove that a real approved transfer exists and that the target values match it.

Do not grant the application runtime role `BYPASSRLS`, disable FORCE RLS, broaden generic tenant policies, or allow callers to submit arbitrary campus IDs to a privileged routine. The final decision must be supported by tests that attempt to forge context, reuse an unrelated transfer ID, finalize an unapproved transfer, and update a different student's campus.

### Additional acceptance tests discovered in code review

- Same academic year: source and destination `Enrollment` rows coexist with their own campus IDs; a second enrollment in either campus/year is rejected.
- Same academic year finance: source and destination `Assessment` rows coexist when destination billing is required; source payments and official receipt identifiers remain unchanged.
- Campus lifecycle: suspended/archived source or destination behavior is explicit; no archived or suspended destination can accept or finalize.
- Student login: the Student row and linked User campus IDs change atomically; old JWT is rejected, fresh login resolves to the destination tenant.
- Parent partial transfer: one child may move while a sibling remains at source; the parent can select both authorized campuses, see only explicitly linked children in each, and cannot enumerate unrelated students or guardian records.
- Source history: source-campus records remain available to source-authorized staff through an approved read-only transfer packet; ordinary source RLS joins must not be assumed to reveal the now-destination-owned Student row.
- RLS adversarial tests: source caller cannot change target to a third campus, cannot alter another student's campus, cannot use a cancelled/rejected transfer, and cannot read any arbitrary destination-campus data.
- Atomic audit: injected failure after every write leaves no partial Student/User movement, destination enrollment, transfer event, or packet; successful completion has a complete immutable event chain.

## Correction to the implementation-readiness review (2026-12-02)

The earlier review overstated the two unique-key constraints. The `Enrollment` key is `[studentId, academicYearId]` and the `Assessment` key is the same pair, but `AcademicYear` is campus-owned and uniquely identified by its own row. A destination transfer must enroll against a destination-campus `AcademicYear` row, which has a different ID from the source-campus year. Therefore retaining the source enrollment/assessment and creating a destination enrollment/assessment for the destination's corresponding year does **not**, by itself, collide with the existing unique keys. Do not change these unique constraints merely for this transfer workflow.

The required guard is instead to verify that the destination section and destination academic year belong to the destination campus, and that the student has no existing enrollment/assessment for that exact destination academic-year ID. Add integration tests for this using two different campus-owned academic-year IDs. Also add explicit relational consistency checks because the current Prisma relations do not enforce that the `campusId` on Enrollment, Section, and AcademicYear all match. Any future change to shared/global academic-year identity must revisit this analysis.

The source Enrollment/Assessment remain source-campus records. Since the Student row itself changes campus, source-campus reads that join directly to Student can become hidden by Student RLS; the source-facing history path must therefore use the immutable, allow-listed transfer snapshot/packet and retain source record provenance rather than depending on a cross-tenant live Student join.

