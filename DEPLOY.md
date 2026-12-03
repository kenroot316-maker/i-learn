# AASS — Vercel Deployment Guide

Deploying the AASS monorepo to Vercel: **web** (Next.js 14, `apps/web`) and
**API** (NestJS 10, `apps/api`) as two Vercel projects over **Neon Postgres**.
Local development is unchanged (`npm run dev` at the repo root).

Long-term infrastructure direction (EKS/Fargate, Keycloak, Redis, NATS, MinIO,
Terraform) lives in `docs/04` **§9** — this guide is the Phase-2 "ship it"
path that the docs' own deployment section anticipates.

```
                      ┌──────────────────────────────┐
  browser ──────────► │  Vercel · aass-web (Next.js) │
                      │  rewrites /v1/* ─────────────┼──► Vercel · aass-api
                      │  (edge proxy, same-origin)   │    api/index.ts (Nest,
                      └──────────────────────────────┘    serverless-express)
                                                             │ POOLED url
                                                             │ pgbouncer=true
                                                             ▼
                                                       Neon Postgres
                                                       (RLS, bytea media)
```

Monorepo mechanics on Vercel: this is an **npm workspaces** repo. Vercel runs
`npm install` at the **repo root** (where the lockfile lives) and the build
command inside the **Root Directory** you configure per project. Both apps'
build scripts therefore build `@aass/shared` first (§4).

---

## 1. Prerequisites

* Node 20+ (`engines` is `>=20`), npm 9+, `npx`.
* A [Neon](https://neon.tech) account (free tier is enough for a pilot).
* A Vercel account + team; a token from <https://vercel.com/account/tokens>
  (export it as `VERCEL_TOKEN` — the deploy scripts prompt for it if unset).
* For schema management: `psql` on your machine (the portable
  `scripts/db/apply-rls.mjs` finds it on `$PATH`, or set `PSQL_BIN`).
* Two human-runnable commands per project, provided by this repo:

| Task | API project | Web project |
|---|---|---|
| Deploy | `scripts/deploy/vercel-api.sh deploy` | `scripts/deploy/vercel-web.sh deploy` |
| Push env vars | `scripts/deploy/vercel-api.sh env` | `scripts/deploy/vercel-web.sh env` |
| Logs | `scripts/deploy/vercel-api.sh logs` | `scripts/deploy/vercel-web.sh logs` |
| Deployments | `scripts/deploy/vercel-api.sh ls` | `scripts/deploy/vercel-web.sh ls` |

The scripts are POSIX sh (Git Bash/WSL on Windows), never echo secret values,
and read env values from a **gitignored** local file `.env.vercel.<project>`
(see `scripts/deploy/env.production.example`).

---

## 2. Database — Neon setup

1. **Create the project** in Neon; pick the region closest to your users
   (the docs' residency plan is ap-southeast-1 — `docs/04` §9).
2. **Copy the POOLED connection string** (dashboard → Connection Details →
   "Pooled connection"). It looks like:

   ```
   postgresql://owner:PASSWORD@ep-xxxxx-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

   Append the transaction-pooling parameters the API needs:

   ```
   ...&pgbouncer=true&connection_limit=1
   ```

   **Why pooled + pgbouncer:** tenant isolation is enforced with
   `withTenant()` — an interactive transaction that runs
   `SELECT set_config('app.tenant_id', $1, true)` so Postgres RLS policies can
   read the tenant. Serverless functions open short, bursty connections;
   transaction-mode pooling via PgBouncer keeps `connection_limit=1` per
   function instance without exhausting Neon's connection ceiling, and keeps
   the GUC transaction-local so it cannot leak between pooled statements.
3. **Copy the DIRECT connection string** (no `-pooler` host) too — it is for
   schema work only, from a machine that has `psql`.

### 2a. Schema, RLS, indexes, seed (disposable DB / reviewed Neon branch only)

**Do not run this `db:push` procedure directly against the production Neon branch.**
It is a bootstrap/validation path, not a reviewed production migration. First
complete a read-only role/ownership audit, use a disposable Neon branch or
staging database, inspect the schema diff, and obtain approval for a production
migration plan. This PR does not provision or alter the production database.

Order matters. `prisma db push` recreates tables and **drops every RLS policy
and the partial unique indexes** — so the raw SQL must be re-applied after the
LAST push. `db:seed` itself contains a `prisma db push`, so seed first:

```sh
# Use a dedicated migration principal and the DIRECT Neon endpoint.
# Keep this URL scoped to operator commands; never export it into the API process.
MIGRATION_DATABASE_URL='postgresql://<migration-role>:<password>@ep-xxxxx-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require' npm run db:push -w apps/api

# Optional demo data only on a disposable database, never production.
# MIGRATION_DATABASE_URL='postgresql://<migration-role>:<password>@ep-xxxxx-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require' npm run db:seed -w apps/api

# Apply all RLS policies, indexes and transfer sidecar using the migration URL.
MIGRATION_DATABASE_URL='postgresql://<migration-role>:<password>@ep-xxxxx-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require' npm run db:rls
MIGRATION_DATABASE_URL='postgresql://<migration-role>:<password>@ep-xxxxx-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require' node scripts/db/apply-rls-neon.mjs
```

`scripts/db/apply-rls.mjs` applies `001-rls.sql`, `002-indexes.sql`, and
`003-student-transfers.sql` via psql with `ON_ERROR_STOP`; CI runs the same
sequence. The Neon helper uses the direct `MIGRATION_DATABASE_URL` and applies
file 003 as one transaction. If seeding after `db:rls`, **re-run it**. Keep
the migration URL out of Vercel.

> **Standing rule: `db:push` drops RLS.** Never push without re-running
> `npm run db:rls` afterwards. This is the migration discipline `docs/04`
> asks for until real Prisma migrations replace pushes.

Seeded demo media (candidate photos, banners) is written to **local disk** by
the seed (`apps/api/uploads/`), so on a `STORAGE_DRIVER=db` deployment the rows
exist but serve 404 — decorative demo imagery only; real uploads re-attach
per campus. (See §3c for the storage driver.)

---

## 3. Vercel projects

### 3a. API project — `aass-api`

* **Root Directory:** `apps/api` (set in Project Settings → General, or use
  the deploy script, which links `apps/api` to the project `aass-api`).
* `apps/api/vercel.json` is committed and configures the rest:

  ```json
  {
    "$schema": "https://openapi.vercel.com/vercel.json",
    "framework": null,
    "buildCommand": "npm run build",
    "outputDirectory": ".",
    "rewrites": [{ "source": "/(.*)", "destination": "/api" }],
    "functions": { "api/index.ts": { "maxDuration": 30 } }
  }
  ```

  * `framework: null` — this is a non-framework function project; prevents
    Next.js auto-detection from misfiring on the workspace.
  * `buildCommand: npm run build` — runs `scripts/build-shared.js && nest build`
    (§4). Vercel installs workspace deps at the repo root first; `postinstall`
    runs `prisma generate` for the API.
  * `rewrites /(.*) → /api` — every request reaches `api/index.ts`, which
    receives the **original** path, so `/v1/...` keeps working unchanged.
  * `maxDuration: 30` — covers a cold start (Nest init + Prisma connect).
* **Entrypoint:** `apps/api/api/index.ts` builds the Nest app **once** per
  lambda instance (module-level promise cache) with `ExpressAdapter` +
  `app.init()` — no `listen`. `src/main.ts` is untouched and remains the
  local/long-running bootstrap.
* **Env vars** (Project Settings → Environment Variables, or
  `vercel-api.sh env`):

  | Variable | Value |
  |---|---|
  | `DATABASE_URL` | Neon **pooled** URL + `?sslmode=require&pgbouncer=true&connection_limit=1` |
  | `JWT_SECRET` | fresh random base64url (rotate away from `dev-secret-change-me`) |
  | `MEDIA_SIGNING_SECRET` | fresh random base64url, **different** from JWT_SECRET |
  | `CORS_ORIGIN` | `https://aass-web.vercel.app` (the web domain) |
  | `STORAGE_DRIVER` | `db` |
  | `PAYMENTS_MOCK` | `false` (mock gateway is fail-closed anyway) |
  | `NODE_ENV` | `production` (set by Vercel; harmless to pin) |
  | `ADMISSIONS_IP_SECRET` | optional/dormant until M4 admissions activates |

  Not needed on Vercel: `PORT` (platform owns the socket), `UPLOAD_DIR`
  (disk driver only).

#### Serverless limits worth knowing (Phase-2 accepted, per docs/04 §9)

* **4.5MB request-body cap** on Vercel vs the API's 5MB upload ceiling: keep
  the client-side downscale (`apps/web` apply wizard already resizes to
  ~2200px/≤5MB before upload; typical bodies land far under 4.5MB).
* **In-process rate limits are per instance** (`elections.rate-limit.ts` uses
  an in-memory Map): the documented 10/min/user is enforced per warm instance,
  so the true ceiling is `n × limit`. Acceptable for elections-scale traffic;
  a shared limiter (Redis) is the P3 fix.
* **Media tokens are stateless HMAC** — safe across instances by design.
* Cold starts: Nest init + Prisma connect ≈ 1–3s on the first hit after a
  scale-from-zero; subsequent warm invocations reuse the cached app and pool.

### 3b. Web project — `aass-web`

* **Root Directory:** `apps/web`. Next.js is auto-detected — **no
  `apps/web/vercel.json` exists and none is needed**: the rewrites live in
  `next.config.mjs` (which is the app's own config), and adding a
  project-level `framework` there could only fight the Next preset.
* **Env vars** (build-time — `NEXT_PUBLIC_*` is baked into the bundle):

  | Variable | Value |
  |---|---|
  | `NEXT_PUBLIC_API_URL` | `/v1` (relative — always, on Vercel) |
  | `API_PROXY_TARGET` | `https://aass-api.vercel.app` |

* `next.config.mjs` rewrites `/v1/:path*` → `${API_PROXY_TARGET}/v1/:path*`:
  the browser talks **same-origin only** — no CORS anywhere, no absolute
  localhost fallback baked into the bundle (all three client base-URL sites
  default to `/v1`).
* Build order: `apps/web/package.json` `build` = `node ../../scripts/build-shared.js && next build` (§4).

### 3c. Media storage driver (`STORAGE_DRIVER`)

`media.service.ts` now has two drivers behind the same seam
(`createAsset` / `readBytes` / `removeBytes`):

* `disk` (default) — files under `UPLOAD_DIR` (default `<cwd>/uploads`),
  exactly as before. **Local/docker only**: Vercel functions have a read-only
  filesystem and every write would throw.
* `db` — bytes live on the `MediaAsset.bytes` bytea column (schema field added
  for this purpose; ≤5MB uploads are fine in Postgres/Neon). `storageKey`
  becomes `db:<uuid>.<ext>` — a marker never used to build a path. Delete is
  row-delete; `removeBytes` is a no-op for db keys.

Unchanged under both drivers: magic-byte sniffing (JPEG/PNG/WebP, SVG
refused), sha256 checksum, 15-minute HMAC signed URLs, RLS scoping, and the
`media-signing.spec.ts` contract. Seeded demo rows have no `bytes` (seed wrote
disk files) and serve 404 by design. The P3 plan (docs/04) replaces both
drivers with object storage (MinIO → S3/R2) via this same seam.

---

## 4. `@aass/shared` build wiring — decision record

**Chosen: keep `main: dist/index.js` and build `dist` as a first-class build
step. Not chosen: repointing `main` to `src/index.ts`.**

* `packages/shared` is compiled by plain `tsc` (CommonJS, declarations) to
  `dist/`, and `dist/` is **gitignored** — so any git-based build (Vercel,
  fresh CI checkout) cannot resolve `@aass/shared` until it is built.
* The **API** consumes shared with tsc + ts-jest and needs real JS + `.d.ts`;
  the **web** side already has `transpilePackages: ['@aass/shared']`, which
  could compile TS sources — but that only helps Next's bundler, not `tsc
  --noEmit` typechecking (which resolves `types: dist/index.d.ts`) and not
  jest on the API side. Building `dist` once is the **universal** answer for
  every consumer; repointing to `src` would fork behaviour between
  consumers and couple the API build to Next-specific magic.
* Implementation: `scripts/build-shared.js` (cwd-aware, resolves the
  workspace `typescript` and runs it in `packages/shared`), wired as:
  * `apps/api` → `"build": "node ../../scripts/build-shared.js && nest build"`
  * `apps/web` → `"build": "node ../../scripts/build-shared.js && next build"`
* Running it twice (root build also builds shared) is deliberately fine —
  tsc over six small modules is near-instant and deterministic.

---

## 5. Post-deploy verification checklist

With both projects deployed (`https://aass-api.vercel.app`,
`https://aass-web.vercel.app`):

**Scripted form — one command instead of six curls.** The checks below are
automated by `scripts/deploy/verify-deployment.mjs` (zero dependencies,
Node 20+ stdlib, safe to run from anywhere the repo is checked out). It exits
`0` only when every check passes — the terminal prints `VERIFY: GO` / `NO-GO`,
and `--json` emits a machine-readable report for CI:

```sh
# through the WEB domain — proves the same-origin /v1 proxy end-to-end …
node scripts/deploy/verify-deployment.mjs \
  --url https://aass-web.vercel.app \
  --email registrar@aass.local --password '<the-password>'

# … and/or directly against the API function
node scripts/deploy/verify-deployment.mjs --url https://aass-api.vercel.app \
  --email registrar@aass.local --password '<the-password>' --json
```

Checklist item ↔ script check mapping: (1) `health`, (2)+(login-echo) `login`
and `session-echo`, (3) `tenant-isolation` (campus-A token + campus-B
`x-tenant-id` → must be 403/empty; auto-resolves both campus ids),
(4) `media-roundtrip` (uploads a generated 1×1 PNG, resolves the signed URL,
fetches the bytes, asserts `image/png` + `nosniff`), (5) `election-chain`
(auto-discovers a PUBLISHED/OPEN election, asserts `valid:true`), and the
fail-closed payment probe (`payments-failclosed`: a mock payment request must
be refused when `PAYMENTS_MOCK=false`). Optional flags: `--tenant-a/--tenant-b`,
`--election-id`, `--payments-mode mock-ok` (demo deployments running
`PAYMENTS_MOCK=true`), `--health-only`. Passwords and tokens are never printed.

Before the token comes out: gate the repo itself with
`scripts/deploy/prerelease-check.sh` (shell/node syntax, `tsc --noEmit` for
both apps, the API jest suite, and secret guards over `.env.vercel.*` — see
the deploy-day runbook at the end of `NEXT-STEPS.md`).

1. **Health** — `curl -s https://aass-api.vercel.app/v1/health` →
   `200 {"status":"ok",...}` (proves the function, env, and DB round-trip).
2. **Login** — open the web app → `/sign-in` → seeded super-admin
   (`superadmin@aass.local`) — **change this password before any real data
   lands** (§6). Dashboard resolves without console errors (same-origin API).
3. **Tenant isolation (RLS)** — sign in as a campus-bound user of campus A,
   open DevTools, note the `x-tenant-id` header value; replay a campus-B
   request with that tenant id → API answers 403/empty (policy + guard
   fail-closed). Then `GET /v1/elections/:id/chain` on a seeded election →
   `valid: true` (integrity chain intact on new infra).
4. **Media round-trip (db driver)** — upload an avatar
   (`POST /v1/media?kind=AVATAR`), resolve its signed URL, GET the bytes →
   200, correct `Content-Type`, `nosniff`. Confirms `STORAGE_DRIVER=db`.
5. **Payments fail-closed** — `POST /v1/portal/me/payments` mock confirm →
   refused (`PAYMENTS_MOCK=false`).
6. **CI parity** — the workflow applies `001-rls.sql` **and**
   `002-indexes.sql` via the same `node scripts/db/apply-rls.mjs` used above.

---

## 6. Rollback & secrets rotation

* **Rollback a deploy:** `vercel ls <project>` → `vercel rollback <url>`, or
  redeploy a known-good git SHA (`vercel deploy --prod`). The database is not
  touched by function rollbacks.
* **Database rollback:** Neon **branch/restore** to a pre-change point, then
  re-run `db:rls` on the restored branch (restores do not resurrect policies
  dropped by later pushes).
* **`JWT_SECRET` rotation:** generates a new value → `vercel-api.sh env` →
  redeploy. Every active session invalidates on the next request (12h tokens,
  no refresh flow — users simply sign in again). Prefer a quiet window; the
  4-step window is: rotate env → redeploy → verify login → done. Rotating
  does **not** affect media URLs once `MEDIA_SIGNING_SECRET` is set.
* **`MEDIA_SIGNING_SECRET` rotation:** same flow; outstanding signed URLs die
  within ≤15 minutes and are re-minted on demand. Nothing else notices.
* **Compromised-host rule (docs/05/docs/08):** the original team machine is
  flagged — rotate `JWT_SECRET`, `MEDIA_SIGNING_SECRET`, the Neon password,
  and the Vercel token if any real student data ever touched it, and never
  build releases from it.

---

## 7. Why Neon and not Turso (decision record)

**Turso/libSQL is ruled out** for this system:

1. **Multi-tenancy is Postgres RLS.** 43+ tables carry
   `FORCE ROW LEVEL SECURITY` policies reading the `app.tenant_id` GUC that
   `withTenant()` sets per transaction (`set_config(..., true)`). libSQL has
   **no RLS and no session GUCs** — the entire isolation model would have to
   be rewritten in application code, per query, forever.
2. **Dialect.** `provider = postgresql` in Prisma; raw SQL in seed/verify
   scripts and partial unique indexes (`002-indexes.sql`) are Postgres
   constructs.
3. **Cost of being wrong is a data breach**, per the RA 10173 threat model —
   the tenancy primitive is not something to emulate client-side.

Neon (or any real Postgres: Railway/Render/Fly/Supabase) preserves RLS as-is.
Within Postgres, Neon's serverless pooling matches Vercel's invocation model
best. Turso remains a plausible store for *non-tenant* caches, not the
system of record.

---

## 8. Windows notes (the original team machine)

* `npm run dev` uses `DATABASE_URL`; `db:push` and `db:seed` use
  `MIGRATION_DATABASE_URL` when set and fall back to `DATABASE_URL` only in
  legacy local environments. The API must never receive the migration URL.
* `npm run db:rls` is portable: `scripts/db/apply-rls.mjs` probes `psql` at
  `C:/pgsql/pgsql/bin/psql.exe` and the common EDB install paths, or honours
  `PSQL_BIN`. **Wait ≥10s after `docker compose up postgres`** before running
  it (the container's healthcheck gates readiness).
* The deploy scripts are POSIX sh — run them from **Git Bash** or **WSL**
  (`sh scripts/deploy/vercel-api.sh deploy`). `VERCEL_TOKEN` can be exported
  per-session; don't put it in `.bashrc` on a shared machine.
* `scripts/build-shared.js` resolves `typescript/bin/tsc` as a JS file and
  runs it with the current `node` — no `.bin`/`.cmd` shim differences.
* Line endings: the deploy scripts tolerate CRLF env files (values are read
  after `tr -d '\r'`).

---

## 9. Local vs production matrix

| Variable | Local (`apps/*/.env`) | Vercel aass-api | Vercel aass-web |
|---|---|---|---|
| `DATABASE_URL` | `postgresql://aass_app:aass_app_pw@localhost:5432/aass` | Neon pooled runtime principal (DML-only) | — |
| `MIGRATION_DATABASE_URL` | `postgresql://aass_migrator:aass_migrator_pw@localhost:5432/aass` | Direct, operator-only migration principal; never Vercel runtime | — |
| `JWT_SECRET` | `dev-secret-change-me` | fresh random | — |
| `MEDIA_SIGNING_SECRET` | unset (falls back) | fresh random ≠ JWT_SECRET | — |
| `CORS_ORIGIN` | `http://localhost:3000` | `https://aass-web.vercel.app` | — |
| `STORAGE_DRIVER` | `disk` | `db` | — |
| `PAYMENTS_MOCK` | absent (fail-closed) | `false` | — |
| `PORT` / `UPLOAD_DIR` | `4000` / `uploads` | not needed | — |
| `NEXT_PUBLIC_API_URL` | `/v1` | — | `/v1` |
| `API_PROXY_TARGET` | `http://localhost:4000` | — | `https://aass-api.vercel.app` |

Templates: `apps/api/.env.example`, `apps/web/.env.example`,
`scripts/deploy/env.production.example`. Local `.env` files are gitignored and
must never carry production secrets.
