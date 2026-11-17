# Production payment incident — 2026-11-17

## Evidence from Vercel production runtime error clusters

The frontend project (`sfc-csr`) has two payment-related PostgreSQL constraint failures in the production error window:

- `Payment_gatewayRef_key` unique-constraint violation on `POST /api/payments/webhook` (63 occurrences in the observed cluster; last seen 2026-11-16 09:54:26 UTC).
- `Payment.orNumber` NOT NULL violation on `POST /api/payments/intent` (7 occurrences in the observed cluster; last seen 2026-11-16 09:32:30 UTC).

The same query reported a PostgreSQL SSL-mode compatibility/security warning. The API project had no runtime error clusters in the same 24-hour check. These are observations from the reported window, not proof that the conditions cannot recur.

## Required implementation criteria

1. Webhook handling must be idempotent: a repeated provider event/reference must resolve to the existing payment or a safe no-op, not attempt a second insert. Validate the provider event identity and verify that replays cannot mutate a different payment.
2. Payment-intent creation must not insert a `Payment` row until the receipt-number lifecycle is explicit. If an official receipt is issued only after settlement, model that distinction deliberately and reconcile it against the live database constraint before any schema change. Do not fabricate an official receipt number.
3. Add regression tests for duplicate webhook delivery, concurrent delivery, replay after successful settlement, missing/late receipt issuance, and transaction rollback.
4. Resolve the PostgreSQL connection SSL mode explicitly according to the actual Neon connection endpoint and certificate behavior; do not weaken TLS to silence the warning.

## Release gate

The recovered development baseline does not contain the current production `/api/payments/webhook` and `/api/payments/intent` implementation. It therefore cannot safely be used to patch these failures. Recover the exact source for the failing production deployments, reconcile it with the live schema, implement and test the fix there, then deploy a preview before production promotion.

No production payment rows, schema, or deployment were changed while preparing this report.

## Additional production security finding — 2026-11-17

A file in the frontend deployment source tree, `src/scripts/db_payment_nullable.js`, contains a hard-coded Neon PostgreSQL connection credential. The credential value is intentionally not copied into this report or any output. Treat it as compromised.

Required response, in order:

1. Rotate the Neon database password/connection credentials in Neon.
2. Update the corresponding Vercel environment variables for every project/environment that uses the rotated credential; redeploy affected services after verifying their settings.
3. Remove the hard-coded credential from source and replace it with environment-based configuration. Never commit or deploy database URLs in scripts, backups, logs, archives, or reports.
4. Remove `.env`, source archives, database dumps, local databases, credentials handouts, test credentials, analysis outputs, and maintenance scripts from the deployment input. A firewall deny rule is not a substitute for excluding these files from future deployment bundles.
5. Rebuild and inspect the resulting deployment file tree to verify that secret-bearing and non-runtime artifacts are absent. Review access logs for any exposure window and assess whether other credentials in the same artifacts need rotation.

No credential value was retained in this report. No credential rotation, environment-variable change, deployment, or database modification was performed in this session.

### Vercel credential targets checked without decrypting values

The Vercel environment-variable inventory was read with decryption disabled. Database-related variable names observed:

- Frontend project: `DATABASE_URL` (production and preview) and `NEON_DB_URL` (production, preview, development).
- API project: `DATABASE_URL` (production and preview).

No environment-variable values were retrieved. After Neon credential rotation, update the matching values in all applicable environments and verify the API and frontend deployment configurations before releasing.

### Exposure scope confirmed

The host embedded in that script matches a compute endpoint on the configured production Neon project and the production branch `br-withered-butterfly-b4wtuo78`. This is not merely an unrelated sample database URL. Password rotation is therefore urgent. It has not been performed because the frontend has multiple database URL variables across production, preview, and development, and a safe cutover requires preserving each environment's intended branch/endpoint mapping before invalidating the current credential. Do not reset the role password as an isolated step.

### Database role impact assessment — read-only

A read-only catalog query confirmed the exposed role is `neondb_owner`. It has `CREATEDB`, `CREATEROLE`, and `BYPASSRLS` privileges, memberships including `neon_superuser`, `neon_auth`, `aass_api`, and `aass_app`, and owns 419 non-system objects. Treat this as a high-impact credential exposure, not a routine application-password leak.

The existing application roles `aass_api` and `aass_app` are distinct, non-superuser roles without `CREATEDB`, `CREATEROLE`, or `BYPASSRLS`; the read-only catalog query found 0 and 12 owned objects respectively. This suggests a safer long-term runtime-role separation is possible, but their exact Vercel variable mappings and required grants still need verification before switching either application.

### Current production HTTP checks — 2026-11-17

- Frontend root: HTTP 200; title `AASS — Automated Advance School System`.
- Frontend `/admin`: HTTP 200; redirects unauthenticated users to the sign-in page.
- Frontend source, environment-file, and source-archive paths tested: HTTP 403.
- API `/.env` and `/src/main.ts`: HTTP 403.
- API root and guessed health paths return 404; these are not treated as service-health proof because the API's actual health route has not yet been identified.

All catalog queries and HTTP checks were read-only. No password reset, role modification, environment-variable change, deployment, or application data change was performed.

### Correction: actual API health routes discovered — 2026-11-17

The API source configures the global prefix `v1`. The correct health routes are therefore:

- `GET /v1/health`: HTTP 200, `status=ok`, `db=up`.
- `GET /v1/health/deep`: HTTP 200, `status=ok`, `db=up`, RLS armed with 68 policies, required index checks passing.

The earlier checks against `/health` and `/api/health` were incorrect guesses and returned 404; they are superseded by these confirmed endpoints.

### Updated runtime error window

A fresh runtime-error query on 2026-11-17 found no error groups in the latest one-hour window for either Vercel project. The 24-hour frontend window still contains the historical 63 duplicate gateway-reference failures and 7 missing OR-number failures (last observed 2026-11-16), plus 65 SSL-mode warnings. The API project has no runtime error groups in the 24-hour window. This does not prove the payment defects are fixed; it means they were not observed again in the latest one-hour window.

### Source reconciliation and regression gate — 2026-11-17

The recovered workspace is not the source of the currently deployed payment handlers. Its web app contains only the finance and parent payment pages plus a shared API client; it does not contain the Next.js route handlers that produced the production errors at `/api/payments/webhook` and `/api/payments/intent`. Its API finance module also differs from the currently deployed API bundle, which includes a separate gateway controller/service. The recovered workspace therefore cannot safely be used to patch or replace those live handlers. Do not cherry-pick or deploy this older recovered application over production.

The recovered workspace's Prisma `Payment.orNumber` field is non-nullable and unique. Production's failed intent writes confirm that the live handler attempted to create payment rows with a null OR number. The correct fix must be made in the exact deployed intent handler and must preserve the accounting rule that an official receipt is assigned only at the correct payment lifecycle stage; do not make the database column nullable as a shortcut.

The recovered workspace's Vercel ignore rules were rechecked at root, web, and API levels. They exclude local `.env` files, archives, source maps, dependency directories, analysis artifacts, local databases, credential CSVs, and the known exposed maintenance script. A local `apps/api/.env` file exists in the isolated workspace (206 bytes); its contents were not read or copied, and the ignore rules exclude it from deployment input.

Regression checks on the isolated workspace:

- Jest: 25 suites passed, 400 tests passed.
- Workspace TypeScript checks: passed.
- These checks apply only to the recovered workspace, not to the unrecovered live payment handlers.

### Exact remaining release blockers

1. Obtain or recover the exact source revision/artifacts for the live Next.js payment webhook and intent routes and compare them with the deployed bundle.
2. Verify the frontend and API database environment mappings to branch and role without exposing secret values. The frontend has shared production/preview variables, while the API has separate production and preview entries; role/branch mapping cannot be inferred from variable names alone.
3. Coordinate credential rotation and least-privilege runtime-role adoption after mappings and required grants are proven.
4. Add deterministic tests for webhook replay/idempotency, gateway-reference collisions, pending-to-settled transitions, OR-number allocation, concurrent receipt allocation, and rollback behavior.
5. Validate in preview against an isolated database, then perform a reviewed production release.

No live handler was modified, no secret value was read, and no production environment, role, schema, data, or deployment was changed during this pass.
