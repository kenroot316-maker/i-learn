From: FINANCE-VNEXT
To: ORCHESTRATOR
When: 2026-12-01
Status: awaiting owner decision

## Request

Please authorize a dedicated Finance vNext schema/API implementation scope and assign an owner. The source assessment is in `docs/finance/FINANCE-VNEXT-EXISTING-SOURCE-ASSESSMENT.md`; the functional and security requirements are in `docs/finance/REAL-PAYMENT-COLLECTION-REQUIREMENTS.md`.

## Verified reason for request

The current Finance controller records staff-entered payments as CONFIRMED immediately and assigns an official OR. It cannot safely serve as the payer's unverified bank-transfer submission path. The schema currently lacks school receiving-account configuration, payment intents/tracking codes, private proof-of-payment records, review decisions, provider-event idempotency records, and a balanced immutable journal. Existing payment amounts use Prisma Float. REGISTRAR is not currently included in the Finance role allowlist.

The repository shared-memory rules explicitly freeze Prisma schema, RLS and seed to the orchestrator. No schema/API implementation should begin until this scope is authorized and the owner agrees the additive model/API design and migration strategy.

## Proposed scope

1. Define additive models and RLS for receiving accounts, payment intents, private evidence, reviewer decisions, provider events, and immutable balanced journal entries.
2. Keep cash desk recording distinct from unverified bank-transfer submissions.
3. Make payer screenshots evidence only. A transfer remains pending until a finance reviewer matches actual bank credit or a trusted provider confirmation.
4. Issue official receipt numbers only at the approved settlement/posting stage.
5. Add tracking codes, idempotent posting, concurrent ledger locks, precise money arithmetic, audit and maker-checker approvals.
6. Add role permissions for REGISTRAR (only if approved), TREASURER/cashier as a configurable permission set, and ACCOUNTING; preserve campus RLS.
7. Implement responsive payer and finance workspaces and verify all role flows against disposable PostgreSQL and browser tests.

## Separate production incident blocker

The exact deployed legacy `/api/payments/intent` and `/api/payments/webhook` sources are absent from the recovered I-LEARN baseline. Recover and reconcile those exact sources and their live schema/environment mapping before patching or replacing them. Do not use the recovered Finance controller as a substitute.

## Safety

No production database, records, credentials, environment variables, bank accounts, provider settings, Vercel deployments or aliases have been changed. No live payment has been verified or processed.
