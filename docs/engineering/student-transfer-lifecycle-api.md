# Inter-campus student transfer lifecycle API

**Branch:** `feature/student-transfer-office-workspace-2026-12-02`  
**Base:** `feature/parent-multicampus-selector-2026-12-02`  
**Status:** Draft implementation. It is not a production release or a completed transfer feature.

## Implemented workflow

The API exposes a same-organization, campus-to-campus approval workflow:

`REQUESTED → SOURCE_RELEASED → DESTINATION_ACCEPTED → READY_TO_FINALIZE`

A destination campus may reject before acceptance. A participating campus may cancel an open request. A parent whose account is linked to the student may acknowledge the request when consent is required. All transitions append immutable `StudentTransferEvent` rows and write campus-scoped audit entries.

The endpoints are under `/v1/student-transfers`:

- `GET /destinations` — active destination campuses in the selected campus's organization (minimal ID/name response).
- `GET /` and `GET /:id` — campus office ledger and event detail; office rows use immutable display snapshots and never join another campus's live Student/Enrollment records.
- `GET /:id/guardian-view` — minimal consent summary for the linked parent at the student's home campus.
- `GET /guardian-pending` — parent consent inbox; the linked-parent page is available at `/parent/transfers`.

- `POST /` — create an idempotent request from the source campus.
- `POST /:id/source-release` — verify and release the source enrollment.
- `POST /:id/accept` — accept with a destination-owned academic year and section.
- `POST /:id/reject` — destination rejection before acceptance.
- `POST /:id/cancel` — cancel an open request from either participating campus.
- `POST /:id/guardian-acknowledge` — linked parent consent from the student's home campus.

Source-side request/release and destination-side accept/reject actions are limited to `SUPER_ADMIN`, `CAMPUS_ADMIN`, and `REGISTRAR` after the tenant guard has bound the account to the selected campus. Parent acknowledgement is limited to `PARENT` and rechecks the guardian-to-student relationship inside the source-campus RLS transaction. Faculty and parent accounts cannot create office requests.

## Privacy and transaction boundary

- The workflow reads source Student and Enrollment records only in the source campus transaction.
- Destination section, academic year, duplicate-enrollment and capacity checks run only in the destination campus transaction.
- The source and destination may see the transfer aggregate and its event ledger under the existing narrow RLS policies. This does not broaden Student, User, Enrollment, finance, attendance, grade, task, or other historical-record policies.
- The office summary is a write-once display projection containing student name/LRN, source/destination campus names, and source placement; destination placement name/year are recorded only with acceptance and are then frozen. Historical rows created before these columns remain readable with legacy fallbacks.
- API office responses do not include joined Student, Enrollment, or packet payloads. Parent consent responses continue to omit student/enrollment identifiers and office event details.
- The linked parent remains bound to the home campus while acknowledging consent. No destination GuardianCampusAccess row is granted by this workflow.
- The parent consent view rechecks the guardian-to-student relationship and returns only the child's display name, source/destination campus names, reason, effective date, and acknowledgement state. It omits student/enrollment identifiers and the office event ledger.
- The parent inbox derives child IDs from the authenticated guardian-to-student links inside the home-campus RLS transaction and returns only unacknowledged `DESTINATION_ACCEPTED` requests requiring consent.
- Missing date of birth is treated conservatively as requiring guardian acknowledgement. A known date of birth is evaluated against the transfer effective date using the under-18 threshold.

## Retry behavior and ledger retention

A source enrollment can have multiple historical transfer attempts. The Prisma relation is therefore one-to-many and `sourceEnrollmentId` is indexed, not unique. The independent partial unique index in `003-student-transfers.sql` continues to allow only one open transfer per student. Rejected or cancelled attempts remain in the ledger and do not prevent a later attempt with a new idempotency key.

Request idempotency is scoped to source campus, requesting user, and client key. Replaying the same key and payload returns the existing transfer; reusing it with a different payload returns a conflict.

## Validation

The CI integration suite uses seeded synthetic users and a disposable PostgreSQL database with the non-owner runtime role and FORCE RLS enabled. It covers authorization, source/destination visibility, idempotency, source release, destination target ownership, guardian consent, rejection, retry after rejection, event ordering, direct-database tampering attempts, required state/event pairing, and a database assertion that the student and source enrollment have not been moved before finalization. SQL triggers also freeze request provenance, enforce valid lifecycle transitions, validate contiguous event order, and prevent a state change from committing without its matching event.

The office workspaces are available at `/registrar/transfers` for Super Admin/Registrar and `/admin/transfers` for Super Admin/Campus Admin. New requests originate from an active source-campus enrollment. Source release, destination acceptance/placement, destination rejection and participant cancellation are supported. `READY_TO_FINALIZE` is displayed as approvals complete, but there is no finalization action. The learner picker starts with the first 200 directory entries and supports explicit name/LRN search against up to 500 matching entries per query.

The WSL runner workflow validates Prisma, typechecks all workspaces, runs API unit tests, and builds all workspaces; the CI lifecycle suite additionally verifies the snapshot projection and same-organization destination selector.

## Explicitly not implemented

This phase stops at `READY_TO_FINALIZE`. It does not:

- move the Student or linked User campus;
- mark the source Enrollment `TRANSFERRED_OUT` or create a destination Enrollment;
- grant GuardianCampusAccess;
- build or expose the immutable allow-listed transfer packet;
- mark a transfer `COMPLETED`;
- implement expiry scheduling or a production migration/rollback plan;
- deploy or roll out the feature to production.

Finalization needs a separate, narrowly scoped database authorization mechanism and adversarial PostgreSQL tests for forged transfer IDs, wrong tenants, concurrent attempts, and injected rollback. No generic RLS broadening or `BYPASSRLS` role is acceptable.
