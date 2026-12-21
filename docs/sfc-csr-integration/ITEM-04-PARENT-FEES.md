# Item #4 — Parent fees page + parent-scoped statement path (G5/R2): implementation record

## What landed (commit ledger)

| Commit | Scope | Files |
|---|---|---|
| `648fa8d` | Web: `/parent/fees` page (NEW), `/parent/payments` re-scope, "Fees" nav entry | `apps/web/src/app/(parent)/parent/fees/page.tsx`, `apps/web/src/app/(parent)/parent/payments/page.tsx`, `apps/web/src/lib/portals.ts` |

No API commit: **the endpoint half of this item proved pre-existing** during scoping (see below). No schema changes.

## Honest scope correction

The workplan row said "Small endpoint + page" and the matrix note said "Parent-scoped statement
endpoint exists for students; add parent path". Scoping proved both halves half-true:

- The statement endpoint `GET /finance/students/:studentId/statement` **already grants
  `Role.PARENT`** (`@Roles(...FINANCE_ROLES, Role.STUDENT, Role.PARENT)`) and clamps access in
  `assertStatementAccess` (`apps/api/src/modules/finance/finance.allocations.ts`): a PARENT caller
  is pinned to `GuardianStudent`-linked children, verified explicitly inside the tenant
  transaction; a STUDENT caller is pinned to their own `Student.userId`; finance roles are
  RLS-campus-scoped. There was no parent path to add.
- What was actually missing was the **dedicated `/parent/fees` page**: the statement UI existed
  only folded into `/parent/payments` (and the per-child dashboard), while legacy split the two
  concerns (`/parent/fees` = SOA breakdown; `/parent/payments` = activity view) — and
  `parent/ChildFinance.tsx`, the component legacy built for the payments page, sat unreferenced
  in the tree.

## Design decisions (ported from legacy, not reinvented)

1. **One read model, three honest surfaces.** `/parent/fees`, `/parent/payments`, and the
   per-child dashboard all render from the same `buildStudentStatement` read model (or the same
   `/portal/children/:id` finance payload), so a balance can never disagree with itself across
   screens — the legacy invariant stated verbatim in the legacy statement controller.
2. **The legacy page split is preserved exactly.** Legacy `/parent/fees` = per-fee statement of
   account (FeeStatement: totals, per-assessment blocks with assessed/allocated-confirmed/
   outstanding, payment history with allocation breakdown, printable SOA header, demo
   settlement). Legacy `/parent/payments` = ChildFinanceSection per child (assessment breakdown
   with balances, PaymentHistoryTable, PayAssessmentModal). i-learn's payments page was
   re-scoped to the second view; the orphaned `parent/ChildFinance.tsx` was restored to its
   documented role ("renders the finance panel (parent payments page)").
3. **The server owns who may read a child.** The pages never filter by themselves: a child id is
   passed straight to `/finance/students/:id/statement`, and a tampered id gets the API's
   ForbiddenException — a parent sees an honest error, never another family's balances.
4. **No duplication.** No second statement builder, no second finance panel, no route alias:
   the new page composes the existing `FeeStatement` component, and the re-scoped payments page
   composes the existing `ChildFinanceSection` component. `portals.ts` gains one "Fees" entry
   between "My children" and "Payments" (icon `docText`, mirroring the legacy SOA-as-document
   mental model; "Payments" keeps `creditCard`).
5. **Honesty rule preserved.** Both pages carry the "Demo payment gateway" badge because both
   can settle a payment — mock money is always labeled mock, and no copy claims live processing.
6. **Consistent shells.** Both pages reuse the shared portal chrome (`PageHeader`,
   `useApi`, `RetryButton`, `Skeleton`, `EmptyState`) per `docs/agents/DESIGN-SYSTEM.md`; the
   children-loading / error / empty states match the sibling `/parent/payments` page byte
   pattern (loading skeletons, RetryButton idiom, "No children linked" empty state).
7. **Deliberately NOT ported:** nothing. This item had no superseded legacy surface — the
   legacy `/parent/fees` page maps 1:1 onto the new route.

## Verification performed

- `npm run typecheck -w apps/web` clean at the pushed tree (worktree checkout of `648fa8d`).
- `npm run typecheck -w apps/api` clean (no API changes; workspace coherence check).
- Every imported symbol proven present in the tree at HEAD: `FeeStatement` +
  `StudentStatement` (used by the live `/parent/payments` and `/parent/children/[id]` pages),
  `ChildFinanceSection` (`parent/ChildFinance.tsx`, on branch), `PaymentHistoryTable`,
  `PayAssessmentModal`/`PayTarget`, `ChildrenPayload`, `PageHeader`, `useApi`, `RetryButton`,
  icon names `docText`/`creditCard` (both already used in `portals.ts`).
- `ChildFinance.tsx` prop/type chain verified against `portal-types.ts`
  (`FinancePayload.assessments[].academicYear.code/balance/items`, `FinancePayment[]` matches
  `PaymentHistoryTable`).
- Local leftover item #3 files in the verify checkout were diffed against the branch before
  discarding: byte-IDENTICAL to commits `ebfdaf8`/`0ddff03` (nothing lost).

## Not verified here (honest limits)

- No browser pass in this step: the runtime 200s for `/parent/fees`, the guardian-clamp 403 for
  a tampered child id, and the printable SOA layout belong to the repo's verify matrices
  (`scripts/verify/browser-pass/*` route list is owed the new route, per the UI/UX plan).
- No sandbox Postgres run: statement rendering against real assessments/payments rows was not
  exercised here.

## Rollback

Revert `648fa8d` — three files, all additive-in-effect: the fees page is new (delete),
`payments/page.tsx` and `portals.ts` return to their `0ddff03` state. No schema, no API, no
feature-flag, no data migration involved; the parent portal simply loses the dedicated fees
route and reverts to the statement-folded-into-payments layout.
