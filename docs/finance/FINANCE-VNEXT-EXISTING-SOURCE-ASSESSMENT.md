# Finance implementation handoff — existing source assessment

**Related design:** `docs/finance/REAL-PAYMENT-COLLECTION-REQUIREMENTS.md`  
**Target:** `test/11-role-tenant-qa`  
**Assessment date:** 2026-12-01  
**Status:** source review completed; implementation intentionally held for orchestrator/schema approval and exact production source recovery.

## Existing I-LEARN Finance module — verified source

Reviewed on `test/11-role-tenant-qa`:

- `apps/api/src/modules/finance/finance.controller.ts`
- `apps/api/src/modules/finance/finance.allocations.ts`
- `apps/api/src/modules/finance/finance.rules.ts`
- `apps/api/src/modules/finance/finance.module.ts`
- `apps/api/prisma/schema.prisma`
- `docs/agents/SHARED-MEMORY.md`
- `docs/production-payment-incident.md`

Existing backend capabilities:

- Campus-scoped fee items and assessments.
- Finance overview, collections, payment listing, student statements and reports.
- Cash, GCash, Maya and bank-transfer method enum values.
- Finance roles currently include ACCOUNTING, SUPER_ADMIN and CAMPUS_ADMIN. REGISTRAR is not in the current `FINANCE_ROLES` list.
- Staff `POST /finance/payments` immediately creates a `CONFIRMED` payment and issues an official receipt number. This endpoint is a staff cash/settled-payment recording path; it is not suitable for an unverified payer-submitted transfer.
- `POST /finance/payments/:id/confirm` settles an existing PENDING row and allocates it.
- Existing void/refund lifecycle, student-ledger locking, OR-series locking, FIFO fee allocations, and audit entries are present.
- Payment amounts, fee item amounts, assessment totals, and allocations are currently Prisma `Float`, not integer minor units or a precise decimal type. The current rules round to two decimals and use an epsilon; this is a migration/accounting review item, not something to silently change in a feature patch.
- The current `Payment` model requires a unique non-null `orNumber`; its status enum is `PENDING`, `CONFIRMED`, `REFUNDED`, `VOIDED`. There is no payment-intent/tracking-code entity, bank-account configuration entity, proof-of-payment entity, provider-event/inbox entity, or immutable general-ledger journal model in the inspected schema.
- Existing receipt/reference text fields are not a secure bank-account settings system and do not provide private receipt-image storage.

## Critical source mismatch

The production incident report records errors in legacy Next.js routes:

- `POST /api/payments/intent`: missing OR number on insert.
- `POST /api/payments/webhook`: duplicate provider gateway reference.

The report explicitly states these handlers are not present in the recovered I-LEARN source baseline and that the deployed API differs from the recovered Finance module. Do not replace or deploy this module as a substitute for the missing production handlers. Exact deployed source and its schema/environment mapping must be recovered before repairing the incident.

## Repository ownership / change-control constraint

`docs/agents/SHARED-MEMORY.md` marks `apps/api/prisma/schema.prisma`, RLS policies and seed as orchestrator-frozen. It instructs contributors not to edit schema, RLS, seed, run Prisma CLI, or run DB push/seed. Schema and cross-module API changes must be requested through the orchestrator/shared-memory process.

Therefore this pass intentionally makes no API, UI, Prisma, RLS, seed, migration, provider, credential, or production changes. This is not a technical inability to design the implementation; it is an explicit repository ownership and production safety boundary.

## Orchestrator decision requested

Please authorize a dedicated Finance vNext schema/API scope and name its owner before implementation. Proposed additive domain objects (final names and shape subject to schema owner review):

1. `SchoolReceivingAccount`: campus, provider/bank, account holder, encrypted account-number payload/key version, payer display policy, effective dates, status and maker-checker approval metadata.
2. `PaymentIntent`: immutable tracking code, student/campus/assessment, amount/currency, channel, expiry, state and idempotency key; no official OR number until settlement/posting.
3. `PaymentEvidence`: private media/storage reference, checksum, upload actor/time, submitted reference/date/amount, review/access history.
4. `PaymentReview`: reviewer, decision, reason, verified bank-credit reference, timestamps and separation-of-duties constraints.
5. `ProviderEvent`: provider-scoped unique event identity, signature-verification result, replay/idempotency state and processing outcome.
6. `LedgerEntry` / `LedgerLine`: append-only balanced journal entries for receipts, allocations, reversals, refunds and adjustments, with exact decimal/minor-unit amounts.
7. Audit extensions for account reveal/configuration, evidence access, review, posting, reconciliation, exports and permission changes.

RLS must cover every tenant-owned object. Receiving-account ciphertext/key version must never be returned by ordinary list APIs. Payer-facing APIs return only intentionally publishable bank instruction fields. Evidence bytes must be private and served through short-lived authorized access, never a public static URL.

## Required API lifecycle after authorization

- Payer: create intent, get own intent/status, upload evidence, view own official receipt after posting.
- Finance reviewers: list assigned review queue, open authorized evidence, request more info, reject with reason, verify bank credit and approve.
- Posting service: one atomic/idempotent transaction that locks the student ledger, verifies intent/review state, validates amount and allocation, creates official OR only at the approved receipt stage, posts balanced ledger lines, updates intent/payment state, and writes audit.
- Provider adapter: verify signed events and replay window, store event identity under a unique provider scope, match exact intent/account/amount/currency, and call the same posting service. A client redirect or screenshot never calls this path.
- Cash desk: retain the existing staff recording workflow only as an explicitly authorized cash/settled-money operation, with cashier session controls and OR audit. Separate cash from unverified bank transfers.

## Acceptance gates

1. Orchestrator confirms schema owner, migration strategy and shared API contracts.
2. Exact production intent/webhook source and live schema/environment dependencies recovered and reconciled.
3. Financial policy approved: partial payments, excess/advance, fee allocations, receipt issuance timing, refunds/reversals, approval thresholds, and official receipt rules.
4. Threat model approved for bank account encryption/key management, private evidence storage, audit immutability, and role separation.
5. Disposable-PostgreSQL tests for tenant isolation, upload privacy, state transitions, duplicate evidence/reference, concurrent reviewers, concurrent posting, idempotency/replay, allocation precision, OR numbering, refund/reversal and balanced journal.
6. Seeded end-to-end role matrix and phone/tablet/desktop QA pass.
7. Only after independent QA: owner-approved production migration, credential mapping/rotation plan, opening-balance reconciliation, backup/restore rehearsal, staged release and rollback.

## Explicit non-actions

No production DB, data, payment row, bank account, credential, environment variable, Vercel project, deployment, alias or payment provider was changed. No actual payment has been verified or processed by this work.
