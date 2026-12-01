# Production deployment-input security findings (2026-12-01)

Read-only inspection of the READY production Vercel deployment `dpl_9jvnBNts4L8oe6E5oVmUqp3hSPRa` for project `sfc-csr` found the following paths in the uploaded source inventory:

- `src/.env`
- `src/analysis/test_credentials.json`
- `src/download/AASS_Demo_Credentials_2026-11-14.csv`
- `src/download/AASS_Demo_Credentials_2026-11-16.csv`
- `src/download/AASS_Team_Credential_Handout_2026-11-08.pdf`
- `src/scripts/db_payment_nullable.js`
- `src/scripts/live_neon_schema.prisma.bak`
- `src/db/custom.db`

The existing `docs/production-payment-incident.md` identifies `db_payment_nullable.js` as containing a hard-coded Neon credential for a high-privilege `neondb_owner` role. No sensitive file contents were opened or copied, and no environment-variable values were decrypted.

The deployment is a Vercel CLI upload rather than a Git-linked build. Its file tree is partial: 486 of 2,767 files were returned, so an unlisted path cannot be treated as absent. The separate `aass-api` deployment file-tree endpoint returned 404; no conclusion is made about its source files.

A read-only Vercel environment inventory (decrypt=false) confirmed the names/targets of frontend `DATABASE_URL`, `NEON_DB_URL`, `SESSION_SECRET`, `GATE_SECRET`, `PAYMENTS_WEBHOOK_SECRET` and API `DATABASE_URL`, `JWT_SECRET`, `CRON_SECRET`, `GATE_LICENSE_SECRET` variables. Vercel metadata returned the `readable-secret` security issue marker on some DB/JWT/session/gate secret entries. This is a platform metadata warning, not proof that a value was publicly disclosed. No values were retrieved or decoded; exact Neon branch/role mappings remain unverified. Current seven-day runtime-error queries found no payment-route error groups, but this does not resolve the historical webhook duplicate-reference and missing-OR incidents from 2026-11-16, which fall outside that window.

## Required release actions

1. Preserve the exact source archive/deployment evidence and establish the authoritative production source revision.
2. Rebuild deployment input from a clean allowlist. Exclude `.env*`, credentials, analysis files/logs, archives, handouts, local databases, schema backups and maintenance scripts.
3. Inspect both uploaded source and built output/function files; assert the above paths are absent. A 403 on an HTTP path is not sufficient proof that deployment input is clean.
4. Map every frontend/API production, preview and development database variable to intended Neon project, branch and role without printing values. Prepare a rollback-capable least-privilege cutover, then rotate the exposed credential as one coordinated, owner-approved operation.
5. Recover the exact live `/api/payments/webhook` and `/api/payments/intent` source. The recovered i-learn workspace is documented as not containing those production handlers; do not patch a substitute. Test duplicate/concurrent webhook delivery, replay safety, receipt-number allocation and rollback behavior against isolated data.
6. Deploy to preview and review before any production promotion.

## Safety boundary

No sensitive file contents or secret values were read. No Neon credentials, database roles, grants, production rows, project settings, environment variables, aliases or deployments were changed. No production deployment was created, promoted, rolled back or deleted.

**Assessment:** treat the legacy production project as blocked from a new production promotion until deployment input is clean and the payment/credential cutover is reviewed and approved.