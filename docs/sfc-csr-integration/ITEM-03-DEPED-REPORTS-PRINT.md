# Item #3 — DepEd reports print UI (whole-section SF batch print): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/web/src/app/(registrar)/registrar/reports/{print,sf9-sf10}/page.tsx`, `apps/web/src/components/registrar/sf-print/*`.
**Tracked by:** parent issue #71 (no dedicated issue was pre-created for C5 — it was workplan "pages only").
**Workplan ref:** item #3, matrix row C5.

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `ebfdaf8` | Web, five files: `sf-print/batch.ts` (form metadata for SF9/SF10/SF5/SF6 with `@page` orientation + `needsTerm`, the 60-learner batch cap, the SF10 cohort size, `sfPrintHref` query-param helper); `sf-print/SfPrintBatchCard.tsx` (the "Print batch (PDF)" entry card — shared section + grading-period pickers, per-form rows, roster-sourced learner count with an over-cap warning); `sf-print/SfPrintBatchView.tsx` (the whole-section batch view: reuses the panel's print sheets verbatim, SF10 per-learner cohort streaming, honest `BatchStatus` with cap overflow + per-learner failure list, per-form `@page` presets); `(registrar)/registrar/reports/print/page.tsx` (Suspense-wrapped query-param route); `reports/page.tsx` (entry-card mount between ReportsPanel and HonorsCard) |

## The coverage verdict (the "verify /registrar/reports coverage" half of the item)

`/registrar/reports` on this branch was inspected against legacy before any port. It already renders **all six DepEd forms** — SF1, SF2, SF9 (single + class set), SF10, SF5, SF6 — through the shared sheets (`components/registrar/reports/sheets`), with print CSS (`#sf-print` root re-anchored, per-form `@page` orientation), the SF10 campus-directory search, the remarks-suggestion preview, MAPEH grouping, and CSV downloads from the **API-rendered** endpoints (`/academic/reports/*.csv`, so the file can never disagree with the sheet).

The one capability the panel does not carry is the **whole-section batch print workflow**: a per-form print URL, the 60-learner render cap with honest overflow reporting, SF10 per-learner streaming (the API has no batch endpoint for SF10), and a batch status line. That is what the new `/registrar/reports/print` route adds — on the existing endpoints only.

## Design decisions (ported, adapted, or refused — with reasons)

1. **Ported verbatim where the ground allows**: `batch.ts` mechanics (cap 60, SF10 cohort 8), the entry card, the batch view and the print route transfer cleanly because every import they name already exists on this branch — `Sf9Card`/`Sf10Sheet`/`Sf5Sheet`/`Sf6Sheet` (with `batch` + `subjectGroups` props), the payload types in `reports/types`, `SectionRow.enrolled`/`academicYear`, `OverviewPayload.terms`/`activeTerm`, `TERM_TYPE_LABELS`, `useSubjectGroups(boolean)`, `PageHeader`, `RetryButton`, and all icon names (`printer`, `alertCircle`, `arrowLeft`, `docText`, `mapPin`, `users`).
2. **Deliberately NOT ported: the legacy dedicated `/registrar/reports/sf9-sf10` page.** Evidence it is a superseded generation, not a missing feature: it calls **pre-rename endpoints** (`/reports/sf9/:id`, `/reports/sf10/:id` — this branch's canonical paths are `/academic/reports/*`), it carries its **own inline `Sf9Sheet`/`Sf10Sheet` renderers** duplicating the shared sheets, and it builds CSVs **client-side** (`downloadText(... sf10Csv(sf10))`) where the panel downloads the API-rendered CSV. Porting it would have reintroduced a divergent duplicate renderer and a second source of truth; the capability it delivers (print-ready SF9/SF10 per learner) is fully covered by the panel today and by the batch route for whole sections.
3. **Reuse over re-render**: the batch view renders the exact same sheet components the panel uses (`Sf9Card` batch mode, `Sf10Sheet`, `Sf5Sheet`, `Sf6Sheet`) — one renderer per form across screen and print, so screen and print cannot drift.
4. **The PDF is Chrome's print dialog** (Save as PDF) — zero new dependencies; `@page` size preset per form (portrait SF9/SF10, landscape SF5/SF6, 12 mm margins), page-break per learner.
5. **Honest batch mechanics** (ported design, kept verbatim): the 60-learner cap is stated in the toolbar and enforced at render; SF10 streams records in 8-record cohorts so a section batch does not open 60 sockets; per-learner failures are listed by name and never render as data; an empty roster gets the empty state while a roster whose records failed keeps its failure list instead of pretending nobody is enrolled.
6. **Query-param route by design** (`print?form=sf9&sectionId=…&termId=…`): `output:export` cannot prerender unenumerable dynamic segments; params are read inside a Suspense boundary, same pattern as the apply wizard.
7. **Entry card placement**: mounted on `/registrar/reports` between the panel and the honors card — it prints the same sheets from the same data, so it belongs beside them rather than in the nav.

## Verification performed

- `npm run typecheck -w apps/web` clean with all five files in the tree (local clone at the item-#1 tip; none of item #2's files overlap these targets).
- All five pushed files byte-diffed against `raw.githubusercontent.com/kenroot316-maker/i-learn/feat/sfc-csr-parity-integration/` — **5/5 IDENTICAL**.
- Every endpoint the batch view reads is one ReportsPanel already reads on this branch (`/academic/reports/sf9-batch/:sectionId`, `/academic/reports/sf10/:studentId`, `/academic/reports/sf5`, `/academic/reports/sf6`, `/enrollment?sectionId=&status=ENROLLED`, `/academic/sections`, `/academic/overview`) — **no new API surface, no schema change, no RLS change**.
- Icon-name and type-surface checks done against the branch's own typed icon set and `registrar/types.ts` before writing, so the typecheck result reflects real symbol availability, not `any` fallbacks.

## Not verified here (honest limits)

- No runtime render in this sandbox (the local clone has no running stack or database): the browser pass (`scripts/verify/browser-pass/shots.mjs` route list + `overflow.mjs`) must pick up `/registrar/reports/print` the next time the branch runs against a live stack — extending that route list is the natural follow-up before merge.
- Print pagination (`@page` presets, `page-break` behavior) is DepEd-conventional CSS carried verbatim from legacy, where it ran in production; it should still be eyeballed once in the i-learn browser pass on a real Chrome print preview.

## Rollback

Single additive commit (`ebfdaf8`): four new files + one import/mount addition to `reports/page.tsx`. Reverting the commit restores the prior tree byte-for-byte. Nothing touched schema, API, RLS, production data, or feature flags.
