#!/usr/bin/env node
/**
 * AASS local dev launcher (repo-root `npm run dev` / `bun run dev`).
 *
 * Why this exists:
 *  1. Some sandbox/cloud shells pre-export DATABASE_URL pointing at a file:/
 *     SQLite database (e.g. `file:./db/custom.db`). Prisma does NOT let .env
 *     override an existing process env var, so the API would silently connect
 *     to the wrong database. This launcher neutralizes only obviously-wrong
 *     `file:` URLs and falls back to the local docker/default Postgres URL.
 *     If you export a real postgres:// DATABASE_URL yourself, it is respected.
 *  2. Portable Postgres installs that live OUTSIDE a container/service manager
 *     (this sandbox uses /home/z/pg) have nothing that restarts them — the
 *     launcher probes port 5432 and starts the local cluster when needed. On
 *     machines that run `docker compose up postgres` this is a silent no-op.
 *  3. Builds @aass/shared first (same as the npm-workspaces chain did), then
 *     runs the API (port 4000) and the web app (port 3000) as one foreground
 *     process group with prefixed logs — replacing `concurrently`.
 *
 * Usage:  npm run dev   (or: bun run dev)
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const NPM = IS_WIN ? 'npm.cmd' : 'npm';

// ── 1. Neutralize a file: DATABASE_URL injected by the hosting shell ────────
const LOCAL_PG =
  'postgresql://aass_app:aass_app_pw@127.0.0.1:5432/aass?schema=public';
if (
  (!process.env.DATABASE_URL || process.env.DATABASE_URL.startsWith('file:')) &&
  !process.env.AASS_KEEP_INJECTED_DB_URL
) {
  process.env.DATABASE_URL = LOCAL_PG;
}

const env = { ...process.env };
if (!env.JWT_SECRET) env.JWT_SECRET = 'dev-secret-change-me';
if (!env.PAYMENTS_MOCK) env.PAYMENTS_MOCK = 'true';
if (!env.CORS_ORIGIN) env.CORS_ORIGIN = 'http://localhost:3000';

// ── 1b. Ensure the local Postgres is reachable before the API boots ─────────
// Repo machines run Postgres via `docker compose up postgres` and manage it
// themselves — for those this block is a no-op (the pg_ctl path won't exist).
// Portable-binaries installs (sandbox: /home/z/pg) are auto-started here so
// `bun run dev` always yields a working database.
function tcpOpen(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function ensureLocalPostgres() {
  if (!env.DATABASE_URL || !env.DATABASE_URL.includes('127.0.0.1:5432')) return;
  const pgCtl = '/home/z/pg/bin/pg_ctl';
  if (!existsSync(pgCtl)) return; // docker/managed install — nothing to do
  if (await tcpOpen('127.0.0.1', 5432)) return; // already up
  console.log('[dev] local Postgres (127.0.0.1:5432) is down — starting /home/z/pg…');
  const res = spawnSync(
    pgCtl,
    ['-D', '/home/z/pg/data', '-o', '-p 5432 -k /tmp', '-l', '/home/z/pg/pg.log', 'start'],
    { stdio: 'inherit', timeout: 30000 },
  );
  if (res.status !== 0) {
    console.error('[dev] WARNING: pg_ctl start failed — the API may boot without a database.');
  } else {
    console.log('[dev] local Postgres started.');
  }
}

// ── 2. Build @aass/shared once (fast; deterministic) ─────────────────────────
const build = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-shared.js')], {
  stdio: 'inherit',
  env,
});
if (build.status !== 0) {
  console.error('[dev] @aass/shared build failed — aborting.');
  process.exit(build.status ?? 1);
}

// ── 3. Run API + WEB, prefixed, in one process group ─────────────────────────
const procs = [];
let shuttingDown = false;

function run(name, cwd, args) {
  const child = spawn(NPM, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: IS_WIN,
  });
  const tag = `[${name}] `;
  const pipe = (stream) =>
    stream.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n')) {
        if (line.trim()) process.stdout.write(`${tag}${line}\n`);
      }
    });
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => {
    if (shuttingDown) return;
    console.error(`[dev] ${name} exited (code ${code}). Shutting the pair down.`);
    shutdown(code ?? 1);
  });
  procs.push(child);
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const p of procs) {
    try {
      p.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 300);
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => shutdown(0));
}

await ensureLocalPostgres();

console.log('[dev] starting api (port 4000) and web (port 3000)…');
run('api', path.join(ROOT, 'apps', 'api'), ['run', 'dev']);
run('web', path.join(ROOT, 'apps', 'web'), ['run', 'dev']);
