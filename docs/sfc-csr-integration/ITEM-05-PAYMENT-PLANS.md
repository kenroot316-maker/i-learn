# Item #5 — Payment plans + installments (G2): implementation record

## What landed (commit ledger)

| Commit | Scope | Files |
|---|---|---|
| `f020a67` | API: the PURE installment engine (schedule generation + derived waterfall status) + 38 spec pins + `PaymentPlan`/`AssessmentInstallment` added to the RLS list | `apps/api/src/modules/finance/finance.installments.ts`, `.spec.ts`, `scripts/db/001-rls.sql` |
| `98609b3` | Schema: `PaymentPlan` + `AssessmentInstallment` models; `Assessment.paymentPlanId?` + `installments[]`; `Campus.paymentPlans[]` | `apps/api/prisma/schema.prisma` |
| `d7016fd` | Read model: the statement ships one schedule block per assessment (plan, charges, installments with waterfall status, assessment-scoped totals) | `apps/api/src/modules/finance/finance.allocations.ts` |
| `b1b91852` | Endpoints: payment-plans CRUD, `GET /finance/assessments/:id` detail, `POST .../regenerate-plan`, create-with-plan wiring | `apps/api/src/modules/finance/finance.controller.ts` |
| `e3d8b8b` | Correction: the bulk sweep carries the optional plan (legacy parity — see below) | same controller |
| `2f718424` | Web shared layer: plan/installment/statement-block types, `planCodeLabel` + `installmentLabel/Tone`, FeeStatement renders the family schedule | `types.ts`, `status.ts`, `FeeStatement.tsx` |
| `3ffde65b` | Web composer: the plan picker on BOTH single and bulk fee charges | `AssessmentModal.tsx` |
| `376b0b9e` | Web desk: `/finance/plans` page + `PaymentPlanModal`, fee-charge detail upgrade (plan line + schedule + regenerate dialog), "Payment plans" nav | `plans/page.tsx`, `PaymentPlanModal.tsx`, `assessments/page.tsx`, `portals.ts` |

No destructive SQL; no migration file (repo applies schema via `prisma db push` + `scripts/db/*.sql`); nothing ran against production.

## Design decisions (ported from legacy, not reinvented)

1. **Definitions vs snapshots.** A plan is a menu definition (code unique per campus, installmentCount ≥1, gapMonths ≥0, dueDay 1–28); the schedule is GENERATED once per assessment and frozen on it. Editing or deactivating a plan never rewrites issued schedules — only regenerate-plan does, explicitly. The rule is stated on the page, in the editor, and enforced by the data shape.
2. **Status is derived, never stored.** `computeInstallmentStatuses` fills the schedule in seq order from the assessment's CONFIRMED money: PAID / PARTIAL / DUE / OVERDUE, overdue compared on the Manila calendar day (`dueDate < today`, strict). One number — the settled total — drives every status on every screen, so desk and family can never disagree.
3. **Money contract.** Every amount rounds to centavos at each step; a schedule sums EXACTLY to the assessment total with the remainder on the LAST installment (₱10,000 ÷ 3 → 3,333.33 + 3,333.33 + 3,333.34); month-end clamping makes Jan 31 + 1 month → Feb 28, and dueDay is capped at 28 with a defensive clamp.
4. **Regenerate safety contract.** The PAID history is never touched — the new schedule recomputes against the same money; installment 1 keeps the ORIGINAL assessment date as its anchor; audit `finance.assessment_plan_regenerated` records `paidUnchanged`.
5. **The plan menu mirrors fee-items.** Any finance role reads/writes, RLS scopes the campus, P2002 → 409 with a human message (`mapUniqueViolation`), and `requirePlan` rejects unknown (404) and inactive (400) plans at generation time.
6. **Legacy UI honesty rules.** The composer's plan picker loads best-effort (a pre-plan backend keeps the dialog usable, picker hidden); active-only cuts happen server-side (`?active=true`) AND client-side so a non-filtering backend can never resurrect a dead option; the composer sends `paymentPlanId` on both single and bulk bodies; `code` is create-only and absent from the PATCH payload; the regenerate dropdown's empty state points at `/finance/plans` instead of failing silently.
7. **One read model, every surface.** Statement blocks carry the schedule to the desk, the student fees page, and the parent fees/payments pages — installments render from `blockFor(statement.assessments, …)` and are hidden entirely when the assessment has no generated schedule (pre-wave rows keep working).
8. **Deliberate splits recorded in-code.** Discounts (G3) join the same engine file and statement blocks as workplan item #6; the overdue list + SMS reminders (G4) wait for the provider decision (workplan #11). The legacy statement's per-payment `runningBalance` column is deliberately not ported — legacy never rendered it either.

## Honest scope correction (in-flight, not hidden)

`b1b91852`'s commit message wrongly claimed "bulk sweeps keep the full-payment schedule (legacy parity — a sweep picks no plan)". Re-reading the legacy source showed the opposite: `BulkAssessmentDto` carries an optional `paymentPlanId` ("one plan applied to every assessment the sweep creates") and the legacy composer's bulk mode sends it. `e3d8b8b` adds the same and names the error in its message. Without it the field is silently stripped by the validation whitelist and every bulk-created assessment would freeze a full-payment schedule even when the desk picked one.

## Verification performed

- **API half (`f020a67`…`e3d8b8b`) — verified locally in a branch worktree before push:** `npm run typecheck -w apps/api` clean; `prisma validate` clean (synthetic DATABASE_URL); full suite **31 suites / 488 tests pass**, including the 38 new pure-engine specs (waterfall, overdue row, month-end clamp, gap math, exact sum, confirmed-only totals).
- **Web half (`2f718424`…`376b0b9e`) — composed against fetched branch contracts:** `ui.tsx` primitives (Menu/Toggle/Select/Field/Modal/TableWrap signatures), `icons.tsx` names (`calendar`, `ellipsis`, `pencil`, `x`, `check`), `titleFrom` export, `useApi` null-URL + `reload`/`loading` shapes, `RetryButton` props — each proven by fetch before use.
- Parent/child surfaces reuse the existing `FeeStatement` — no second statement builder shipped.

## Not verified here (honest limits)

- **The web commits have no local typecheck**: the sandbox verification checkout was lost mid-task and this environment has no git credentials to re-clone. The repo's CI/deploy pipeline is the next gate for `apps/web`. Every pushed web file is composed from verified branch files plus legacy-ported additions, but that is a contract check, not a compiler run.
- No browser pass: `/finance/plans`, the regenerate dialog and the statement schedule rendering belong to the repo's verify matrices (`scripts/verify/browser-pass/*` route list owed the new route).
- No sandbox Postgres run: no live plan → assessment → payment → waterfall sequence was exercised.

## Rollback

Revert the eight commits in reverse order. Schema rollback is additive-safe: drop `AssessmentInstallment`, `PaymentPlan`, and the nullable `Assessment."paymentPlanId"` column (no existing flow depends on them; `Assessment`/`Payment`/`PaymentAllocation` rows are untouched). UI rollback removes `/finance/plans`, the composer picker, the detail schedule, and the statement schedule sections — the portals degrade to the pre-plan rendering by the same optional-field tolerance the port ships with.
