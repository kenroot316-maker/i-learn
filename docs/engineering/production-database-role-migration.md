# Production database-role separation: preflight and rehearsal

## Status

**Release status: BLOCKED until a separately approved production migration plan is rehearsed.**

This runbook supports the migration/runtime role separation in code. It does not authorize production DDL, role creation, ownership changes, grants, Vercel environment edits, data backfill, or deployment.

## Identity model

- The API receives only the pooled runtime DATABASE_URL.
- The migration connection must authenticate directly as its migration login (`session_user = current_user`); a session that has used `SET ROLE` is refused.
- Local Docker and disposable CI use a dedicated non-superuser, non-CREATEDB, non-CREATEROLE, non-REPLICATION, NOBYPASSRLS migration login named aass_migrator.
- The runtime login (aass_app locally or the existing i_learn_app in production) is non-owner and NOINHERIT, has required DML/sequence privileges only, has no database-level CREATE (which can create additional schemas), no public-schema CREATE, and no extra table privileges (TRUNCATE, REFERENCES, TRIGGER or MAINTAIN), and has no inbound or outbound role membership with any other role.
- Migration operations use a direct MIGRATION_DATABASE_URL and pass the read-only identity guard before schema push, seed, or RLS/index DDL.
- Do not put MIGRATION_DATABASE_URL or a migration credential in Vercel runtime environment variables.

## Existing database safety

The Docker initialization SQL runs only when PostgreSQL creates a new data volume. It does not migrate an existing Docker volume. Do not delete a volume to force initialization.

The production Neon database is not a disposable CI database. Keep the current i_learn_app runtime login and its connection string intact during assessment. Do not rename or replace i_learn_owner based on the names used in CI. A historical catalog audit reported privileged attributes on i_learn_owner; repeat the read-only catalog inspection before relying on that snapshot.

Never run Prisma db push, db seed, apply-rls, ALTER OWNER, REASSIGN OWNED, DROP ROLE, GRANT, or role-attribute changes against production as part of this PR.

## Read-only preflight

1. Create a disposable Neon branch cloned from the production branch using the provider's branch-copy feature.
2. Connect to the clone with a read-only identity and execute scripts/db/production-role-preflight.sql.
3. Save the query output securely. It reports role attributes, object ownership, RLS flags/policies and runtime grants; it does not select secrets or application row contents.
4. Compare the observed database/schema owner, role attributes, object counts, table counts, policy count, forced-RLS count and grants with the current production baseline.
5. Stop if the target branch identity or any catalog counts are unexpected. Do not proceed against production.

## Clone-only migration rehearsal

A future migration proposal must:

1. Preserve the existing i_learn_app runtime login and verify its current table/sequence DML needs.
2. Provision a new dedicated migration login only on the disposable clone. It must be non-superuser, non-CREATEDB, non-CREATEROLE, non-REPLICATION, NOBYPASSRLS and NOINHERIT.
3. Transfer ownership only for an enumerated set of application schema objects. Do not use broad ownership reassignment until tables, sequences, views, routines, enum/domain types and schemas have been inventoried.
4. Ensure runtime is NOINHERIT, has no CREATE privilege on the current database (so it cannot create alternate schemas), has USAGE but no CREATE on public, has required DML and sequence access only, no TRUNCATE/REFERENCES/TRIGGER/MAINTAIN or object ownership, and no inbound or outbound membership with any role. The migration login must have no inbound or outbound role membership either.
5. Set default privileges for objects created by the migration identity so the runtime role receives only required DML/sequence privileges.
6. Run the identity guard, RLS policy application, role-boundary verifier and complete existing feature/tenant suite against the clone.
7. Test API connectivity using only i_learn_app and migration commands using only the new migration login. Verify application startup, read/write paths, RLS and rollback.
8. Produce before/after catalog output, a list of ownership changes, tested rollback SQL, recovery point, and independent review.

A successful clone rehearsal is not production approval. The final DDL, ownership plan, grants, rollback, Vercel connection behavior, and release window still require explicit owner approval.

## Code validation in this PR

The workflow reuses the already-registered Linux/WSL self-hosted runner labelled sfc-laptop-backend (i-learn-wsl-laptop) and its verified PostgreSQL 17/npm caches. It does not re-register the runner or alter its service configuration. Runner-host integrity remains a separate release gate.

Disposable CI creates separate ephemeral aass_migrator and aass_app roles and runs:
- schema push and seed through the dedicated migration connection;
- RLS/index application through the same verified identity;
- a role-boundary verifier proving both logins have zero inbound/outbound memberships, the migration session authenticated directly, and the runtime account cannot SET ROLE into a third-party owner role, create another schema in the database, or alter objects, policies, RLS, triggers or data;
- the ordinary API/build and tenant feature suite against the runtime account.

The verifier is for disposable PostgreSQL only. It is not a production migration tool.

## Stop conditions

Stop and request review if:
- the migration connection has `session_user` different from `current_user`, or the migration/runtime identity has any inbound/outbound role membership;
- public schema or application objects are owned by a different unapproved identity;
- runtime can CREATE at database level or in public, owns objects, has TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, inherits privileges, has any role membership, or lacks required DML/sequence privileges;
- RLS enabled/forced/policy counts differ from the agreed baseline;
- any command would touch production instead of the disposable clone;
- secrets would be written to logs, artifacts, source control or a client-visible runtime environment.

No production schema, data, credentials, role ownership, Vercel settings, or deployments are modified by this code change.
