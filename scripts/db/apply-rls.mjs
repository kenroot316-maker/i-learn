#!/usr/bin/env node
/**
 * Portable `npm run db:rls` — applies Row-Level Security policies and partial
 * unique indexes that live outside Prisma. Sacramental schema/security SQL is
 * separate and requires the explicit `--include-sacrament-security` flag (or
 * `npm run db:rls:sacramental`).
 *
 * WHY THIS EXISTS: `prisma db push` recreates tables and drops their policies
 * and indexes. Tenant isolation SQL must be reapplied after every push.
 * Sacramental SQL also changes the SacramentRecord schema and installs audit
 * guards; it must never run as an implicit side effect of routine RLS upkeep.
 * The previous script hardcoded a Windows psql path and could not run on CI.
 *
 * psql discovery order:
 *   1. $PSQL_BIN            (explicit override)
 *   2. psql on $PATH
 *   3. common install locations (Linux, macOS, Windows pgsql, EDB)
 *
 * Connection defaults match docker/postgres/init (host localhost, db aass,
 * owner aass_owner). Everything is overridable: PGHOST, PGPORT, PGDATABASE,
 * PGUSER, PGPASSWORD.
 *
 * NO-PSQL MACHINES (fresh CI runners, schema workstations without a Postgres
 * install): this script deliberately does NOT bundle a pure-JS Postgres client
 * — the SQL files contain DO $$ blocks and session GUCs that a hand-rolled
 * client would have to reimplement correctly, and getting tenant isolation
 * subtly wrong is the one bug this repo cannot afford. Instead, when psql
 * cannot be found the script prints actionable options for the selected files:
 *
 *   1. install a postgresql client (one package, no server needed);
 *   2. point PSQL_BIN at a psql binary that already exists on disk;
 *   3. run the selected SQL files through ANY SQL console (psql elsewhere,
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
const includeSacramentSecurity = process.argv.includes('--include-sacrament-security');
const files = [
  path.join(root, 'scripts', 'db', '001-rls.sql'),
  path.join(root, 'scripts', 'db', '002-indexes.sql'),
];
if (includeSacramentSecurity) {
  files.push(path.join(root, 'scripts', 'db', '003-sacrament-security.sql'));
}

const DRY_RUN = process.argv.includes('--dry-run');
if (process.argv.includes('-h') || process.argv.includes('--help')) {
  console.log(`usage: node scripts/db/apply-rls.mjs [--dry-run] [--include-sacrament-security]

By default, applies only scripts/db/001-rls.sql and scripts/db/002-indexes.sql
(RLS policies and indexes). The separate schema/trigger change in
scripts/db/003-sacrament-security.sql is applied ONLY when the explicit
--include-sacrament-security flag is supplied. Use npm run db:rls:sacramental
for that opt-in plan after reviewing the target database and migration.

Database connection: PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD (defaults:
localhost, 5432, aass, aass_owner). psql is found via $PSQL_BIN, then $PATH,
then common install locations.

  --dry-run   Print the exact psql command(s) that WOULD run plus a per-file
              contents summary, then exit. Works on machines without psql.`);
  process.exit(0);
}

for (const file of files) {
  if (!existsSync(file)) {
    console.error(`apply-rls: missing ${file}`);
    process.exit(1);
  }
}

const connArgs = [
  '-h',
  process.env.PGHOST ?? 'localhost',
  '-p',
  process.env.PGPORT ?? '5432',
  '-U',
  process.env.PGUSER ?? 'aass_owner',
  '-d',
  process.env.PGDATABASE ?? 'aass',
  '-v',
  'ON_ERROR_STOP=1',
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
  console.log(`connection: host=${process.env.PGHOST ?? 'localhost'} port=${process.env.PGPORT ?? '5432'} db=${process.env.PGDATABASE ?? 'aass'} user=${process.env.PGUSER ?? 'aass_owner'} (password via PGPASSWORD — never printed)`);
  for (const file of files) {
    console.log('');
    console.log(`would run:  psql ${connArgs.join(' ')} -f ${file}`);
    console.log(summarizeFile(file));
  }
  console.log('');
  console.log('Selected files run sequentially with ON_ERROR_STOP=1.');
  console.log(includeSacramentSecurity
    ? 'The opt-in sacramental schema/security SQL is included after the RLS/index scripts.'
    : 'Sacramental schema/security SQL is NOT included. Add --include-sacrament-security only for an explicitly reviewed migration.');
  console.log('No psql on this machine? See the options printed by a real (non-dry) run, or paste the selected files into an SQL console in order.');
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
  const selectedFiles = files.map((file, index) => {
    const label = [
      'RLS policies',
      'partial unique indexes',
      'sacramental schema and append-only audit guards',
    ][index] ?? 'SQL safeguards';
    return `       ${path.relative(root, file)}   (${label})`;
  });
  const instructions = [
    `apply-rls: psql not found — cannot apply selected files: ${files.map((file) => path.relative(root, file)).join(', ')}.`,
    '',
    'Tenant isolation policies/indexes are NOT applied until the selected files run. Pick ONE option:',
    '',
    '  1. Install the Postgres CLIENT (no server needed):',
    '       Debian/Ubuntu:  sudo apt-get install -y postgresql-client',
    '       macOS:          brew install libpq && brew link --force libpq',
    '       Windows:        EDB installer, or unzip any portable psql and use option 2.',
    '',
    '  2. Point PSQL_BIN at a psql binary that already exists on disk, e.g.:',
    '       PSQL_BIN=/usr/lib/postgresql/17/bin/psql npm run db:rls',
    '       PSQL_BIN="C:/Program Files/PostgreSQL/17/bin/psql.exe" npm run db:rls',
    '',
    '  3. Run the selected files through ANY SQL console — another machine psql,',
    '     the Neon console (Console → SQL Editor), pgAdmin, DBeaver — IN THIS ORDER:',
    ...selectedFiles,
    '     Files are idempotent and plain SQL; run them against the SAME database',
    '     the API uses, as its owner, and stop on the first error.',
    '     Preview exactly what would run with:',
    `       node scripts/db/apply-rls.mjs --dry-run${includeSacramentSecurity ? ' --include-sacrament-security' : ''}`,
  ];
  console.error(instructions.join('\\n'));
  process.exit(1);
}

console.log(`apply-rls: ${psql} ${connArgs.join(' ')} ${files.join(' ')}`);
// One psql invocation per file — several psql builds accept only a single -f
// and, worse, silently fall back to reading STDIN (a hang) when a second -f is
// present. Sequential files with ON_ERROR_STOP keep the selected files ordered:
// RLS policies, indexes, then (only when explicitly requested) sacrament security.
for (const file of files) {
  const res = spawnSync(psql, [...connArgs, '-f', file], {
    stdio: 'inherit',
    env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'aass_owner_pw' },
  });
  if (res.status !== 0) {
    console.error(`apply-rls: FAILED on ${file}`);
    process.exit(res.status ?? 1);
  }
}
