#!/usr/bin/env node
/**
 * Disposable-PostgreSQL assertion for the migration/runtime identity boundary.
 * DATABASE_URL is the local CI bootstrap/admin connection; MIGRATION_DATABASE_URL
 * must be the dedicated migration role; APP_DB_USER/PASSWORD identify the API role.
 * Never point this verifier at production.
 */
import pg from 'pg';
import { assertSafeMigrationIdentity } from '../db/migration-identity-guard.mjs';

const { Pool } = pg;
const adminUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!adminUrl || !migrationUrl) {
  throw new Error('DATABASE_URL and MIGRATION_DATABASE_URL are required for disposable database verification.');
}
const adminPoolUrl = new URL(adminUrl);
adminPoolUrl.searchParams.delete('schema');
const migrationPoolUrl = new URL(migrationUrl);
migrationPoolUrl.searchParams.delete('schema');
const admin = new Pool({ connectionString: adminPoolUrl.toString(), max: 2 });
const migrator = new Pool({ connectionString: migrationPoolUrl.toString(), max: 1 });
const appUrl = new URL(migrationPoolUrl.toString());
appUrl.username = encodeURIComponent(process.env.APP_DB_USER || 'aass_app');
appUrl.password = encodeURIComponent(process.env.APP_DB_PASSWORD || '');
const app = new Pool({ connectionString: appUrl.toString(), max: 2 });
let passed = 0;
const failures = [];

const migrationRole = process.env.MIGRATION_DB_USER || 'aass_migrator';
const appRole = process.env.APP_DB_USER || 'aass_app';

function quoteIdentifier(value) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}

async function expectGuardRefusesMembership(name) {
  const client = await migrator.connect();
  let reason = '';
  try {
    try {
      await assertSafeMigrationIdentity(client);
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    check(name, reason.includes('role memberships'), reason || 'guard unexpectedly accepted the membership');
  } finally {
    client.release();
  }
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log('  PASS  ' + name);
  } else {
    failures.push({ name, detail });
    console.error('  FAIL  ' + name + (detail ? ' — ' + detail : ''));
  }
}

async function expectDenied(name, sql) {
  try {
    await app.query(sql);
    check(name, false, 'statement unexpectedly succeeded');
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown';
    check(name, code === '42501', 'expected SQLSTATE 42501, got ' + code);
  }
}

try {
  const migrationClient = await migrator.connect();
  try {
    const result = await assertSafeMigrationIdentity(migrationClient);
    check('migration identity preflight passed', result.migrationRole === (process.env.MIGRATION_DB_USER || 'aass_migrator'));
  } catch (error) {
    check('migration identity preflight passed', false, error instanceof Error ? error.message : String(error));
  } finally {
    migrationClient.release();
  }

  const roles = await admin.query(`
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin, rolinherit
    FROM pg_roles WHERE rolname = ANY($1::text[])
  `, [[migrationRole, appRole]]);
  const roleMap = new Map(roles.rows.map((row) => [row.rolname, row]));
  const migration = roleMap.get(migrationRole);
  const runtime = roleMap.get(appRole);
  check('separate migration and runtime logins exist', Boolean(migration && runtime));
  check('both roles are non-superuser, non-createdb, non-createrole, non-replication and NOBYPASSRLS',
    Boolean(migration && runtime && [migration, runtime].every((role) =>
      role.rolcanlogin && !role.rolsuper && !role.rolcreatedb && !role.rolcreaterole &&
      !role.rolreplication && !role.rolbypassrls && !role.rolinherit)));

  const roleMemberships = await admin.query(`
    SELECT member_record.rolname AS member_role, granted_record.rolname AS granted_role
    FROM pg_auth_members membership
    JOIN pg_roles member_record ON member_record.oid = membership.member
    JOIN pg_roles granted_record ON granted_record.oid = membership.roleid
    WHERE member_record.rolname = ANY($1::text[])
       OR granted_record.rolname = ANY($1::text[])
    ORDER BY member_role, granted_role
  `, [[migrationRole, appRole]]);
  check('migration and runtime logins have no inbound or outbound role memberships',
    roleMemberships.rows.length === 0, JSON.stringify(roleMemberships.rows));

  const owner = await admin.query(`
    SELECT pg_get_userbyid(nspowner) AS owner
    FROM pg_namespace WHERE nspname = 'public'
  `);
  check('migration role owns public schema', owner.rows[0]?.owner === (process.env.MIGRATION_DB_USER || 'aass_migrator'));

  const appIdentity = await app.query('SELECT current_user AS role, session_user AS session_role');
  check('API connection uses only runtime identity',
    appIdentity.rows[0]?.role === (process.env.APP_DB_USER || 'aass_app') &&
    appIdentity.rows[0]?.session_role === (process.env.APP_DB_USER || 'aass_app'));

  const rls = await admin.query(`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
           pg_get_userbyid(c.relowner) AS owner
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
  `, [['Student', 'Enrollment', 'Section']]);
  const rlsMap = new Map(rls.rows.map((row) => [row.relname, row]));
  for (const table of ['Student', 'Enrollment', 'Section']) {
    const row = rlsMap.get(table);
    check(table + ' is migration-owned and forced through RLS',
      Boolean(row && row.owner === (process.env.MIGRATION_DB_USER || 'aass_migrator') &&
        row.relrowsecurity && row.relforcerowsecurity), JSON.stringify(row ?? null));
  }

  const appGrants = await admin.query(`
    SELECT has_database_privilege($1, current_database(), 'CREATE') AS database_create,
           has_schema_privilege($1, 'public', 'USAGE') AS schema_usage,
           has_schema_privilege($1, 'public', 'CREATE') AS schema_create,
           has_table_privilege($1, 'public."Student"', 'SELECT') AS can_select,
           has_table_privilege($1, 'public."Student"', 'INSERT') AS can_insert,
           has_table_privilege($1, 'public."Student"', 'UPDATE') AS can_update,
           has_table_privilege($1, 'public."Student"', 'DELETE') AS can_delete,
           has_table_privilege($1, 'public."Student"', 'TRUNCATE') AS can_truncate,
           has_table_privilege($1, 'public."Student"', 'REFERENCES') AS can_references,
           has_table_privilege($1, 'public."Student"', 'TRIGGER') AS can_trigger,
           has_table_privilege($1, 'public."Student"', 'MAINTAIN') AS can_maintain,
           pg_has_role($1, $2, 'MEMBER') AS migrator_membership
  `, [process.env.APP_DB_USER || 'aass_app', process.env.MIGRATION_DB_USER || 'aass_migrator']);
  const grants = appGrants.rows[0];
  check('runtime has schema usage but no database-level or public-schema CREATE',
    grants.schema_usage && !grants.database_create && !grants.schema_create, JSON.stringify(grants));
  check('runtime has Student DML but no TRUNCATE, REFERENCES, TRIGGER or MAINTAIN',
    grants.can_select && grants.can_insert && grants.can_update && grants.can_delete &&
      !grants.can_truncate && !grants.can_references && !grants.can_trigger && !grants.can_maintain,
    JSON.stringify(grants));
  check('runtime is not a member of migration role', !grants.migrator_membership, JSON.stringify(grants));

  await app.query('SELECT id FROM public."Student" LIMIT 0');
  check('runtime can execute a read query against Student', true);
  await expectDenied('runtime cannot SET ROLE migration identity', 'SET ROLE ' + migrationRole);

  const probeOwner = '"aass_probe_owner"';
  const probeMember = '"aass_probe_member"';
  const appRoleIdentifier = quoteIdentifier(appRole);
  const migrationRoleIdentifier = quoteIdentifier(migrationRole);

  // NOINHERIT does not block SET ROLE when the membership has SET TRUE.
  // This owner-role grant is created only in the disposable CI database.
  await admin.query('CREATE ROLE ' + probeOwner + ' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT');
  try {
    await admin.query('GRANT CREATE ON SCHEMA public TO ' + probeOwner);
    await admin.query('GRANT ' + probeOwner + ' TO ' + appRoleIdentifier + ' WITH INHERIT FALSE, SET TRUE');

    const probeClient = await app.connect();
    try {
      await probeClient.query('SET ROLE ' + probeOwner);
      const switched = await probeClient.query(
        "SELECT current_user AS current_role, session_user AS session_role, " +
        "has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public",
      );
      check('NOINHERIT runtime login can still SET ROLE when third-party membership grants SET',
        switched.rows[0]?.current_role === 'aass_probe_owner' &&
        switched.rows[0]?.session_role === appRole &&
        switched.rows[0]?.can_create_public === true,
        JSON.stringify(switched.rows[0] ?? null));
    } catch (error) {
      check('NOINHERIT runtime login can still SET ROLE when third-party membership grants SET',
        false, error instanceof Error ? error.message : String(error));
    } finally {
      await probeClient.query('RESET ROLE').catch(() => undefined);
      probeClient.release();
    }

    await expectGuardRefusesMembership(
      'migration guard rejects runtime SET-role membership in a third-party owner role',
    );
  } finally {
    await admin.query('REVOKE ' + probeOwner + ' FROM ' + appRoleIdentifier).catch(() => undefined);
    await admin.query('REVOKE CREATE ON SCHEMA public FROM ' + probeOwner).catch(() => undefined);
    await admin.query('DROP ROLE IF EXISTS ' + probeOwner).catch(() => undefined);
  }

  await admin.query('CREATE ROLE ' + probeMember + ' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT');
  try {
    await admin.query('GRANT ' + migrationRoleIdentifier + ' TO ' + probeMember + ' WITH INHERIT FALSE, SET TRUE');
    await expectGuardRefusesMembership(
      'migration guard rejects another role granted SET-role membership in migration identity',
    );
  } finally {
    await admin.query('REVOKE ' + migrationRoleIdentifier + ' FROM ' + probeMember).catch(() => undefined);
    await admin.query('DROP ROLE IF EXISTS ' + probeMember).catch(() => undefined);
  }

  const restoredGuard = await migrator.connect();
  try {
    const result = await assertSafeMigrationIdentity(restoredGuard);
    check('migration guard passes after disposable membership probes are cleaned up',
      result.migrationRole === migrationRole);
  } finally {
    restoredGuard.release();
  }
  await expectDenied('runtime cannot create another schema in the database', 'CREATE SCHEMA __runtime_schema_ddl_probe');
  await admin.query('DROP SCHEMA IF EXISTS __runtime_schema_ddl_probe CASCADE').catch(() => undefined);
  await expectDenied('runtime cannot create public schema objects', 'CREATE TABLE public.__runtime_ddl_probe (id integer)');
  await expectDenied('runtime cannot alter Student columns', 'ALTER TABLE public."Student" ADD COLUMN "__runtime_ddl_probe" boolean');
  await expectDenied('runtime cannot disable Student RLS', 'ALTER TABLE public."Student" DISABLE ROW LEVEL SECURITY');
  await expectDenied('runtime cannot create Student RLS policies', 'CREATE POLICY __runtime_policy_probe ON public."Student" USING (true)');
  await expectDenied('runtime cannot disable Student triggers', 'ALTER TABLE public."Student" DISABLE TRIGGER ALL');
  await expectDenied('runtime cannot truncate Student', 'TRUNCATE TABLE public."Student"');
} catch (error) {
  failures.push({ name: 'fatal database role boundary matrix error', detail: error instanceof Error ? error.message : String(error) });
  console.error(error);
} finally {
  await Promise.all([admin.end(), migrator.end(), app.end()]);
}
console.log('\nDatabase role boundary: ' + passed + ' passed, ' + failures.length + ' failed.');
if (failures.length) {
  for (const failure of failures) console.error('  - ' + failure.name + ': ' + failure.detail);
  process.exitCode = 1;
}
