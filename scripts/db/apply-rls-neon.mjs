/**
 * Neon-safe RLS applier — runs scripts/db/001-rls.sql + 002-indexes.sql
 * against a remote Postgres (Neon) WITHOUT psql (Neon needs SCRAM, the sandbox
 * shim only speaks trust/md5/cleartext).
 *
 * How: splits each file into individual statements with a dollar-quote-aware
 * scanner (DO $$…$$ blocks stay whole), then executes them one-by-one through
 * Prisma's $executeRawUnsafe over the POOLED Neon URL (pgbouncer=true → simple
 * protocol — no prepared-statement clashes).
 *
 * Usage:
 *   DATABASE_URL='postgresql://…neon…/neondb?sslmode=require&pgbouncer=true' \
 *     node scripts/db/apply-rls-neon.mjs
 *
 * Idempotent: both SQL files are idempotent by design (IF EXISTS / DO guards).
 * Run AFTER prisma db push + seed. Order: push → seed → THIS → deploy.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.startsWith('postgresql')) {
  console.error('apply-rls-neon: set DATABASE_URL to the Neon pooled connection string.');
  process.exit(1);
}

/** Split SQL text into statements; $-quoted blocks (DO $$…$$) stay intact. */
function splitStatements(sql) {
  const out = [];
  let current = '';
  let inDollar = false;
  for (let i = 0; i < sql.length; i += 1) {
    const two = sql.slice(i, i + 2);
    if (two === '$$') {
      inDollar = !inDollar;
      current += '$$';
      i += 1;
      continue;
    }
    if (two === '--' && !inDollar) {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      current += '\n';
      continue;
    }
    if (sql[i] === ';' && !inDollar) {
      if (current.trim()) out.push(current.trim());
      current = '';
      continue;
    }
    current += sql[i];
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const { PrismaClient } = await import('@prisma/client').then((m) => m);
const prisma = new PrismaClient();

const files = ['scripts/db/001-rls.sql', 'scripts/db/002-indexes.sql'];
let applied = 0;
try {
  for (const file of files) {
    const full = path.join(root, file);
    const statements = splitStatements(readFileSync(full, 'utf8'));
    console.log(`apply-rls-neon: ${file} → ${statements.length} statement(s)`);
    for (const statement of statements) {
      const label = statement.replace(/\s+/g, ' ').slice(0, 72);
      try {
        await prisma.$executeRawUnsafe(statement);
        applied += 1;
      } catch (err) {
        console.error(`apply-rls-neon: FAILED on: ${label}…`);
        throw err;
      }
    }
  }
  const [{ count }] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS count FROM pg_policies WHERE schemaname = 'public'`,
  );
  console.log(`apply-rls-neon: ${applied} statements applied — pg_policies now: ${count}`);
  if (Number(count) < 43) {
    console.error('apply-rls-neon: expected ≥43 policies — verify before deploying.');
    process.exit(1);
  }
} finally {
  await prisma.$disconnect();
}
console.log('apply-rls-neon: DONE');
