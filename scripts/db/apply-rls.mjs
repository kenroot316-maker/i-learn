#!/usr/bin/env node
/**
 * Apply tenant RLS policies and partial unique indexes as a verified migration
 * role. A direct MIGRATION_DATABASE_URL is mandatory; DATABASE_URL belongs to
 * the API runtime role and is never used as a schema-privileged fallback.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertSafeMigrationIdentity } from './migration-identity-guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = [
  path.join(root, 'scripts', 'db', '001-rls.sql'),
  path.join(root, 'scripts', 'db', '002-indexes.sql'),
];
const dryRun = process.argv.includes('--dry-run');
if (process.argv.includes('-h') || process.argv.includes('--help')) {
  console.log('usage: MIGRATION_DATABASE_URL=<direct-url> node scripts/db/apply-rls.mjs [--dry-run]');
  console.log('Runs 001-rls.sql then 002-indexes.sql using a verified migration role.');
  process.exit(0);
}
for (const file of files) {
  if (!existsSync(file)) {
    console.error('apply-rls: missing ' + file);
    process.exit(1);
  }
}
const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!migrationUrl) {
  console.error('apply-rls: MIGRATION_DATABASE_URL is required; DATABASE_URL is runtime-only.');
  process.exit(1);
}
let url;
try {
  url = new URL(migrationUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('unsupported protocol');
} catch {
  console.error('apply-rls: MIGRATION_DATABASE_URL must be a valid PostgreSQL URL.');
  process.exit(1);
}
if (url.hostname.includes('-pooler.')) {
  console.error('apply-rls: a direct database endpoint is required, not a pooler hostname.');
  process.exit(1);
}

function summarize(file) {
  const content = readFileSync(file, 'utf8');
  const count = (expression) => (content.match(expression) ?? []).length;
  return [
    path.relative(root, file) + ' — ' + statSync(file).size + ' bytes, ' + content.split('\n').length + ' lines',
    '  CREATE POLICY statements: ' + count(/CREATE POLICY/gi),
    '  ENABLE/FORCE RLS statements: ' + count(/ENABLE ROW LEVEL SECURITY|FORCE ROW LEVEL SECURITY/gi),
    '  CREATE INDEX statements: ' + count(/CREATE (UNIQUE )?INDEX/gi),
    '  DO blocks: ' + count(/DO \$\$/gi),
  ].join('\n');
}
if (dryRun) {
  console.log('apply-rls: DRY RUN — no database connection or SQL execution.');
  console.log('target: ' + url.hostname + '/' + decodeURIComponent(url.pathname.replace(/^\//, '')) + ' as ' + decodeURIComponent(url.username));
  for (const file of files) console.log('\n' + summarize(file));
  process.exit(0);
}

const poolUrl = new URL(migrationUrl);
poolUrl.searchParams.delete('schema');
const pool = new Pool({ connectionString: poolUrl.toString(), max: 1 });
try {
  const client = await pool.connect();
  try {
    const result = await assertSafeMigrationIdentity(client);
    console.log('apply-rls: verified migration identity ' + result.migrationRole);
  } finally {
    client.release();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  await pool.end();
}

function findPsql() {
  if (process.env.PSQL_BIN && existsSync(process.env.PSQL_BIN)) return process.env.PSQL_BIN;
  const probe = spawnSync('psql', ['--version'], { stdio: 'ignore' });
  if (probe.status === 0) return 'psql';
  const candidates = process.platform === 'win32'
    ? ['C:/Program Files/PostgreSQL/16/bin/psql.exe', 'C:/Program Files/PostgreSQL/17/bin/psql.exe']
    : ['/usr/lib/postgresql/16/bin/psql', '/usr/lib/postgresql/17/bin/psql', '/usr/local/bin/psql'];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}
const psql = findPsql();
if (!psql) {
  console.error('apply-rls: psql was not found. Install the PostgreSQL client or set PSQL_BIN.');
  process.exit(1);
}
const psqlEnv = { ...process.env };
delete psqlEnv.MIGRATION_DATABASE_URL;
psqlEnv.PGHOST = url.hostname;
psqlEnv.PGPORT = url.port || '5432';
psqlEnv.PGUSER = decodeURIComponent(url.username);
psqlEnv.PGPASSWORD = decodeURIComponent(url.password);
psqlEnv.PGDATABASE = decodeURIComponent(url.pathname.replace(/^\//, ''));
if (url.searchParams.get('sslmode')) psqlEnv.PGSSLMODE = url.searchParams.get('sslmode');
const args = ['-v', 'ON_ERROR_STOP=1'];
for (const file of files) {
  const result = spawnSync(psql, [...args, '-f', file], { stdio: 'inherit', env: psqlEnv });
  if (result.error || result.status !== 0) {
    console.error('apply-rls: FAILED on ' + file);
    process.exit(result.status ?? 1);
  }
}
console.log('apply-rls: RLS policies and partial indexes applied successfully.');
