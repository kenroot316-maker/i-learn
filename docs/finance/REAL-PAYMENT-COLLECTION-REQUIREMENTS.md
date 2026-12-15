# Real Payment Collection and Finance Operations — Requirements

**Status:** design baseline only; not an implementation or production authorization  
**Target branch:** `test/11-role-tenant-qa`  
**Scope:** cash collection, school bank-transfer instructions, proof-of-payment review, finance ledger, reconciliation, and audit

## 1. Product requirement

Replace the training-only simulated payment experience with a real, auditable school collection workflow. Support:

- **Cash at school:** a cashier/authorized finance user records the tender, issues a school receipt, and posts the payment through the same ledger.
- **Bank transfer / over-the-counter deposit:** the school configures receiving-account instructions; the payer submits a payment reference and receipt image; authorized staff verify the credit before the system treats it as money received.
- **Provider-backed online payment (future adapter):** a payment service provider or bank API may confirm a payment using a signed server-to-server event or authenticated status lookup. A browser redirect or uploaded screenshot is never sufficient provider confirmation.

A receipt image is evidence submitted by the payer, not proof that the school's bank account was credited. The application must never auto-post a bank transfer solely because a screenshot was uploaded.

## 2. Roles, permissions, and separation of duties

Use server-side permissions, not hidden buttons alone.

- **Student / parent / payer:** see only their own assessments, payment instructions, submissions, statuses, and issued receipts.
- **Registrar:** may review proof and match a payment to a learner/assessment when explicitly granted the finance-review permission. Registrar access must not imply unrestricted accounting configuration or refunds.
- **Treasurer / cashier:** records cash received, reviews bank credits, performs reconciliation, and posts or requests posting according to assigned permissions.
- **Accounting:** views the finance ledger and reports, performs reconciliation and adjustment workflows, and approves refunds/voids according to policy.
- **Campus admin / SuperAdmin:** configures access and oversight; high-privilege access must be audited. Administrative status alone must not silently bypass financial controls.

Enforce maker-checker separation for sensitive actions: the person who submitted or prepared a transaction cannot approve their own high-risk adjustment/refund. Support configurable dual approval thresholds. Denials, reassignment, and overrides require reason codes.

## 3. School receiving-account management

Provide an authenticated finance settings screen to add, edit, enable, disable, and schedule receiving accounts. Fields include:

- campus, bank/provider name, account holder name, account number, account type, payment instructions, supported fee categories, effective dates, and active status;
- optional QR/payment reference instructions where officially supplied by the school;
- display priority and whether the account is visible to each payer audience.

Security requirements:

- Encrypt the full account number at rest using managed keys; never place it in source code, client bundles, analytics, logs, error messages, or URLs.
- Mask by default in staff lists (for example, show only the last four digits); reveal full details only to specifically authorized finance users, with re-authentication/MFA and an audit event.
- Payers see only the active school receiving instructions relevant to their campus and permitted payment type. This is intentionally visible payment information, not a secret; never expose internal bank credentials, staff personal accounts, or unrelated campus accounts.
- Record who changed the account details, before/after masked values, approval, timestamp, and effective dates. Require a second approver for changing an active receiving account.
- Do not accept or store payer card PINs, CVVs, online-banking passwords, OTPs, or login credentials.

## 4. Payer flow

1. The payer opens an outstanding assessment and selects cash or bank transfer.
2. The server calculates the amount due from the authoritative student ledger and returns a time-bound payment intent with a unique, non-guessable tracking code.
3. For bank transfer, display the active school account name, bank, masked/full account number as approved for payer display, amount, reference instructions, and expiry.
4. The payer submits the bank transaction reference, amount/date, optional note, and a receipt screenshot/photo.
5. The system stores the image in private object storage, checks file type/size, scans where supported, and serves it only through short-lived authenticated URLs to the payer and assigned reviewers.
6. The payer sees `SUBMITTED — AWAITING FINANCE VERIFICATION`, not `PAID`.
7. A registrar/treasurer reviewer checks the proof against the bank's actual credit/statement or the bank/provider's trusted confirmation channel, matches payer, amount, date, reference, and receiving account, then approves or rejects with a reason.
8. On approval, the server atomically posts the payment to the ledger, allocates it to the assessment(s), generates an official receipt number, and records the reviewer and evidence. If evidence is insufficient, reviewer requests more information; the transaction remains unsettled.
9. Payer can track the transaction code and download the official receipt only after posting.

## 5. Transaction lifecycle and controls

Use explicit states, with transitions enforced in the API/database:

- `DRAFT` → `AWAITING_SUBMISSION` → `SUBMITTED` → `UNDER_REVIEW`
- `UNDER_REVIEW` → `NEEDS_INFORMATION` → `SUBMITTED`
- `UNDER_REVIEW` → `REJECTED` (reason required)
- `UNDER_REVIEW` → `VERIFIED` → `POSTED` (single database transaction)
- Provider-backed transactions may enter `PROVIDER_CONFIRMED` only after a verified signed webhook or trusted provider lookup; then reconcile and post idempotently.
- Posted payments may later be `REFUNDED`, `REVERSED`, or `VOIDED` only through separately authorized, audited workflows. Never delete a posted payment or silently edit its amount.

Every intent and payment gets immutable identifiers: human-readable tracking code, internal UUID, idempotency key, and (after posting) official receipt number. Enforce uniqueness for provider references in the appropriate provider/account scope. Duplicate submissions must be detected and routed to manual review, not double-credited.

## 6. Finance operations workspace

Build a responsive registrar/treasurer/accounting workspace for desktop, tablet, and mobile, with:

- work queues for new submissions, aging, needs-information, matched/unmatched bank credits, duplicate flags, exceptions, and pending approvals;
- transaction detail with student, campus, academic year/term, assessment, amount, allocation, payer details, proof viewer, bank reference, full state history, and audit timeline;
- filters/search by tracking code, receipt number, student ID/name, campus, date range, payment channel, amount range, status, reviewer, and bank reference;
- batch reconciliation/import workflow for bank statements, with preview, validation, duplicate detection, and a confirm step;
- cash drawer/session opening and closing, cashier totals, denomination breakdown, over/short variance, and supervisor sign-off;
- daily collection, outstanding balance, aging, campus, fee-category, cashier, payment-channel, refund, and reconciliation reports;
- export permissions, report generation timestamps, and immutable export audit.

The interface must clearly separate pending/unverified amounts from verified posted collections. Dashboard totals must be derived from posted ledger entries, not submitted screenshots or client-side form values.

## 7. Calculations and accounting model

- Use integer minor units (centavos) or a precise decimal database type; never use JavaScript floating-point arithmetic for money.
- Server-side calculate assessment totals, discounts, penalties, installment schedules, amount paid, outstanding balance, overpayment, allocation, refunds, and daily summaries.
- Recompute and validate all totals inside the same database transaction that posts a payment. The client may preview calculations but is never authoritative.
- Support partial payments and multiple allocations only according to school policy. Prevent allocation beyond the verified payment amount or outstanding amount unless an explicit credit/overpayment policy exists.
- Use a double-entry or otherwise formally reconciled immutable journal design. Every posted payment, refund, reversal, and adjustment must balance; corrections use compensating entries rather than destructive edits.
- Define rounding, fee, discount, penalty, and refund policies before implementation; do not invent financial rules in code.

## 8. Audit, privacy, and anti-fraud requirements

- Append-only audit events for account configuration, submission, evidence access, review decisions, posting, receipt issuance, allocation, refund, reversal, exports, permission changes, and overrides.
- Include actor, role, campus, timestamp, source, correlation ID, target transaction, action, reason, and before/after financial values. Protect audit records from ordinary finance-user edits/deletes.
- Log evidence access without logging image contents, account numbers, secrets, or unnecessary personal data.
- Apply tenant/campus and object-level authorization on every API request. A tracking code is not an authorization token.
- Rate-limit submission and lookup endpoints; use CSRF protection where applicable, malware-safe private file handling, strict upload validation, and retention/deletion policies.
- Alert on repeated references, same receipt image reused, amount mismatch, suspicious timing, duplicate provider events, excessive reviewer overrides, and unusual refunds. Treat automated flags as review signals, not automatic fraud findings.

## 9. Real payment engine / bank integration

The first release can safely support manual bank-credit verification and cash posting. To automate confirmation, integrate an actual bank or licensed payment service provider using its official API:

- verify webhook signatures and timestamp/replay protections;
- persist raw event identifiers safely and process events idempotently;
- verify merchant/account identity, amount, currency, transaction status, and reference server-side;
- reconcile provider settlements and fees against the school ledger;
- handle delayed, duplicated, reversed, and out-of-order events;
- never trust client redirects, screenshots, or client-supplied `success` flags.

Do not claim that a transfer is automatically verified unless the bank/provider integration confirms it. Selecting a provider requires the school's actual merchant/account eligibility and commercial/legal approval.

## 10. Required test matrix before release

- role/campus isolation for payer, registrar, treasurer, accounting, campus admin, and SuperAdmin;
- hidden/masked/revealed bank details and audit/MFA behavior;
- invalid, oversized, mismatched, malicious, and unauthorized receipt uploads;
- pending submission never changes paid/outstanding totals;
- exact amount, partial amount, overpayment, wrong account, wrong student, reused reference/image, duplicate upload;
- two reviewers acting concurrently; same reviewer cannot self-approve where maker-checker applies;
- duplicate confirmation/webhook, replay, out-of-order event, provider timeout, and bank reversal;
- concurrent posting against one assessment never over-allocates or double-credits;
- cash drawer opening/closing, variance, receipt numbering, refund/void/reversal, and balanced journal;
- calculation precision, date/time boundaries, timezone, report totals, export authorization;
- responsive end-to-end testing at phone, tablet, and desktop sizes.

## 11. Delivery sequence and release gates

1. **Source and incident recovery:** recover the exact deployed payment-intent/webhook handlers and map their database/environment dependencies. Do not patch substitute handlers or change production secrets until the full credential dependency map and rollback plan are reviewed.
2. **Domain and schema review:** inspect current Finance, Payment, Assessment, Receipt, audit, and storage models; agree on school accounting policy and chart/journal approach.
3. **QA implementation:** build account settings, payment intents, private evidence uploads, reviewer queue, state machine, immutable ledger posting, receipt numbering, and audit on an isolated QA branch/database.
4. **Verification:** run disposable-PostgreSQL integration tests, concurrency/idempotency tests, seeded role/tenant matrix, and responsive browser tests.
5. **Provider adapter:** add only after a real bank/PSP is selected and credentials, webhook verification, settlement behavior, and sandbox access are available.
6. **Controlled release:** owner-approved migration, backup/restore rehearsal, least-privilege credentials, reconciliation of opening balances, staged deployment, and monitored rollback plan.

## 12. Current limitations and explicit non-goals

- This document does not implement the workflow, alter the database, configure a bank account, connect a provider, or verify any real money movement.
- The existing simulated GCash/Maya experience must remain clearly labeled as simulation until replaced and independently verified.
- No real bank account number, merchant secret, production credential, or payment screenshot should be committed to GitHub.
- No production database, data, environment variable, secret, alias, or deployment may be changed as part of the design-only stage.
