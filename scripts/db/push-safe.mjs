import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const apiDir = resolve(root, 'apps/api');
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SCHEMA_PUSH !== 'true') {
  console.error('Blocked: prisma db push is disabled in production. Use a reviewed migration on a Neon branch first.');
  process.exit(1);
}

// Schema DDL must use the dedicated migration principal. DATABASE_URL remains
// the application runtime identity; the API never needs the migration URL.
const migrationUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!migrationUrl) {
  console.error('Set MIGRATION_DATABASE_URL for schema changes (or DATABASE_URL for a legacy local setup).');
  process.exit(1);
}
const childEnv = { ...process.env, DATABASE_URL: migrationUrl };
delete childEnv.MIGRATION_DATABASE_URL;
const result = spawnSync('npx', ['--no-install', 'prisma', 'db', 'push'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: childEnv,
});
process.exit(result.status ?? 1);
