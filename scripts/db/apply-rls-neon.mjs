/**
 * Apply RLS policies and indexes with a direct Neon migration connection.
 * Never fall back to the pooled runtime DATABASE_URL.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { assertSafeMigrationIdentity } from './migration-identity-guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!migrationUrl) {
  console.error('apply-rls-neon: set MIGRATION_DATABASE_URL to the direct Neon migration connection.');
  process.exit(1);
}
let parsed;
try {
  parsed = new URL(migrationUrl);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new Error('unsupported protocol');
} catch {
  console.error('apply-rls-neon: MIGRATION_DATABASE_URL is not a valid PostgreSQL URL.');
  process.exit(1);
}
if (parsed.hostname.includes('-pooler.') || parsed.searchParams.get('pgbouncer') === 'true') {
  console.error('apply-rls-neon: a direct Neon migration endpoint is required; pooled runtime URLs are refused.');
  process.exit(1);
}
if (parsed.hostname.endsWith('.neon.tech') && parsed.searchParams.get('sslmode') !== 'require') {
  console.error('apply-rls-neon: Neon migration connections must require TLS (sslmode=require).');
  process.exit(1);
}

/** Keep DO $$ ... $$ blocks intact while separating ordinary SQL statements. */
function splitStatements(sql) {
  const statements = [];
  let current = '';
  let inDollarBlock = false;
  for (let index = 0; index < sql.length; index += 1) {
    const pair = sql.slice(index, index + 2);
    if (pair === '$$') {
      inDollarBlock = !inDollarBlock;
      current += '$$';
      index += 1;
      continue;
    }
    if (pair === '--' && !inDollarBlock) {
      while (index < sql.length && sql[index] !== '\n') index += 1;
      current += '\n';
      continue;
    }
    if (sql[index] === ';' && !inDollarBlock) {
      if (current.trim()) statements.push(current.trim());
      current = '';
      continue;
    }
    current += sql[index];
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const poolUrl = new URL(migrationUrl);
poolUrl.searchParams.delete('schema');
const pool = new Pool({ connectionString: poolUrl.toString(), max: 1 });
let applied = 0;
try {
  const client = await pool.connect();
  try {
    const result = await assertSafeMigrationIdentity(client);
    console.log('apply-rls-neon: verified migration identity ' + result.migrationRole);
    const files = ['scripts/db/001-rls.sql', 'scripts/db/002-indexes.sql'];
    for (const file of files) {
      const statements = splitStatements(readFileSync(path.join(root, file), 'utf8'));
      console.log('apply-rls-neon: ' + file + ' -> ' + statements.length + ' statements');
      for (const statement of statements) {
        const label = statement.replace(/\s+/g, ' ').slice(0, 72);
        try {
          await client.query(statement);
          applied += 1;
        } catch (error) {
          console.error('apply-rls-neon: failed on ' + label + '...');
          throw error;
        }
      }
    }
    const resultCount = await client.query(
      "SELECT count(*)::int AS count FROM pg_policies WHERE schemaname = 'public'",
    );
    const count = Number(resultCount.rows[0]?.count ?? 0);
    console.log('apply-rls-neon: ' + applied + ' statements applied; public policy count = ' + count);
    if (count < 43) throw new Error('Expected at least 43 public RLS policies; stop and inspect the migration result.');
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
console.log('apply-rls-neon: DONE');
