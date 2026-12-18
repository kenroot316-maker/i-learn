# Item #13 — At-Risk Early Warning (C7): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/api/src/modules/academic/reports.atrisk.ts` (AtRiskService — the Track C C-b watchlist), `apps/api/src/modules/academic/reports.controller.ts` (EarlyWarningController — the `/academic/at-risk` + `/academic/at-risk.csv` routes), `apps/api/src/modules/academic/reports.dto.ts` (AtRiskQueryDto), `apps/api/src/modules/academic/reports.atrisk.spec.ts` (the 10 contract pins), `apps/web/src/components/registrar/AtRiskCard.tsx` (the registrar card), mounted in `apps/web/src/components/registrar/OverviewPanel.tsx`.
**Tracked by:** matrix C7 (P4 — "absent"; high value for advisers).

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `09dc1d7` | API: `apps/api/src/modules/academic/reports.atrisk.ts` (new — AtRiskService, the frozen wire shape, `AT_RISK_GRADE_MARK` 75 / `AT_RISK_ATTENDANCE_THRESHOLD` 85 exports, `compareAtRiskRows`) |
| `e7b433c` | API branch-tip repair (disclosed in its message): `reports.dto.ts` restored to the FULL file — all eleven pre-existing DTOs byte-identical plus the new `AtRiskQueryDto` — and `reports.atrisk.ts`'s broken `rosterName` import (TS2305) replaced by a local private copy, named duplication per the MaterialsService precedent |
| `1c192bd` | API: `EarlyWarningController` in `reports.controller.ts` (`GET /academic/at-risk`, `GET /academic/at-risk.csv` — the AT_RISK_ROLES ring, CSV header with the honesty flag, section+term filename) + `academic.module.ts` registration |
| `b1a5a92` | API: `apps/api/src/modules/academic/reports.atrisk.spec.ts` (new — the 10 contract pins on the transaction-boundary mock) |
| `8fb79c1` | Web: `apps/web/src/components/registrar/AtRiskCard.tsx` (new) + the `/registrar/reports` mount beside the honors sheet |

## Design decisions (ported from legacy, adapted honestly)

1. **Two signals, one section, one term** — GRADES: a Grade FINAL row whose transmuted value sits strictly below DepEd's passing mark (75); ATTENDANCE: the Manila-month-window rate strictly below the 85 early-warning line, on the portal's native percent scale (0–100, one decimal) — one scale everywhere, no conversion between the card, the CSV and the portal.
2. **The attendance rate is THE shared formula** — `summarizeAttendanceWindow`: rate = PRESENT / (total − EXCUSED); an excused absence is not an absence. NAMED DIVERGENCE recorded on-branch: `portal-data.ts`'s `buildAttendancePayload` still folds EXCUSED into its denominator (PRESENT/total); aligning it to this summarizer is the named one-formula follow-up so a single formula serves both surfaces.
3. **The term basis is honest** — the section's latest LOCKED term when one exists, else the latest graded term, else the latest published teaching term (via the loads table); an empty section with no loads reports `termId: null` — honest, not invented. A query `termId` override picks the term but never upgrades the basis: `locked` only when THIS section's grades in THAT term were actually locked.
4. **Most-severe first is the API's job** — `compareAtRiskRows`: more failing subjects first, then the lower attendance rate, no-attendance-data last (the weakest signal), name tiebreak. The card deliberately does not re-sort what the API ordered.
5. **One builder, two renderers** — JSON and CSV come from the same `build()` inside the same tenant transaction, so the printed list and the screen can never disagree (the SF1-export rule).
6. **The audience ring is legacy-verbatim** — SUPER_ADMIN / PRINCIPAL / REGISTRAR / DEAN / CAMPUS_ADMIN at both routes (the frozen Track C C-b audience; SUPER_ADMIN legitimately sits on the registrar desk).
7. **A second controller class, not more routes on ReportsController** — ReportsController is pinned to `academic/reports`; the frozen paths share AcademicController's `/academic` prefix, exactly the structure legacy uses. `csvEscape()`/`fileSafe()` stay file-level and serve both classes.
8. **PORT SCOPE named:** legacy's EarlyWarningController also serves `/academic/faculty-loads` (the teaching-load table the HR desk renders on `/admin/staff`). That surface is not part of item #13 and lands as its own follow-up if the owner wants it — this port carries the at-risk half only.
9. **PORT ADAPTATIONS on the web card (named in its header):** sections are self-managed via the `/academic/sections` pool — the HonorsCard pattern on this page — instead of an `academicYearId` prop (the watchlist takes only the section id); legacy's toast feedback has no counterpart in this repo's primitives, so CSV failures render in the card's own inline ErrorNote and Retry uses the portal `RetryButton`.
10. **MOUNT-POSITION ADAPTATION (corrected by this record):** commit `8fb79c1`'s message and the reports-page comment say the card sits "beside the honors sheet — the position it holds in legacy". That claim is wrong about legacy: legacy mounts the card on the REGISTRAR HOME panel (`OverviewPanel.tsx`, above the quick actions), while the honors sheet has always lived on the reports page in both repos. The i-learn mount deliberately places the watchlist beside the honors sheet on `/registrar/reports` — the section-scoped academic watchlists belong together and the reports page is the registrar's desk for them — but that is an adaptation, not legacy parity. The page comment is corrected on the branch in the follow-up commit named in the matrix citation push.

## Verification performed

- Branch composition verified by fetch-back this session: `reports.atrisk.ts` (14.2 KB), `reports.atrisk.spec.ts` (13.3 KB), `reports.controller.ts` carrying the `EarlyWarningController` + the `AT_RISK_ROLES` ring, `reports.dto.ts` (2.9 KB — the full restored file), `academic.module.ts` registering controller + service, the web card with its named adaptations, and the `/registrar/reports` mount.
- The 10 spec pins port from legacy verbatim onto the transaction-boundary mock (the `enrollment.periods.service.spec.ts` pattern): the frozen wire shape (top-level keys and per-row key order asserted exactly), the shared window formula (10P/10A/5E → 50, NOT 40), GRADES-before-ATTENDANCE reasons order, the locked-basis probe, the current-basis fallback, the teaching-term fallback with the load-table probe, the empty section reported honestly, the override honesty, boundary exactness (FINAL 75 passes; a rate of exactly 85 is not at-risk), and the `compareAtRiskRows` severity order.
- Web contracts composed against fetched branch files before the push: ui primitives (Card/CardHeader/Badge `red`|`amber`/EmptyState/ErrorNote/Select/SkeletonLines/table bits), `percent` + `SectionRow` from registrar/types, `api`/`apiText`/`downloadText`, the portal `RetryButton`.
- The dto repair restored all eleven pre-existing DTOs byte-identical, so the ReportsController imports compose unchanged.

## Not verified here (honest limits)

- No compiler or test run against the branch tip in this session — CI's typecheck plus the ported 10-pin spec are the gates.
- No runtime/RLS behavior test (no sandbox Postgres here).
- No browser pass: the card's loading/error/empty/table states ride the existing `/registrar/reports` route — added to the matrix §4 owed-routes awareness via the citation commit.
- The EXCUSED-denominator divergence in `portal-data.ts`'s `buildAttendancePayload` remains open (the named follow-up).
- Legacy's `/academic/faculty-loads` remains unported (the item's named scope boundary).

## Rollback

All five commits are additive: three new API files, one dto whose eleven pre-existing DTOs are byte-identical to the pre-item tree, a second controller class in an existing file, module registration, one new web component, and one mount block in the reports page. No schema change, no RLS change, no production touch. Reverting the five restores the pre-item-#13 tree byte-for-byte.
