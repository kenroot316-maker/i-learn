# Item #6 — Discounts / scholarships (G3): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/api/src/modules/finance/finance.{controller,rules,installments}.ts` (Track B §3, task 9-b), `apps/api/prisma/schema.prisma` (`Discount`, `AssessmentDiscount`), `apps/web/src/components/finance/{DiscountModal,AssessmentModal,status,types}.*`, `apps/web/src/app/(finance)/finance/discounts/page.tsx`, `apps/web/src/lib/portals.ts`.
**Tracked by:** parent issue #71 (workplan item #6, matrix row G3).

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `d15cd4ef` | **Branch repair + engine restore**: `finance.installments.ts` — the pure engine file the branch tip had lost (the `f020a67` push dropped it while `finance.controller.ts` and `finance.allocations.ts` kept importing from it, so the tree could not typecheck). Restored from legacy VERBATIM including the schedule generation, the derived waterfall, AND the discount applier (`applyDiscounts` — percent-first, tuition-first, no negative lines, snapshot rows). |
| `6e72f121` | `finance.rules.ts`: `assertDiscountValue` — the pure guard so the PATCH path (kind comes from the EXISTING row, not the payload) cannot smuggle a 150% value onto a PERCENT row. |
| `8cb47930` | `finance.installments.spec.ts` restored — the 38 pure spec pins lost with the engine, INCLUDING the discount sections the G2 port deliberately omitted (owed by this slice). |
| `4eb3b5dc` | `scripts/db/001-rls.sql`: `Discount` + `AssessmentDiscount` on the standard campusId pattern. |
| `20265889` | `schema.prisma`: `DiscountKind`/`DiscountAppliesTo` enums, `Discount` (menu; name unique per campus), `AssessmentDiscount` (frozen snapshot; `discountId?` for ad-hoc, amount ≥ 0 where 0 means considered-but-nothing-left). Additive back-relations on Campus + Assessment. |
| `19f68eb7` | `finance.controller.ts`: GET/POST/PATCH `/finance/discounts` (P2002 → 409 human message; PATCH validates value against the existing kind); `CreateAssessmentDto`/`BulkAssessmentDto` gain optional `discountIds`; `createAssessmentWithItems` applies discounts FIRST (engine), snapshots rows, generates the schedule from the POST-DISCOUNT total; `requireDiscounts` (404 unknown, 400 inactive, duplicates collapse, caller order preserved within a kind); assessment detail includes snapshots. |
| `7ac3f29d` | `finance.allocations.ts`: statement blocks carry `discounts[]` + `totals.discounts` — INFORMATIONAL by contract (charges are already NET; the sum explains the list-price-to-owed difference without ever re-inflating it). |
| `6df75a51` | Web shared layer: `types.ts` (Discount vocabulary + optional snapshot fields), `status.ts` (value/kind/appliesTo labels verbatim), `DiscountModal.tsx` (create/edit; `kind` create-only in the PATCH payload), `/finance/discounts` page (filter, row actions, honest-error idiom). |
| `e2a78ea8` | `AssessmentModal.tsx`: the composer discount picker — best-effort load, active-only client cut, multi-select checkboxes, `discountIds` on BOTH single and bulk bodies (the G2 bulk-plan lesson applied up front). |
| `d506c1fc` | assessments page detail ("Discounts: Sibling Discount ₱2,500, …" with the legacy amount-or-unit-label dual render) + the "Discounts" nav entry under Finance. |

## Design decisions (ported from legacy, not reinvented)

1. **Definitions vs snapshots, same split as plans.** A discount is a menu definition; the money record is frozen onto the assessment at issue time (`AssessmentDiscount` rows with name + pesos-actually-taken). Editing or deactivating a definition never rewrites issued charges — the rule is stated on the page, under the Active toggle, in the editor, and enforced by the data shape.
2. **Percent-first, fixed-second; tuition-first, overflow-across-lines, never negative.** The applier runs PERCENT discounts in payload order, then FIXED (a peso grant consumes what the percentage left); every discount targets TUITION-category lines first and only touches others when `appliesTo = ALL`; PERCENT caps at each line's remaining amount; FIXED overflows across lines and stops at zero. No item ever goes negative, and a discount that finds nothing left still snapshots a 0-amount row — considered, not vanished.
3. **PERCENT computes on the ORIGINAL line amount, not what a prior percent left… within a kind.** Two PERCENT discounts compound on remaining amounts (25,000 → 22,500 → 21,375 for 10% then 5%); a FIXED voucher landing after percents caps at the remainder. The spec pins pin each of these orderings so the composer's preview and the desk's statement can never disagree with the ledger.
4. **The schedule is generated from the POST-DISCOUNT total.** `createAssessmentWithItems` applies discounts first, then freezes the plan schedule (or the trivial full-payment row) from `applied.total` — installment amounts always sum exactly to what the family actually owes, with the centavo remainder on the LAST row (the money contract, unchanged).
5. **Charges are NET; discount sums are informational.** The statement block's `totals.charges` is the sum of the frozen (post-discount) lines; `totals.discounts` exists to explain the gap between the fee-structure list price and the owed total. No reader may add the sum back — the interface comment states the rule, and `FeeStatement` deliberately stays unchanged (legacy parity: the family view shows net lines only).
6. **PATCH validates against the existing kind.** `UpdateDiscountDto` omits `kind` (create-only, the plan-code whitelist lesson); the handler runs `assertDiscountValue(existing.kind, dto.value)` so a PATCH cannot smuggle a value that only a different kind could carry.
7. **One guard for both surfaces.** The client modal mirrors the numeric bounds in plain words (percent ≤ 100, peso > 0) so a 400 with Nest's validation prose is never the first feedback a clerk sees; the server guard is the boundary that actually holds.
8. **Bulk carries the picker from day one.** `discountIds` is on BOTH DTOs and both create bodies from this commit forward — the e3d8b8b correction class (a field silently stripped by the validation whitelist) is designed out, not patched after.
9. **Deliberately NOT ported:** nothing. The legacy discount surface maps 1:1 onto the new slices; no superseded generation exists to refuse.

## Branch-tip repair disclosure

`d15cd4ef` and `8cb47930` are RESTORATIONS, not new work: the branch tip had been uncompilable since the item-#5 pushes — `finance.controller.ts` and `finance.allocations.ts` imported from `./finance.installments`, but the engine file (and its spec) never persisted to the branch. The G2 ledger (ITEM-05) recorded those files as landed; the tree disagreed. This item restores them from legacy verbatim (engine + specs, now including the discount applier that was always destined for this file) and the repair is named here rather than hidden in a fixup. Any consumer of the branch between `94e69be3` and `d15cd4ef` saw a broken `apps/api` typecheck; CI/deploy pipelines are the next gate to prove the repaired tree.

## Verification performed

- Composition against fetched branch contracts: every imported symbol proven present at HEAD — `PrismaService`/`withTenant`/`requireTenantCampusId`/`audit`/`lockStudentLedger`/`lockOrSeries`/`nextOrNumber`/`outstandingBalance`/`parseDay` (controller), `computeInstallmentStatuses`/`confirmedPaidTotal`/`generatePlanInstallments`/`fullPaymentInstallment`/`applyDiscounts` (engine), `Menu`/`Toggle`/`IconButton`/`ellipsis`/`pencil`/`x`/`check`/`banknote` primitives and icons (plans page usage), `formatPeso`/`formatDate` (lib/format).
- The pushed engine + specs are byte-faithful ports of the legacy files the legacy repo's own 38+ spec suite pinned (restored verbatim, discount sections included).
- The schema push is additive-only: two enums, two models, two named back-relations; no existing column, unique, or policy changed.

## Not verified here (honest limits)

- **No compiler run against the pushed tree** (no local clone of the branch in this environment): `apps/api` typecheck + `prisma validate` + the restored spec suite must run in the repo's CI pipeline — the same gate ITEM-05's web half owed. Every file is composed from verified contracts, but that is a composition check, not a compile.
- No browser pass: `/finance/discounts` and the composer picker belong to the repo's verify matrices (`scripts/verify/browser-pass/*` route list owed the new route, per §4).
- No sandbox Postgres run: the live percent-then-fixed application, the P2002 → 409 message, and the post-discount schedule freeze belong to the verify matrices against a non-production database.

## Rollback

Ten commits, all additive in behavior (two RLS rows, two schema models, three endpoints, two DTO fields, one helper, statement block fields, two web pages, one picker, one detail paragraph, one nav line). Reverting `d506c1fc` → `e2a78ea8` → `6df75a51` → `7ac3f29d` → `19f68eb7` → `20265889` → `4eb3b5dc` restores the pre-G3 tree EXCEPT the engine restoration: `d15cd4ef` + `8cb47930` + `6e72f121` must STAY (the branch tip needs the engine file to typecheck at all — reverting those three re-breaks the tree). Nothing touched production or any migration; schema rollback is additive-safe (drop `AssessmentDiscount`, `Discount`, the enums, and the two back-relations).
