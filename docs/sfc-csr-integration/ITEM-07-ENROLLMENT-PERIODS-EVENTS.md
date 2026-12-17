# Item #7 — Enrollment Periods + Events (C9/C10): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/api/src/modules/enrollment/{enrollment.periods.service,enrollment.promote}.{ts,spec.ts}` + `enrollment.{controller,service,dto}.ts`, `apps/web/src/components/registrar/{EnrollmentConsole,types}.tsx`.
**Tracked by:** parity matrix rows C9/C10 (workplan item #7).

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `30ca944c` | API pure helpers: `enrollment.promote.ts` (nextGradeLevel DepEd ordinal ladder + registrar gradeMap override, gradeOrder, pickBalancedSection fewest-fill-ties-by-name, splitPersonName) + `enrollment.promote.spec.ts` (ladder edges, override, tie-breaks, pool-faithfulness, empty pool) |
| `82d55306` | RLS: `EnrollmentPeriod` + `EnrollmentEvent` join the standard campusId tenant-isolation array (G3 block, then C9/C10, `Notification` kept last) |
| `98629771` | Schema: `enum EnrollmentPeriodStatus`; models `EnrollmentPeriod` (unique [campusId, academicYearId], levelTypes/gradeLevels scope, acceptingNew/acceptingReturning, gradeCaps planning surface) + `EnrollmentEvent` (String kind, nullable actor + denormalized name); `Enrollment` + source (default REGISTRAR) + previousEnrollmentId "EnrollmentChain" self-relation + events[]; named back-relations on Campus/AcademicYear/User; `Application.enrollmentPeriodId` intake-funnel join |
| `5659e27e` | **Branch-tip repair (named openly):** restores `TaskOption.campusId` to its plain form — the schema push in 98629771 had transcription-typed a second `@id` onto that line; nothing else changes |
| `e806ae9b` | Service: `EnrollmentPeriodsService` (listPeriods / createPeriod / updatePeriod — one season per campus per AY with the 409 "edit it instead", free DRAFT↔OPEN↔CLOSED transitions, opensAt<closesAt enforced; periodStats — per-grade fill + intake funnel + new-vs-returning; campusStats; masterlist + audited 5000-cap CSV feed; promote dry-run→commit in ONE tenant transaction with PROMOTED events, source PROMOTION, previousEnrollmentId chain) + Wave 6 DTOs + `ageOf` exported from `enrollment.service.ts` |
| `ca19f0ef` | Spec pins: `enrollment.periods.service.spec.ts` — the promote flow against a transaction-boundary mock (dry run writes nothing, honest skip reasons, ALREADY_ENROLLED / NO_SECTION / SECTION_FULL / SECTION_GRADE_MISMATCH, no self-promotion 400, commit shape with PROMOTION source + chained prior year + PROMOTED events + audit) |
| `86f93725` | Controller + module: 8 new endpoints (GET/POST periods, PATCH periods/:id, GET periods/:id/stats, GET stats, GET masterlist, GET masterlist.csv, POST promote) under the module's READ/WRITE role split; `EnrollmentPeriodsService` joins providers |
| `ff1d0641` | Movement ledger: ENROLLED events on create (source REGISTRAR) and batch (batch: true); SECTION_ASSIGNED + STATUS_CHANGED as SEPARATE kinds on update with from/to pairs + optional note; all inside the same withTenant transaction as the movement they describe |
| `bd8c7410` | Web vocabulary: `REGISTRAR_WRITE_ROLES` + `canWriteRegistrar` (verbatim legacy port) — the API's ENROLLMENT_WRITE mirrored so the UI never offers a 403-bound button |
| `390d4c48` | Web console: season banner (status badge + closes-in countdown + New season / Open / Close), Stats tab (period stats → campus-wide fallback, defensive reader renders "—" never zero), Masterlist tab (grade filter in DepEd order + summary badges + audited CSV), Promote wizard (dry-run preview with readable skip reasons + id resolution, then commit), New season modal (one-per-AY 409 verbatim, name suggestion, local-midnight/23:59:59 ISO dates, optional level chips); all affordances gated by canWriteRegistrar |

## Design decisions (ported from legacy, not reinvented)

1. **One season per campus per school year** — the unique [campusId, academicYearId] is the duplicate guard; the second POST is a 409 with "edit it instead", never a second window onto the same year.
2. **Status transitions are deliberately free** (DRAFT↔OPEN↔CLOSED) — the console is the gate, and a season may legitimately reopen for a late transferee. Date ordering (opensAt < closesAt) is the only structural rule.
3. **The ledger is the learner's history; the audit log is the actor's trail.** EnrollmentEvent rows (ENROLLED / SECTION_ASSIGNED / STATUS_CHANGED / PROMOTED) are written inside the same tenant transaction as the movement they describe — a failed write fails the movement, so the ledger can never claim a seat that does not exist. AuditService rows continue unchanged.
4. **Re-assignment and status movement are SEPARATE ledger kinds** so a learner's history reads like the registrar's desk, not like a diff.
5. **Promote is honest about what it cannot do**: the grade ladder only interprets DepEd ordinal grades (G1..G11 → next; G12 = GRADUATED); college year labels are refused as UNSUPPORTED_GRADE rather than string-promoted into invented policy. A registrar gradeMap override wins when given.
6. **Dry run and its commit seat identically** — the balanced picker ties-break on section name, and the commit re-uses the plan computed once.
7. **One transaction, all-or-nothing**: the commit runs in ONE tenant transaction; any failure (including the [studentId, academicYearId] unique catching a concurrent enrollment) rolls the whole run back — the year is never half-moved.
8. **gradeCaps is a planning surface, never capacity math** — sections own capacity; the period's per-grade caps are read/displayed but not trusted.
9. **Masterlist = SF1 across all sections of a grade**: sorted grade-order then family name, guardian resolved named-adult → mother → father → first link, capped at 5000 rows, exports audited (enrollment.masterlist_exported).
10. **RBAC mirrors the API**: reads admit leadership (SUPER_ADMIN/CAMPUS_ADMIN/REGISTRAR/PRINCIPAL/DEAN); writes (seasons, promote, CSV) are registrar acts (SUPER_ADMIN/CAMPUS_ADMIN/REGISTRAR). The web gate hides, never disables — the API remains the wall.

## Adaptations vs legacy (named)

- **No transferChecklist on STATUS_CHANGED meta** — this build's PATCH contract has no transfer-checklist field, so the ledger row carries exactly what the endpoint accepts (fromStatus, toStatus, note). The legacy Wave 11 checklist modal is a named omission.
- **No StudentImport mount in the console** — bulk import is workplan item #14 (C13), deliberately not smuggled into this slice.
- **No toast/ConfirmDialog primitives on this branch** — the console uses its note/error rows (dismissible success note) and Modal confirms; behavior identical, primitives native.
- **`ageOf` exported** from `enrollment.service.ts` (the ONE-word change) so the masterlist shares the same age computation instead of a drifting copy.
- **The public enroll funnel (B2, workplan item #15) is NOT part of this slice** — the OPEN-period gate it will read lives in the schema + service now; the funnel itself lands with its own item.

## Verification performed

- Composition against fetched branch contracts: every imported symbol proven present on `feat/sfc-csr-parity-integration` before push — `withTenant`, `PrismaService`, `AuthUser`, `AuditService.write` shape, `isoDay`, `requireTenantCampusId`, the promote helpers from `30ca944c`, the C9/C10 schema from `98629771`+`5659e27e`, ui primitives (`Modal`, `SkeletonLines(lines)`, `Badge` tones incl. blue, `Tabs`, `Toggle`, table bits), icons (`timer`, `infoCircle`, `chartBar`, `grid`, `userCheck`, `refresh`, `download`, …), `apiText`/`downloadText`, `useSession` (the registrar layout's SessionProvider verified), `PageHeader.actions`, `formatDate`, `dayLabel`, `GRADE_LEVELS`.
- Post-push fetch-back verification of every pushed file — all eleven commits confirmed present on the branch tip as of this record.
- The TaskOption transcription error introduced in 98629771 was caught by the fetch-back sweep and repaired in `5659e27e` BEFORE any dependent commit landed; the repaired schema is what all later commits compose against.

## Not verified here (honest limits)

- **No compiler run against the pushed tree** — the sandbox composes against fetched contracts, not a local checkout; CI (typecheck + the ported spec pins) is the next gate.
- **No runtime/API behavior test** — RLS policy application, the one-season-per-AY unique under concurrency, promote against live sections, and the ledger writes inside real transactions must be exercised by the repo's verify matrices once the schema reaches a non-production database.
- **No browser pass** — the console's banner/tabs/wizard are owed a browser-pass route entry (`/registrar/enrollment`) per matrix §4.
- **The admissions provisioning stamp** (Application.enrollmentPeriodId lookup at approval time, legacy admissions.service.ts) is the one legacy behavior NOT yet ported — the column and relation exist; the service-side stamp is a named follow-up before merge.

## Rollback

All changes are additive across the eleven commits; `5659e27e` must STAY (or its one-line fix be re-applied) if the schema commit is reverted, since it repairs an unrelated pre-existing model. Reverting the remaining ten restores the pre-item-#7 tree; no destructive SQL, nothing touched production.
