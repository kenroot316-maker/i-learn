# AASS — Deep System Analysis (2026-10-14)

> Consolidated from a four-agent analysis (backend, frontend, docs/infra, orchestration)
> plus a live bring-up and browser verification pass on 2026-10-14.
> Companion reading: `DEPLOY.md` (deployment), `docs/agents/SESSION-STATE.md` (team memory).

## 1. What this system is

**AASS — Automated Advance School System**: a cloud, multi-tenant SaaS for Philippine
school networks — **JHS (G7–10), SHS (G11–12) and College on one level-type-driven
engine**, serving Catholic and non-Catholic campuses from a single configurable platform
(M11 Faith-Formation toggle). One deployment serves many schools; every row of tenant
data is isolated by **PostgreSQL Row-Level Security**, not by query filters.

| Layer | Tech | Notes |
|---|---|---|
| `apps/web` | Next.js 14.2, React 18, Tailwind 3.4 | 68 routes, zero runtime deps beyond react/next, "Lucerne" design system, all-client auth via `localStorage['aass.token']` |
| `apps/api` | NestJS 10 + Prisma 5.19, PostgreSQL 16 | 161 routes / 19 controllers / 47 models / 32 enums, modular monolith |
| `packages/shared` | `@aass/shared` | Canonical contract: M1–M15 modules, 11 roles, phases, events, feature flags |
| Database | PostgreSQL + **RLS** | 43 tenant tables with ENABLE+FORCE policies keyed on `app.tenant_id` |
| Infra (planned) | Terraform → AWS ap-southeast-1 | skeleton only; RA 10173 residency requirement |

**Status**: Phases 0–3 complete and verified (foundation/profiles, elections,
academic tasks, attendance 2.0). **M4 Admissions completed 2026-10-14** in this
session (was mid-flight). Verification debt is unusually disciplined: 152 API unit
tests, live verify matrices (`scripts/verify/*.mjs`), browser-pass + modal-pass +
phone-width-overflow tooling in `scripts/verify/browser-pass/`.

## 2. The load-bearing mechanisms (what to never break)

### 2.1 Tenancy = RLS, not filters
- `x-tenant-id` header → `TenantContextMiddleware` (AsyncLocalStorage) → `JwtAuthGuard`
  binds tenant to the user (`bindTenantToUser()`: campus-bound account + mismatched
  header = 403; only SUPER_ADMIN/HR_OFFICER may pick a campus).
- `withTenant(prisma, campusId, fn)` — the ONLY sanctioned way to touch tenant data
  (184 call sites in 25 files). It opens a transaction and runs
  `SELECT set_config('app.tenant_id', $1, true)` — transaction-local, so the pooled
  connection can never leak a tenant between requests.
- Runtime role is `aass_app` (NOSUPERUSER) — policies actually bind. Connecting as a
  superuser silently disables the entire isolation model.
- 43 policies = 39 standard (`"campusId" = NULLIF(current_setting('app.tenant_id', true), '')`)
  + 4 documented exceptions (`Announcement`, `AuditLog` null-or-match = network-wide;
  `User` admits unset-tenant login with stricter WITH CHECK; `AssessmentItem` scoped via
  parent subquery).
- **After every `prisma db push`**: re-run `npm run db:rls` (now portable:
  `scripts/db/apply-rls.mjs`) — push drops policies AND the partial indexes.

### 2.2 Nullable-unique Postgres trap (drives 3 designs)
Postgres treats NULLs as distinct in unique indexes. Therefore:
- `AttendanceScan.dedupKey` is a single non-null-when-used column
  (`${sessionId ?? 'gate'}:${personId}:${kind}`) instead of a composite unique.
- One-homeroom-session-per-day lives in `002-indexes.sql` as **partial** unique indexes
  (`WHERE "loadId" IS NULL` / `IS NOT NULL`).
- Never `upsert` on a nullable-keyed unique; read-then-write instead.

### 2.3 Transaction-poisoning rule
A `P2002` caught *inside* a Prisma interactive transaction poisons it (Postgres aborts
the tx on any failed statement → everything after fails with 25P02).
`AttendanceScansService` throws `DedupRaceLost` OUT of `withTenant` and recovers in a
fresh transaction. **Never catch a unique violation and keep using the same transaction.**

### 2.4 Elections integrity (M16)
One-person-one-ballot = roll flip + ballot insert in one transaction with
`SELECT … FOR UPDATE` on the Election row. Tamper-evidence = per-ballot hash chain
(`sha256(seq, electionId, prevHash, canonicalSelections, receiptHash, castDay)`), head
sealed into `Election.tallyHash` at close. `ElectionBallot` has **no voter column** —
do not add one. Receipts are shown once; only the SHA-256 is stored.

### 2.5 Grading invariants (M17)
`Grade` is `@@unique([enrollmentId, subjectId, termId, component])` — a task can never
be its own grade row. `POST /tasks/:id/push-to-gradebook` UPDATES the existing component
row, refuses on `lockedAt`. DepEd DO 8 s.2015 transmutation lives only in
`grading.transmutation.ts` (pure, tested) — never reimplement. `sumAwarded` is null if
any answer is unmarked. The learner projection strips `isCorrect`/`explanation` and
shuffles options deterministically per submission (render as served).

### 2.6 Attendance 2.0
Append-only `AttendanceScan` ledger (refusals recorded with raw ID) + derived
`AttendanceRecord`/`StaffAttendance`. `judgeScan()` against the schedule's window with
grace; `TOO_EARLY` recorded, not applied. Ten entry points call
`assertFeatureEnabled('attendance.idScan')` FIRST (fail-closed flags: only literal
`true` is on).

### 2.7 Media
Uploads sniffed by magic bytes (real dimension parsing; SVG refused), server-generated
uuid names, 5 MB cap. Serving = 15-minute HMAC-signed URLs bound to assetId+campusId.
**New (2026-10-14)**: `STORAGE_DRIVER=db` stores bytes on `MediaAsset.bytes` for
serverless (Vercel) deployments; `disk` (default) keeps the classic
`uploads/<campusId>/<uuid>.<ext>` layout. Same seam (`media.service`), same signing.

### 2.8 Feature flags
`Campus.featureFlags` JSON → `@aass/shared`'s `campusHasFeature()` (fail-closed,
dotted keys require the parent). The API gates the same keys server-side — a hidden
sidebar item and a 403 can never disagree. Tiers (`elections.tier`) gate optional
surfaces, never fairness.

## 3. Frontend architecture

- **68 routes** across 12 groups: (admin) 10, (faculty) 10, (registrar) 9, (student) 9,
  (vote) 6, (faith) 5, (finance) 5, (parent) 5, (apply) 4, (account) 1, (scan) 1,
  dashboard 1, sign-in 1, / 1. No middleware.ts — public/portal separation is
  client-side by design; **the API is the real enforcement boundary**.
- Zero external state/data libs: `SessionProvider` context per portal,
  `useApi(path|null)` GET hook, `usePoll(path, 3000)` (pauses on hidden, never two in
  flight). No websockets/SSE — polling is deliberate (Nest SSE doesn't inherit the
  AsyncLocalStorage tenant scope).
- "Lucerne" design system (`docs/agents/DESIGN-SYSTEM.md` — binding): ink/surface/
  hairline/accent tokens, 8pt grid, 78 hand-drawn stroke icons, 27 primitives in
  `ui.tsx`, anti-"AI-look" hard rules (sentence case, no gradients/emoji in chrome,
  tabular-nums, real Filipino domain content).
- Known documented bugs and their fixes live in comments (Modal scroll, TableWrap
  containing-block, flex-wrap rule: *a flex container that does not wrap can never
  shrink below the sum of its children*).

## 4. What was built in this session (2026-10-14)

1. **M4 Admissions completed** (was mid-flight with 7 TS errors): public controller
   (resolve campus → draft → patch → requirements → documents → defer/declare →
   submit → lookup/status), registrar controller (queue/decision/documents), module
   registered, seed fixtures (open windows, campus codes `HRMAIN`/`HRNORTH`, per-level
   requirement checklists). Full flow verified live: API + wizard UI.
2. **Vercel deployment kit**: serverless entry (`apps/api/api/index.ts`), `vercel.json`,
   `STORAGE_DRIVER=db` media driver, same-origin `/v1` rewrites (CORS eliminated),
   `scripts/build-shared.js` wiring, deploy scripts (`scripts/deploy/*.sh`), env
   templates, **`DEPLOY.md`** end-to-end guide.
3. **Web quality pass**: `error.tsx`, `global-error.tsx`, `not-found.tsx`, and
   `NEXT_PUBLIC_DEMO_MODE` gating of every demo credential (sign-in + admin user form).
4. **Portability fixes**: `npm run db:rls` no longer needs Windows psql (apply-rls.mjs
   probes PSQL_BIN/PATH/known locations; applies 001 then 002 — one file per
   invocation because several psql builds ignore a second `-f` and hang on stdin).
   CI now applies `002-indexes.sql` and seeds BEFORE RLS (db:seed's embedded push was
   silently stripping policies).
5. **Live verification**: typecheck 0 errors (api, web, serverless entry), jest
   152/152, 43 RLS policies applied, 18-route browser sweep clean with 0 console
   errors, no horizontal overflow at 400px on checked routes, admissions wizard +
   registrar desk + admin consoles verified in a real browser.

## 5. Database decision: Neon, NOT Turso

The user asked about app.turso.tech. **Turso (libSQL) cannot host this system**:

| Requirement | Neon (Postgres) | Turso (libSQL/SQLite) |
|---|---|---|
| Row-Level Security policies | ✅ native | ❌ does not exist |
| `set_config`/`current_setting` session GUCs | ✅ | ❌ |
| Prisma `postgresql` provider, interactive transactions, `FOR UPDATE` | ✅ | ❌ (libsql provider, different tx semantics — the `DedupRaceLost` recovery depends on PG tx abort semantics) |
| Partial unique indexes via the existing SQL | ✅ | ❌ (different engine semantics) |
| Migration cost | none | rewrite tenancy across 160+ handlers — a redesign, not a migration |

**Verdict: Neon (or any managed Postgres — RDS/Supabase/Railway Postgres)**. Neon is
the drop-in: use the **pooled** URL
(`postgresql://…@ep-…-pooler…/neondb?sslmode=require&pgbouncer=true&connection_limit=1`)
because `withTenant()` uses interactive transactions.

## 6. Deployment topology (Vercel, one token)

```
                     ┌ Vercel project aass-web (Root Directory apps/web)
Browser ── HTTPS ──▶ │  Next.js static+SSR, rewrites /v1/* → aass-api  (edge proxy, no CORS)
                     └──────────────┬───────────────────────────────
                                    ▼
                     ┌ Vercel project aass-api (Root Directory apps/api)
                     │  api/index.ts (serverless-express wrapper around the SAME Nest app)
                     │  STORAGE_DRIVER=db → MediaAsset.bytes
                     └──────────────┬───────────────────────────────
                                    ▼
                          Neon Postgres (pooled URL) + RLS policies
```

All env vars, the exact run order (`db:push → db:seed → db:rls`), the verification
checklist and the rollback/rotation notes are in **`DEPLOY.md`**. Deploy scripts:
`scripts/deploy/vercel-api.sh` and `vercel-web.sh` (subcommands `env|deploy|logs|ls`,
`VERCEL_TOKEN` env var, secrets read from gitignored `.env.vercel.<project>`).

Honest limits on Vercel: 4.5 MB request-body cap (client already downscales photos;
the API's 5 MB cap stays for disk mode), per-instance in-process rate limiters, cold
starts absorbed by `maxDuration: 30`, seeded demo images live on disk so they 404 under
the `db` driver.

## 7. Risks / debt register (ordered)

1. **Secrets hygiene**: rotate `JWT_SECRET` and set a distinct `MEDIA_SIGNING_SECRET`
   for any real deployment; `.env` files with dev values are working-tree-only
   (gitignored) — never commit them.
2. **12h JWT, no refresh, stored in localStorage** — documented P1 plan is Keycloak
   OIDC + MFA (docs/05 §1). Acceptable for pilot; not for scale.
3. **`prisma db push` discipline**: no migrations dir; push drops RLS + indexes. The
   rule is documented everywhere and CI now models it; consider `prisma migrate diff`
   baselining before P3.
4. **Verify matrices are destructive and non-idempotent** — always
   `db:seed && db:rls` first; a 409 there is a dirty database, not a regression.
5. **`@aass/shared` is copied, not symlinked, into node_modules on the original
   Windows machine** — on fresh installs (npm workspaces) it links correctly; the
   "has no exported member" error means a stale copy, and a full root build hides it.
6. **Vercel serverless limits** (body cap, per-instance rate limits) — documented in
   DEPLOY.md; if attendance-scan throughput grows, move the API to a long-running host
   (Railway/Fly/Render/ECS) — the same image works unchanged (`node dist/src/main.js`).
7. **Philippine compliance**: RA 10173 program, NPC registration thresholds, retention
   schedule (SF10 permanent, finance 10y, audit 90d hot) are specified in docs/05 but
   are operational obligations, not code — assign an owner before real student data.
8. **Original build host was compromised** (NetSupport RAT — see docs/agents/
   SESSION-STATE.md): this clean archive rebuilds everything from source; keep it that
   way. The stray `ZCode-3.14.4-win-x64.exe` from the zip was deliberately NOT copied
   into this tree.

## 8. Where the product goes next (from the docs + session memory)

- Finish P3 per docs/06: M8 LMS-lite, M10 HR & Faculty, M14 Analytics/BI, CHED reports;
  M2 Keycloak+MFA; M9 real payment gateway (Dragonpay/Xendit) to replace the fail-closed
  mock; M4 admissions OCR + exam scheduling (explicitly out of the current slice).
- Password-reset / invite flow is still greenfield (no email service in the stack
  yet) — flagged in SHARED-MEMORY as the next auth gap.
- `docs/04 §9` remains the long-term infra plan (ECS Fargate → EKS, RDS, S3, Keycloak,
  NATS, Metabase) for scale beyond Vercel.
