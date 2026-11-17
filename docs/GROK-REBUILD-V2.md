# AASS Rebuild Plan v2.0 — Grok Audit Response (Foundation Document)

Date: 2026-10-16 · Basis: Grok "Deep System Analysis & Rebuild Guide" v1.0 + fresh code audit of this repo
Status: Authoritative work order for this implementation cycle

## 0. Key finding — Grok tested the stale deployed build (v0.2)

Our local repo already ships several items Grok marked as missing. This plan therefore
targets only verified gaps. Verdicts below are from a 3-agent audit of current code.

## 1. Verified status vs Grok items

| ID | Grok verdict | Audited local verdict | Action this cycle |
|----|--------------|----------------------|-------------------|
| C1 DepEd Forms | "only SF1 works" | **SF1/SF2/SF5/SF6/SF9 live** (print+CSV+headers+signatures) | Build **SF10** (Form 137); SF9 **batch-print per section**; remarks assistant (I4) |
| C2 Admissions detail | "does not open" | **Fully works** (decisions, history, learner link, blockers) | Add **registrar doc-review actions** (RECEIVED/REJECTED/WAIVED) |
| C3 Finalization | "no approval" | Lock stamps + server-side `assertUnlocked` + audit exist | Add **state machine**: finalize → principal/registrar REVIEW → lock; **unlock requests** with reason+approval |
| C4 Permission matrix | "unclear" | Coarse read/write only; PRINCIPAL has no approval surface | Per-action splits (lock-approve ≠ write), **PRINCIPAL audit access**, principal Approvals page, **documented matrix** |
| C5 Audit depth | "basic" | ~60 call sites, actor+ts, meta JSON; **no old/new diff, no CSV export, truncated UI** | Structured before/after helper + **CSV export** + expandable detail drawer |
| C6 Broken links | "several 404s" | **Zero found** (registrar nav + actions all resolve; coverage tool exists) | Re-run route coverage + fix anything the browser pass finds |
| H1 Task→Component | "weak link" | **Deliberate audited push flow** (preview→push→Grade row, sourceTaskId audit) | Keep design; document it (auto-sync rejected: silent grading is worse) |
| H2 Bulk entry | missing | Per-cell grid + batch save; **no paste/keyboard** | **Paste-from-Excel** (TSV) + arrow-key navigation + validate-then-save |
| H3 Parent WW/PT/QA | missing | **DONE** | — |
| H4 Excuse letters | missing | **MISSING** | **Build**: model, parent submit, faculty/registrar approve→attendance EXCUSED, seed samples |
| H5 OR control | thin | Sequential campus OR series + printable receipt + daily report | **VOID/reissue workflow**, receipt **print CSS isolation**, OR-range report filter |
| H6 Fee assessment | unclear | Per-student only | **Bulk assessment by section/grade-level** (+ audited, skips existing) |
| H7 Checklist config | "incomplete" | Automation solid; **config seed-only**; WAIVED/REJECTED unreachable | **Runtime CRUD** for AdmissionRequirement + doc status setters |
| H8 Network dashboard | missing | Campus-level only | **Super-admin network page**: fill %, collection rate, attendance rate, at-risk per campus |
| I1/I2 Empty states / validation | missing | **DONE** (EmptyState/ErrorNote/Retry everywhere) | Spot-fixes only |
| I3 Mobile teacher | unproven | — | Touch-target pass on Gradebook/AttendanceTaker |
| I4 Remarks assistant | missing | — | **Template-based SF9 remarks generator** (deterministic, editable pre-lock) |
| I5 Timetable | low density | Real times used; **no conflict detection** | Faculty/room/time **overlap check** on load assign |
| I6 Demo data | thin | hr-main rich, hr-north thin-by-design | More students/section, **REFUNDED** + at-risk + excuse samples |

Explicitly preserved (Grok §5): multi-tenant RLS model, level-type engine, faith flag,
role portals, WW/PT/QA + transmutation, admission codes, design system.

## 2. Work packages (parallel, file-partitioned)

- **WP-0 Schema** (sequential): `ClassRecordReview`, `GradeUnlockRequest`, `ExcuseLetter`,
  Payment `VOIDED` + void fields; push local DB; extend `001-rls.sql`; nav entries in
  `portals.ts`; then restart API. Owns: schema.prisma, 001-rls.sql, portals.ts.
- **WP-1 Grades & Permissions**: grading module state machine + unlock requests + review
  endpoint; paste-from-Excel Gradebook; load conflict detection; grade audit diffs;
  principal Approvals page; PERMISSION-MATRIX.md.
- **WP-2 DepEd Forms**: SF10 generator + sheet; SF9 batch (per section) print view;
  remarks assistant feeding SF9/SF10.
- **WP-3 Finance**: void/reissue + OR-range collection filter + receipt print isolation;
  bulk assessment API/UI (section/grade scope).
- **WP-4 Excuse Letters**: full flow parent→adviser/registrar→attendance EXCUSED.
- **WP-5 Admin & Registrar Config**: AdmissionRequirement CRUD + doc status setters;
  network dashboard API+page; audit CSV export + before/after + detail drawer +
  PRINCIPAL access; richer seed data (I6).

Shared-file lockdown (only WP-0 may edit): `apps/api/prisma/schema.prisma`,
`scripts/db/001-rls.sql`, `apps/web/src/lib/portals.ts`, `packages/shared/*`.

## 3. Quality gates

1. `npm run lint` clean; API unit suites green (`npm test -w apps/api`).
2. Browser pass on key flows (faculty grade→push→finalize→review→lock; registrar
   admissions actions; finance void→reissue; parent excuse submit; admin network page).
3. Zero 404s across nav (route coverage script).
4. Neon: push → seed → RLS (Neon-compatible applier) → remote login probes.
5. Vercel: fresh deploy of API+web, old deployments pruned, remote browser pass.

## 4. Deliberate non-goals this cycle (roadmap)

Installment schedules, per-term billing, exam scheduling/scores slice, server-side PDF
renderer (print-to-PDF accepted), Keycloak migration, mobile offline.
