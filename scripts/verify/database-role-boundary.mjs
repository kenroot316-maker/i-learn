#!/usr/bin/env node
/**
 * Database identity boundary: the migration role owns schema objects, while
 * the API runtime login is a non-owner with DML only and cannot change RLS.
 * Reads catalog metadata and executes expected-denial statements only. It
 * does not read student rows or mutate application data.
 */
import pg from 'pg';

const { Pool } = pg;
const databaseUrl = new URL(process.env.DATABASE_URL ?? '');
if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)) {
  throw new Error('DATABASE_URL must point to the disposable PostgreSQL validation database.');
}

function config(url) {
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    max: 4,
  };
}

const admin = new Pool(config(databaseUrl));
const appUrl = new URL(databaseUrl.toString());
appUrl.username = process.env.APP_DB_USER ?? 'aass_app';
appUrl.password = process.env.APP_DB_PASSWORD ?? 'aass_app_pw';
const app = new Pool(config(appUrl));

let passed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function expectDenied(name, statement) {
  try {
    await app.query(statement);
    check(name, false, 'statement unexpectedly succeeded');
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : 'unknown';
    check(name, code === '42501', `expected SQLSTATE 42501, received ${code}`);
  }
}

async function main() {
  const roles = await admin.query(`
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication,
           rolbypassrls, rolinherit, rolcanlogin
    FROM pg_catalog.pg_roles
    WHERE rolname = ANY($1::text[])
  `, [['aass_migrator', 'aass_app']]);
  const byName = new Map(roles.rows.map((row) => [row.rolname, row]));
  const migrator = byName.get('aass_migrator');
  const runtime = byName.get('aass_app');
  check('migration and runtime roles both exist', Boolean(migrator && runtime));
  check('migration role is a login without superuser/createdb/createrole/BYPASSRLS',
    Boolean(migrator && migrator.rolcanlogin && !migrator.rolsuper &&
      !migrator.rolcreatedb && !migrator.rolcreaterole &&
      !migrator.rolreplication && !migrator.rolbypassrls && !migrator.rolinherit),
    JSON.stringify(migrator ?? null));
  check('runtime role is a login without superuser/createdb/createrole/BYPASSRLS',
    Boolean(runtime && runtime.rolcanlogin && !runtime.rolsuper &&
      !runtime.rolcreatedb && !runtime.rolcreaterole &&
      !runtime.rolreplication && !runtime.rolbypassrls && !runtime.rolinherit),
    JSON.stringify(runtime ?? null));

  const owners = await admin.query(`
    SELECT
      (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS database_owner,
      (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'public') AS schema_owner,
      (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'app') AS helper_schema_owner
  `);
  check('migration role owns the database and public schema',
    owners.rows[0]?.database_owner === 'aass_migrator' &&
      owners.rows[0]?.schema_owner === 'aass_migrator',
    JSON.stringify(owners.rows[0]));
  check('migration role owns the transfer helper schema',
    owners.rows[0]?.helper_schema_owner === 'aass_migrator',
    JSON.stringify(owners.rows[0]));

  const tables = await admin.query(`
    SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
           c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relname = ANY($1::text[])
  `, [['Student', 'Enrollment', 'Section', 'StudentTransfer']]);
  const tableMap = new Map(tables.rows.map((row) => [row.relname, row]));
  for (const name of ['Student', 'Enrollment', 'Section', 'StudentTransfer']) {
    const row = tableMap.get(name);
    check(`${name} is migration-owned and forced through RLS`,
      Boolean(row && row.owner === 'aass_migrator' && row.rls_enabled && row.rls_forced),
      JSON.stringify(row ?? null));
  }

  const grants = await admin.query(`
    SELECT
      has_schema_privilege('aass_app', 'public', 'USAGE') AS schema_usage,
      has_schema_privilege('aass_app', 'public', 'CREATE') AS schema_create,
      has_schema_privilege('aass_app', 'app', 'CREATE') AS helper_schema_create,
      has_table_privilege('aass_app', 'public."Student"', 'SELECT') AS can_select,
      has_table_privilege('aass_app', 'public."Student"', 'INSERT') AS can_insert,
      has_table_privilege('aass_app', 'public."Student"', 'UPDATE') AS can_update,
      has_table_privilege('aass_app', 'public."Student"', 'DELETE') AS can_delete,
      has_table_privilege('aass_app', 'public."Student"', 'TRUNCATE') AS can_truncate,
      pg_has_role('aass_app', 'aass_migrator', 'MEMBER') AS migrator_membership
  `);
  const grant = grants.rows[0];
  check('runtime has schema usage but no schema CREATE',
    grant.schema_usage && !grant.schema_create, JSON.stringify(grant));
  check('runtime cannot create transfer helper schema functions',
    !grant.helper_schema_create, JSON.stringify(grant));
  check('runtime has row-level DML on Student but no TRUNCATE',
    grant.can_select && grant.can_insert && grant.can_update &&
      grant.can_delete && !grant.can_truncate, JSON.stringify(grant));
  check('runtime is not a member of the migration role',
    !grant.migrator_membership, JSON.stringify(grant));

  const identity = await app.query('SELECT current_user AS role, session_user AS session_role');
  check('API login connects as aass_app',
    identity.rows[0]?.role === 'aass_app' && identity.rows[0]?.session_role === 'aass_app',
    JSON.stringify(identity.rows[0]));

  await expectDenied('runtime cannot SET ROLE aass_migrator', 'SET ROLE aass_migrator');
  await expectDenied('runtime cannot create schema objects',
    'CREATE TABLE public.__runtime_ddl_probe (id integer)');
  await expectDenied('runtime cannot alter Student columns',
    'ALTER TABLE public."Student" ADD COLUMN "__runtime_ddl_probe" boolean');
  await expectDenied('runtime cannot disable Student RLS',
    'ALTER TABLE public."Student" DISABLE ROW LEVEL SECURITY');
  await expectDenied('runtime cannot create Student RLS policies',
    'CREATE POLICY __runtime_policy_probe ON public."Student" USING (true)');
  await expectDenied('runtime cannot drop Student RLS policies',
    'DROP POLICY IF EXISTS "Student_tenant_isolation" ON public."Student"');
  await expectDenied('runtime cannot disable Student triggers',
    'ALTER TABLE public."Student" DISABLE TRIGGER ALL');
  await expectDenied('runtime cannot truncate student records',
    'TRUNCATE TABLE public."Student"');
}

try {
  await main();
} catch (error) {
  failures.push({
    name: 'fatal database role boundary matrix error',
    detail: error instanceof Error ? error.message : String(error),
  });
  console.error(error);
} finally {
  await Promise.all([admin.end(), app.end()]);
}
console.log(`\nDatabase role boundary: ${passed} passed, ${failures.length} failed.`);
if (failures.length) {
  for (const failure of failures) console.error(`  - ${failure.name}: ${failure.detail}`);
  process.exitCode = 1;
}
