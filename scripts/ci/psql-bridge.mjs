#!/usr/bin/env node
/**
 * Minimal psql-compatible bridge for the self-hosted disposable CI database.
 *
 * Supports the exact psql flags used by scripts/db/apply-rls.mjs,
 * scripts/verify/admissions-rls.mjs, and the self-hosted workflow:
 *   -h host -p port -U user -d database
 *   -f file | -f - | -c SQL | SQL from stdin
 *   -v ON_ERROR_STOP=1 -t -A -q -X
 *
 * It deliberately does not implement psql meta-commands or arbitrary shell
 * interpolation. The checked-in SQL files are plain PostgreSQL SQL.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';

const args = process.argv.slice(2);
const options = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 5432),
  user: process.env.PGUSER ?? process.env.DB_USER ?? 'postgres',
  database: process.env.PGDATABASE ?? process.env.DB ?? 'ilearn_test',
  password: process.env.PGPASSWORD ?? '',
};
let commandText;
let fileName;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const next = args[i + 1];

  if (arg === '-h' || arg === '--host') {
    if (!next) throw new Error(`Missing value for ${arg}`);
    options.host = next;
    i += 1;
  } else if (arg === '-p' || arg === '--port') {
    if (!next) throw new Error(`Missing value for ${arg}`);
    options.port = Number(next);
    i += 1;
  } else if (arg === '-U' || arg === '--username') {
    if (!next) throw new Error(`Missing value for ${arg}`);
    options.user = next;
    i += 1;
  } else if (arg === '-d' || arg === '--dbname') {
    if (!next) throw new Error(`Missing value for ${arg}`);
    options.database = next;
    i += 1;
  } else if (arg === '-c' || arg === '--command') {
    if (!next) throw new Error(`Missing SQL for ${arg}`);
    if (commandText !== undefined || fileName !== undefined) {
      throw new Error('Only one of -c or -f may be supplied.');
    }
    commandText = next;
    i += 1;
  } else if (arg === '-f' || arg === '--file') {
    if (!next) throw new Error(`Missing file path for ${arg}`);
    if (commandText !== undefined || fileName !== undefined) {
      throw new Error('Only one of -c or -f may be supplied.');
    }
    fileName = next;
    i += 1;
  } else if (arg === '-v' || arg === '--set' || arg === '-P' || arg === '--pset') {
    // ON_ERROR_STOP is always enforced below; formatting flags are accepted
    // because callers only request quiet, tuples-only, unaligned output.
    if (next && !next.startsWith('-')) i += 1;
  } else if (
    arg === '-t' || arg === '--tuples-only' ||
    arg === '-A' || arg === '--no-align' ||
    arg === '-q' || arg === '--quiet' ||
    arg === '-X' || arg === '--no-psqlrc' ||
    arg === '-w' || arg === '--no-password'
  ) {
    // These are compatible with the bridge's quiet, unaligned output.
  } else if (arg.startsWith('-')) {
    throw new Error(`Unsupported psql option: ${arg}`);
  }
}

let sql;
if (commandText !== undefined) {
  sql = commandText;
} else if (fileName !== undefined && fileName !== '-') {
  sql = readFileSync(fileName, 'utf8');
} else {
  sql = readFileSync(0, 'utf8');
}

if (!sql.trim()) {
  console.error('psql bridge: no SQL was supplied.');
  process.exit(2);
}
if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
  console.error(`psql bridge: invalid PostgreSQL port ${options.port}.`);
  process.exit(2);
}

const client = new pg.Client({
  ...options,
  application_name: 'ilearn-self-hosted-psql-bridge',
  connectionTimeoutMillis: 10000,
});

function printable(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 't' : 'f';
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('hex');
  if (Array.isArray(value)) return `{${value.map((item) => String(item ?? '')).join(',')}}`;
  return String(value);
}

let failure;
try {
  await client.connect();
  const result = await client.query(sql);
  const resultSets = Array.isArray(result) ? result : [result];

  for (const resultSet of resultSets) {
    for (const row of resultSet.rows ?? []) {
      const values = Object.values(row).map(printable);
      process.stdout.write(`${values.join('|')}\n`);
    }
  }
} catch (error) {
  failure = error;
  const code = error?.code ? ` [${error.code}]` : '';
  process.stderr.write(`psql bridge error${code}: ${error?.message ?? String(error)}\n`);
  if (error?.detail) process.stderr.write(`DETAIL: ${error.detail}\n`);
  if (error?.hint) process.stderr.write(`HINT: ${error.hint}\n`);
} finally {
  await client.end().catch(() => undefined);
}

if (failure) process.exitCode = 1;
