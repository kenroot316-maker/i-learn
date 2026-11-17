# AASS production readiness and release runbook

## Current validated baseline

- Web: Next.js 16.4.6, React 19.3.1.
- API: NestJS 11.2.10.
- API tests: 25 suites / 400 tests passing.
- Workspace typecheck and full production build passing.
- `npm audit --omit=dev`: zero production dependency vulnerabilities.
- API build output excludes source maps and compiled test files.
- Vercel upload ignore policies exclude local environment files, archives, maps, tests, and build caches.
- API health and the home, sign-in, admin, faculty, student, parent, registrar, and finance routes were smoke-tested against an isolated preview database.

## Runtime configuration

### API project

Confirm production values exist for `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV=production`, `CORS_ORIGIN`, `STORAGE_DRIVER=db`, and `PAYMENTS_MOCK=false`. `CRON_SECRET` and `GATE_LICENSE_SECRET` are also used by production jobs/licensing. Use a pooled Neon URL for normal serverless requests.

The API now fails closed in production if `JWT_SECRET` is missing, uses the development fallback, or is shorter than 32 characters. `CORS_ORIGIN` must be explicitly configured; multiple allowed origins can be comma-separated.

`MEDIA_SIGNING_SECRET` and `ADMISSIONS_IP_SECRET` may be set to distinct random values. The current code falls back to `JWT_SECRET` if either is absent, so introducing a new signing secret during a live release should be coordinated because it can invalidate previously signed media URLs.

### Frontend project

Confirm `API_PROXY_TARGET` points to the API deployment and `NEXT_PUBLIC_API_URL` uses the `/v1` path expected by the Next.js rewrite. Preserve the existing `SESSION_SECRET`, payment webhook configuration, and gate configuration. Never put server-only credentials in `NEXT_PUBLIC_*` variables.

## Database safety

- The production schema already contains `MediaAsset.bytes` (`bytea`), so the database-backed media/document storage path is schema-compatible.
- The production database does **not** currently have a Prisma `_prisma_migrations` history table. The project has historically relied on `prisma db push`.
- Do not run `prisma db push` or `prisma migrate deploy` against production until the complete production schema has been compared with the checked-in Prisma schema and a migration baseline has been reviewed.
- `db:push` now refuses production by default; an explicit `ALLOW_SCHEMA_PUSH=true` is required to bypass that guard. The demo seed script refuses production unconditionally.
- Runtime file storage defaults to Postgres bytea in production; set `STORAGE_DRIVER=db` explicitly. Local development can continue using disk storage.
- No production schema or records were changed during this work.

## Release sequence

1. Reconcile this baseline against the current production API and frontend source. The deployed API already contains later changes than the recovered archive in some areas; do not deploy this baseline wholesale.
2. Connect the canonical Git repository to the Vercel projects (or provide a reviewed source repository) so the exact release can be reproduced and rolled back.
3. Compare all production tables, columns, indexes, constraints, and RLS policies with `apps/api/prisma/schema.prisma` and `scripts/db/001-rls.sql`. Establish a reviewed Prisma migration baseline without applying DDL to production.
4. Verify production environment variable values/targets without printing them. Confirm pooled runtime and direct migration connection strings are separated.
5. Run full tests, typecheck, build, dependency audit, and role-based end-to-end checks on a Vercel Preview deployment using non-production data.
6. Stage a production-target build without assigning domains, run health and payment/auth smoke tests, then promote the exact tested deployment.
7. Watch API/runtime logs and Neon health after promotion; keep the previous production deployment available for rollback.

## Explicitly not completed

No production deployment, environment-variable rotation, schema migration, seed, or data change was performed. The recovered archive is behind parts of the live deployment and must be reconciled before promotion.
