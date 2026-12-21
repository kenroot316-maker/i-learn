import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeMigrationIdentity } from './migration-identity-guard.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const apiDir = resolve(root, 'apps/api');

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SCHEMA_PUSH !== 'true') {
  console.error('Blocked: prisma db push is disabled in production. Use an approved migration workflow on a disposable Neon branch first.');
  process.exit(1);
}

const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!migrationUrl) {
  console.error('Blocked: set MIGRATION_DATABASE_URL to the direct, dedicated migration connection. DATABASE_URL is reserved for the API runtime role.');
  process.exit(1);
}

const parsed = new URL(migrationUrl);
if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
  console.error('Blocked: MIGRATION_DATABASE_URL must be a PostgreSQL connection URL.');
  process.exit(1);
}
if (parsed.hostname.includes('-pooler.')) {
  console.error('Blocked: schema operations require a direct PostgreSQL connection, not a pooled endpoint.');
  process.exit(1);
}

const poolUrl = new URL(migrationUrl);
poolUrl.searchParams.delete('schema');
const pool = new Pool({ connectionString: poolUrl.toString(), max: 1 });
try {
  const client = await pool.connect();
  try {
    const result = await assertSafeMigrationIdentity(client);
    console.log('Migration identity preflight passed for role: ' + result.migrationRole);
  } finally {
    client.release();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
if (process.exitCode) process.exit(process.exitCode);

const childEnv = { ...process.env, DATABASE_URL: migrationUrl };
delete childEnv.MIGRATION_DATABASE_URL;
const result = spawnSync('npx', ['--no-install', 'prisma', 'db', 'push'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: childEnv,
});
if (result.error) {
  console.error('Unable to start Prisma db push: ' + result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
