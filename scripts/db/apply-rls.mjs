#!/usr/bin/env node
/**
 * Portable `npm run db:rls` — applies the Row-Level Security policies and the
 * partial unique indexes that live outside the Prisma schema language.
 *
 * WHY THIS EXISTS: `prisma db push` recreates tables and drops their policies
 * and the partial unique indexes, so both files must be re-applied after every
 * push. The previous script hardcoded a Windows psql path (C:/pgsql/...), which
 * made Linux, CI and cloud deploys unable to restore tenant isolation.
 *
 * psql discovery order:
 *   1. $PSQL_BIN            (explicit override)
 *   2. psql on $PATH
 *   3. common install locations (Linux, macOS, Windows pgsql, EDB)
 *
 * Connection defaults match docker/postgres/init (host localhost, db aass,
 * migration role aass_migrator). Everything is overridable: PGHOST, PGPORT,
 * PGDATABASE, PGUSER, PGPASSWORD. MIGRATION_DATABASE_URL supplies the defaults
 * when present. Never run this script with the aass_app runtime identity.
 *
 * NO-PSQL MACHINES (fresh CI runners, schema workstations without a Postgres
 * install): this script deliberately does NOT bundle a pure-JS Postgres client
 * — the SQL files contain DO $$ blocks and session GUCs that a hand-rolled
 * client would have to reimplement correctly, and getting tenant isolation
 * subtly wrong is the one bug this repo cannot afford. Instead, when psql
 * cannot be found the script prints three precise, actionable options:
 *
 *   1. install a postgresql client (one package, no server needed);
 *   2. point PSQL_BIN at a psql binary that already exists on disk;
 *   3. run the three SQL files through ANY SQL console (psql elsewhere,
 *      Neon's SQL editor, pgAdmin, DBeaver) — the files are plain SQL and
 *      idempotent, so "somewhere, somehow, in order" is all that matters.
 *
 * `--dry-run` works everywhere (no psql required): it prints the exact psql
 * command(s) that WOULD run — password never appears, it travels via
 * PGPASSWORD — plus a contents summary of each SQL file, so you can preview or
 * hand-execute the plan.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = [
  path.join(root, 'scripts', 'db', '001-rls.sql'),
  path.join(root, 'scripts', 'db', '002-indexes.sql'),
  path.join(root, 'scripts', 'db', '003-student-transfers.sql'),
];

const DRY_RUN = process.argv.includes('--dry-run');
if (process.argv.includes('-h') || process.argv.includes('--help')) {
  console.log(`usage: node scripts/db/apply-rls.mjs [--dry-run]

Applies scripts/db/001-rls.sql, 002-indexes.sql, and 003-student-transfers.sql to the database
pointed at by MIGRATION_DATABASE_URL or PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD
(defaults: localhost, 5432, aass, aass_migrator). psql is found via $PSQL_BIN,
then $PATH, then common install locations.

  --dry-run   Print the exact psql command(s) that WOULD run plus a per-file
              contents summary, then exit. Works on machines without psql.`);
  process.exit(0);
}

for (const f of files) {
  if (!existsSync(f)) {
    console.error(`apply-rls: missing ${f}`);
    process.exit(1);
  }
}

let migrationConnection = null;
if (process.env.MIGRATION_DATABASE_URL) {
  try {
    migrationConnection = new URL(process.env.MIGRATION_DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(migrationConnection.protocol)) {
      throw new Error('unsupported protocol');
    }
  } catch {
    console.error('apply-rls: MIGRATION_DATABASE_URL must be a valid PostgreSQL connection URL.');
    process.exit(1);
  }
}
const connHost = process.env.PGHOST ?? migrationConnection?.hostname ?? 'localhost';
const connPort = process.env.PGPORT ?? migrationConnection?.port ?? '5432';
const connUser = process.env.PGUSER ?? (migrationConnection?.username
  ? decodeURIComponent(migrationConnection.username)
  : 'aass_migrator');
const connDatabase = process.env.PGDATABASE ?? (migrationConnection?.pathname
  ? decodeURIComponent(migrationConnection.pathname.replace(/^\\//, ''))
  : 'aass');
const connPassword = process.env.PGPASSWORD ?? (migrationConnection?.password
  ? decodeURIComponent(migrationConnection.password)
  : 'aass_migrator_pw');
const connArgs = [
  '-h', connHost, '-p', connPort, '-U', connUser, '-d', connDatabase,
  '-v', 'ON_ERROR_STOP=1',
];

/* ------------------------------- dry run --------------------------------- */

/** Rough but honest per-file summary — what would be executed, at a glance. */
function summarizeFile(file) {
  const content = readFileSync(file, 'utf8');
  const count = (re) => (content.match(re) ?? []).length;
  const bytes = statSync(file).size;
  const lines = content.split('\n').length;
  return [
    `${path.relative(root, file)} — ${bytes} bytes, ${lines} lines`,
    `  CREATE POLICY statements : ${count(/CREATE POLICY/gi)}`,
    `  ALTER TABLE … ENABLE/FORCE RLS : ${count(/ENABLE ROW LEVEL SECURITY|FORCE ROW LEVEL SECURITY/gi)}`,
    `  CREATE [UNIQUE] INDEX statements : ${count(/CREATE (UNIQUE )?INDEX/gi)}`,
    `  DO $$ blocks : ${count(/DO \$\$/gi)}`,
  ].join('\n');
}

if (DRY_RUN) {
  console.log('apply-rls: DRY RUN — nothing was executed. The plan:');
  console.log('');
  console.log('psql discovery: $PSQL_BIN → $PATH → common install locations');
  console.log(`connection: host=${connHost} port=${connPort} db=${connDatabase} user=${connUser} (password via PGPASSWORD / MIGRATION_DATABASE_URL — never printed)`);
  for (const file of files) {
    console.log('');
    console.log(`would run:  psql ${connArgs.join(' ')} -f ${file}`);
    console.log(summarizeFile(file));
  }
  console.log('');
  console.log('Files run sequentially with ON_ERROR_STOP=1: 001-rls.sql must succeed before 002-indexes.sql starts.');
  console.log('No psql on this machine? See the three options printed by a real (non-dry) run, or paste both files into any SQL console, in order.');
  process.exit(0);
}

/* ---------------------------- psql discovery ----------------------------- */

function findPsql() {
  if (process.env.PSQL_BIN && existsSync(process.env.PSQL_BIN)) return process.env.PSQL_BIN;

  const probe = spawnSync('psql', ['--version'], { stdio: 'ignore' });
  if (probe.status === 0) return 'psql';

  const candidates = process.platform === 'win32'
    ? [
        'C:/pgsql/pgsql/bin/psql.exe',
        'C:/Program Files/PostgreSQL/16/bin/psql.exe',
        'C:/Program Files/PostgreSQL/17/bin/psql.exe',
      ]
    : [
        '/usr/lib/postgresql/16/bin/psql',
        '/usr/lib/postgresql/17/bin/psql',
        '/usr/local/bin/psql',
        '/usr/local/pgsql/bin/psql',
        '/opt/homebrew/opt/postgresql@16/bin/psql',
        '/opt/homebrew/opt/libpq/bin/psql',
        '/opt/homebrew/bin/psql',
      ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

const psql = findPsql();
if (!psql) {
  console.error(
    'apply-rls: psql not found — cannot apply 001-rls.sql / 002-indexes.sql / 003-student-transfers.sql.\n' +
      '\n' +
      'Tenant isolation (RLS) is NOT armed until these three files run. Pick ONE option:\n' +
      '\n' +
      '  1. Install the Postgres CLIENT (no server needed), then re-run `npm run db:rls`:\n' +
      '       Debian/Ubuntu:  sudo apt-get install -y postgresql-client\n' +
      '       macOS:          brew install libpq && brew link --force libpq\n' +
      '       Windows:        EDB installer, or unzip any portable psql and use option 2.\n' +
      '\n' +
      '  2. Point PSQL_BIN at a psql binary that already exists on disk, e.g.:\n' +
      '       PSQL_BIN=/usr/lib/postgresql/17/bin/psql npm run db:rls\n' +
      '       PSQL_BIN="C:/Program Files/PostgreSQL/17/bin/psql.exe" npm run db:rls\n' +
      '\n' +
      '  3. Run the two files through ANY SQL console — another machine\'s psql,\n' +
      '     the Neon console (Console → SQL Editor), pgAdmin, DBeaver — IN THIS ORDER:\n' +
      `       ${files[0]}   (RLS policies)\n` +
      `       ${files[1]}   (partial unique indexes)\n       ${files[2]}   (transfer and guardian membership policies)\n` +
      '     All three are idempotent and plain SQL; run them against the SAME database\n' +
      '     the API uses (PGDATABASE/PGDATABASE url), as its owner, and stop on the\n' +
      '     first error. Preview exactly what would run with:\n' +
      '       node scripts/db/apply-rls.mjs --dry-run\n',
  );
  process.exit(1);
}

console.log(`apply-rls: ${psql} ${connArgs.join(' ')} ${files.join(' ')}`);
// One psql invocation per file — several psql builds accept only a single -f
// and, worse, silently fall back to reading STDIN (a hang) when a second -f is
// present. Sequential files with ON_ERROR_STOP keep the documented order:
// 001-rls.sql must succeed before 002-indexes.sql runs.
for (const file of files) {
  const res = spawnSync(psql, [...connArgs, '-f', file], {
    stdio: 'inherit',
    env: { ...process.env, PGPASSWORD: connPassword },
  });
  if (res.status !== 0) {
    console.error(`apply-rls: FAILED on ${file}`);
    process.exit(res.status ?? 1);
  }
}
