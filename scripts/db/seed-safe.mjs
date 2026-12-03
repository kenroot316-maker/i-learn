import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const apiDir = resolve(root, 'apps/api');
if (process.env.NODE_ENV === 'production') {
  console.error('Blocked: demo seed data must never be written to production.');
  process.exit(1);
}

// Seeding is an operator task, not an API runtime action. Prefer the separate
// migration principal so the app login does not regain schema ownership.
const migrationUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!migrationUrl) {
  console.error('Set MIGRATION_DATABASE_URL for seeding (or DATABASE_URL for a legacy local setup).');
  process.exit(1);
}
const childEnv = { ...process.env, DATABASE_URL: migrationUrl };
delete childEnv.MIGRATION_DATABASE_URL;
const result = spawnSync('npx', ['--no-install', 'ts-node', 'prisma/seed.ts'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: childEnv,
});
process.exit(result.status ?? 1);
