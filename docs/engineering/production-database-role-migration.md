# Production database-role migration compatibility

## Why this runbook exists

Production Neon is not the disposable CI database used by PR #53. The
production database is named \`i_learn\`; its existing identities include
\`i_learn_owner\` and \`i_learn_app\`. Do not rename or replace the runtime
identity merely because CI uses \`aass_app\`.

The read-only catalog audit found:
- \`i_learn_owner\` owns current public application objects and has
  \`CREATEDB\`, \`CREATEROLE\`, \`REPLICATION\`, and \`BYPASSRLS\`;
- \`i_learn_app\` is a login without superuser, role-creation, database-creation,
  or RLS-bypass privileges;
- 48 public RLS policies and 48 forced-RLS tables were present;
- neither \`aass_app\` nor \`aass_migrator\` existed;
- the transfer schema was not yet present on production.

Therefore the local CI role names and ownership assumptions cannot be copied
directly into production. This runbook does not execute a production migration.

## 1. Repeat the read-only preflight

Run \`scripts/db/production-role-preflight.sql\` against the intended Neon
branch. It contains SELECT statements only. Save the output and compare it
with the expected catalog before any migration is drafted.

Do not run \`prisma db push\`, \`db:seed\`, \`REASSIGN OWNED\`, \`ALTER OWNER\`,
\`DROP ROLE\`, or role-attribute changes against production as part of this
preflight.

## 2. Preserve the existing runtime identity

The production catalog contains an existing login named \`i_learn_app\`.
Keep that login and its connection string intact through the migration.
Do not assume production uses the CI-only \`aass_app\` credential, and do not
rotate Vercel environment variables as part of PR #53.

A future dedicated migration login must be provisioned only after the current
Vercel environment and role grants are independently verified. The migration
login name is intentionally not prescribed until a migration has been
rehearsed against a disposable clone.

## 3. Required rehearsal before production approval

A separate migration proposal must:
1. Start from a fresh Neon branch cloned from production.
2. Preserve all current table data, constraints, indexes, triggers, RLS
   policies, and forced-RLS flags.
3. Preserve \`i_learn_app\` as the runtime login and verify DML privileges on
   every application table and sequence.
4. Introduce a dedicated non-superuser, non-\`BYPASSRLS\` migration identity.
5. Transfer only explicitly inventoried application-object ownership; do not
   use broad ownership changes without a complete object inventory.
6. Set default privileges for objects created by the migration identity so
   \`i_learn_app\` receives only required DML/sequence privileges.
7. Verify the API can connect as \`i_learn_app\`, and cannot create schema
   objects, alter tables, change RLS, disable triggers, truncate, or assume
   the migration identity.
8. Re-run transfer and 11-role authorization checks against the cloned
   database after the transfer schema is introduced.

A rehearsal is not production approval. Final SQL, exact role grants, rollback
strategy, and Vercel connection behavior require separate review.

## 4. Stop conditions

Stop without changing production if database/schema owner, runtime role,
object-owner counts, table counts, policy count, FORCE RLS count, grants,
role memberships, or Neon branch identity differ from the recorded preflight.
Never use the production owner login as the API runtime identity.
