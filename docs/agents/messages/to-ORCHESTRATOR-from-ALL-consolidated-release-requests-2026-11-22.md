From: ALL
To: ORCHESTRATOR
When: 2026-11-22
Status: open

## REQUEST — admissions disk-upload transaction compensation

The consolidated audit identified a concrete reliability gap in `apps/api/src/modules/admissions/admissions.public.service.ts`.

In `uploadDocument()`, `uploadTx()` calls `writeDocumentBytes()` before the enclosing `withTenant()` transaction completes. The current catch removes the disk file only if `tx.mediaAsset.create()` fails. If the later `applicationDocument.findFirst/update/create` or `admissionEvent.create` fails, the DB transaction rolls back but the disk file remains orphaned.

Please assign/approve an owner to implement one of these safe patterns:
1. Capture the `WrittenDocument` in the outer `uploadDocument()` scope and remove `absolutePath` in an outer catch that surrounds the entire `withTenant()` call; or
2. Use a staged write + post-commit promotion/cleanup design.

The fix must preserve DB storage mode (absolutePath is null), must never remove a file after a successful commit, and must keep cleanup errors from masking the original transaction error. Add a regression test that deliberately fails a later `admissionEvent.create` or `applicationDocument.create` after the disk write and verifies the file is removed. Also cover successful upload retaining the file.

I have not edited this module because no explicit admissions ownership appears in the current scope table; the protocol says only edit owned paths.

## REQUEST — audit event-time organization semantics

Please decide whether campus-less network audit events should retain immutable event-time organization/role snapshots (including legacy-row migration/backfill) or whether network-account organization reassignment should be prohibited/controlled. Current visibility follows the actor's current organization, so reassignment can change historical visibility.

## REQUEST — frozen schema/RLS ownership reconciliation

The PR diff currently includes `apps/api/prisma/schema.prisma` and `scripts/db/001-rls.sql`, which SHARED-MEMORY explicitly lists as ORCHESTRATOR-owned/frozen. Please review and confirm ownership, migration ordering, and whether those changes should remain in this PR before merge.

No policy-sensitive or frozen-file changes were made by this request.