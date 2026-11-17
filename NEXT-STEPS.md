# AASS — What to do next: Neon + Vercel

The system is now fully running in the sandbox (web :3000 + API :4000 + Postgres
with 43 RLS policies + seeded demo data). To put it on the internet, you need
three things from two websites. **Fastest path: do Steps 1–3 below, then paste
the three values into the chat and I will wire everything up and deploy for
you.** Or follow the DIY commands at the bottom.

---

## Step 1 — Create the Neon database (5 min)

1. Sign up / log in at **https://neon.tech** (free tier is enough).
2. **Create project** → name: `aass` → region: **Singapore (ap-southeast-1)**
   (closest to Philippine users).
3. On the dashboard open **Connection Details** and copy BOTH strings:

   | Copy | Looks like | Used for |
   |---|---|---|
   | **Pooled** (has `-pooler` in the host) | `postgresql://owner:PASSWORD@ep-xxxx-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` | the API at runtime |
   | **Direct** (no `-pooler`) | `postgresql://owner:PASSWORD@ep-xxxx-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` | schema setup (push/seed/RLS) |

> Why Neon and not Turso: AASS's multi-tenancy is PostgreSQL **Row-Level
> Security** (43 policies reading `app.tenant_id` per transaction). libSQL has
> no RLS — using Turso would break tenant isolation. Full rationale:
> `DEPLOY.md §7`.

## Step 2 — Create the Vercel token (2 min)

1. Log in at **https://vercel.com** (the account that will own the projects).
2. Go to **https://vercel.com/account/tokens** → **Create Token**.
   - Scope: your account/team · Expiration: e.g. 30 days.
3. Copy the token (starts with `vercel_…`). **One token deploys both projects.**

## Step 3 — Send me the three values

Paste in chat (or fill into `.env.vercel.*` yourself):

```
NEON_POOLED_URL=postgresql://…-pooler…neon.tech/neondb?sslmode=require
NEON_DIRECT_URL=postgresql://…neon.tech/neondb?sslmode=require
VERCEL_TOKEN=vercel_…
```

What I will then do automatically:
1. Push schema + seed + RLS to Neon (direct URL).
2. Generate fresh `JWT_SECRET`, `MEDIA_SIGNING_SECRET`, `ADMISSIONS_IP_SECRET`.
3. Deploy `aass-api` (NestJS as serverless functions) and `aass-web` (Next.js)
   with the deploy scripts, wire `API_PROXY_TARGET` → API domain.
4. Run the post-deploy checklist (health, login, RLS tenant-isolation probe,
   election integrity chain, media round-trip).

> ⚠️ Secret hygiene: a token pasted in chat should be treated as hot — you can
> revoke/recreate it at vercel.com/account/tokens anytime, and we rotate the
> Neon password afterwards if you want (one click in Neon → Roles & Passwords).
> If you prefer zero exposure, use the DIY path below instead.

---

## DIY path (no secrets shared)

```sh
# 0) once: fresh secrets
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"  # ×2 (JWT + MEDIA)

# 1) schema on Neon — direct URL (machine needs psql; DEPLOY.md §2a)
export PGHOST='ep-xxxx-123456.ap-southeast-1.aws.neon.tech'
export PGDATABASE=neondb PGUSER='<owner>' PGPASSWORD='<password>'
npm run db:push -w apps/api
npm run db:seed  -w apps/api        # optional demo data (also pushes)
npm run db:rls                      # ALWAYS last — db push drops RLS!

# 2) deploy API
export VERCEL_TOKEN=vercel_…
cp scripts/deploy/env.production.example .env.vercel.aass-api   # fill DATABASE_URL (POOLED + &pgbouncer=true&connection_limit=1), JWT_SECRET, MEDIA_SIGNING_SECRET, CORS_ORIGIN=https://aass-web.vercel.app, STORAGE_DRIVER=db, PAYMENTS_MOCK=false
sh scripts/deploy/vercel-api.sh deploy
sh scripts/deploy/vercel-api.sh env

# 3) deploy WEB
cp scripts/deploy/env.production.example .env.vercel.aass-web   # NEXT_PUBLIC_API_URL=/v1, API_PROXY_TARGET=https://aass-api.vercel.app
sh scripts/deploy/vercel-web.sh deploy
sh scripts/deploy/vercel-web.sh env

# 4) verify
curl -s https://aass-api.vercel.app/v1/health    # {"status":"ok","db":"up"}
```

---

## Demo logins (works in the sandbox preview now; same data seeds Neon if you seed)

Password for every account: **`ChangeMe_123`**

| Role | Email | Land on |
|---|---|---|
| Network super-admin | `superadmin@aass.local` | /dashboard |
| Registrar | `registrar@aass.local` | /registrar |
| Campus admin | `campusadmin@aass.local` | /admin |
| Faculty | `faculty@aass.local` | /faculty |
| Accounting | `accounting@aass.local` | /finance |
| Student | `maria@aass.local` | /student |
| Parent | `parent@aass.local` | /parent |
| Faith coordinator | `ffc@aass.local` | /faith |
| Non-Catholic campus | `northadmin@aass.local`, `pedro@aass.local` | (M11 off) |

Public: `/apply` with campus code **HRMAIN** (Catholic) or **HRNORTH**,
`/vote` for elections, `/scan` for the attendance kiosk.

## Post-deploy checklist (DEPLOY.md §5)

1. `GET /v1/health` → ok + db up
2. Log in on the web domain; change `superadmin@aass.local` password immediately
3. Cross-tenant probe: campus-A token + campus-B `x-tenant-id` → 403/empty
4. `GET /v1/elections/:id/chain` → `valid: true`
5. Upload a media asset → signed URL round-trip (STORAGE_DRIVER=db)
6. Payments confirm → refused (mock fail-closed in prod)

## Deploy day runbook

The exact order to run when the Vercel token + Neon URLs arrive. Every step is
a command in this repo; nothing below needs a fresh install (Node 20+ only).
Do not skip the order — env push must precede the first deploy so the cold
start boots with real secrets, and RLS must come after the LAST `db push`.

```sh
cd <repo root>

# 0) PRE-FLIGHT GATE — syntax, typecheck, jest, secret guards. Must print GO.
sh scripts/deploy/prerelease-check.sh          # add --fast to skip jest

# 1) SCHEMA ON NEON (direct, non-pooler URL; machine needs psql or PSQL_BIN)
export PGHOST='ep-xxxx-123456.ap-southeast-1.aws.neon.tech'
export PGDATABASE=neondb PGUSER='<owner>' PGPASSWORD='<password>'
npm run db:push -w apps/api                    # tables (drops RLS — expected)
npm run db:seed  -w apps/api                   # optional demo data (pushes again)
npm run db:rls                                 # ALWAYS last: policies + indexes
node scripts/db/apply-rls.mjs --dry-run        # no psql here? preview the plan

# 2) ENV PUSH (fill the copied templates FIRST — never commit them)
cp scripts/deploy/env.production.example .env.vercel.aass-api   # + edit
cp scripts/deploy/env.production.example .env.vercel.aass-web   # + edit
sh scripts/deploy/prerelease-check.sh --fast   # re-gate: catches dev secrets
export VERCEL_TOKEN=vercel_…
sh scripts/deploy/vercel-api.sh env
sh scripts/deploy/vercel-web.sh env

# 3) DEPLOY API
sh scripts/deploy/vercel-api.sh deploy

# 4) DEPLOY WEB (rewrites /v1/* → the API domain)
sh scripts/deploy/vercel-web.sh deploy

# 5) VERIFY — the scripted DEPLOY.md §5 checklist; exit 0 = GO
node scripts/deploy/verify-deployment.mjs \
  --url https://aass-web.vercel.app \
  --email registrar@aass.local --password '<the-password>'
node scripts/deploy/verify-deployment.mjs \
  --url https://aass-api.vercel.app \
  --email registrar@aass.local --password '<the-password>'
```

Then, immediately: sign in as `superadmin@aass.local` on the web domain and
change its password (the checklist above is also enforced by the verify
script — `VERIFY: GO` means health, login, tenant isolation, election chain,
media round-trip and the fail-closed payment gate all held on the new stack).
Anything `NO-GO`? Fix, redeploy the touched project, re-run step 5; rollback
paths live in `DEPLOY.md §6` (function rollbacks never touch the database).
