import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeMigrationIdentity } from './migration-identity-guard.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const apiDir = resolve(root, 'apps/api');
if (process.env.NODE_ENV === 'production') {
  console.error('Blocked: demo seed data must never be written to production.');
  process.exit(1);
}

const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!migrationUrl) {
  console.error('Blocked: set MIGRATION_DATABASE_URL to the direct, dedicated migration connection. DATABASE_URL is reserved for the API runtime role.');
  process.exit(1);
}
const parsed = new URL(migrationUrl);
if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || parsed.hostname.includes('-pooler.')) {
  console.error('Blocked: seeding requires a direct PostgreSQL migration connection.');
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
const result = spawnSync('npx', ['--no-install', 'ts-node', 'prisma/seed.ts'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: childEnv,
});
if (result.error) {
  console.error('Unable to start Prisma seed: ' + result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
