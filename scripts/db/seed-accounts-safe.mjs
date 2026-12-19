import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Wrapper for the test-account matrix seed (prisma/seed-test-accounts.ts).
// Same discipline as seed-safe.mjs: demo accounts must never reach a
// production database, so the guard lives here AND in the seed itself.
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const apiDir = resolve(root, 'apps/api');
if (process.env.NODE_ENV === 'production') {
  console.error('Blocked: demo seed data must never be written to production.');
  process.exit(1);
}
const result = spawnSync('npx', ['--no-install', 'ts-node', 'prisma/seed-test-accounts.ts'], {
  cwd: apiDir,
  stdio: 'inherit',
  env: process.env,
});
process.exit(result.status ?? 1);
