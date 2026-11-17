import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const apiDir = resolve(root, 'apps/api');
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SCHEMA_PUSH !== 'true') {
  console.error('Blocked: prisma db push is disabled in production. Use a reviewed migration on a Neon branch first.');
  process.exit(1);
}
const result = spawnSync('npx', ['--no-install', 'prisma', 'db', 'push'], { cwd: apiDir, stdio: 'inherit', env: process.env });
process.exit(result.status ?? 1);
