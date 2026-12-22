#!/usr/bin/env node
/**
 * Minimal `psql` replacement — node-postgres backed.
 *
 * Why this exists: the sandbox's portable Postgres (/home/z/pg, zonky binaries)
 * ships ONLY initdb/pg_ctl/postgres — no psql client, and no apt in the
 * sandbox. The first-generation shim in this file spoke the Postgres wire
 * protocol by hand (TypeScript inside a .mjs file, run by bun); under bun
 * 1.3.14 it either fails to parse or hangs mid-protocol, so `npm run db:rls`
 * and the verify matrices' owner-lens SQL reads deadlocked. This version runs
 * on plain node and reuses the `pg` driver the API workspace already carries.
 *
 * Supported flags (the subset apply-rls.mjs and scripts/verify/*.mjs use):
 *   -h HOST  -p PORT  -U USER  -d DBNAME  -f FILE  -c SQL  --version
 *   -v NAME=VALUE (accepted, ignored)   -X -t -A -q (accepted, ignored)
 * Auth: trust, cleartext, or MD5 (password via $PGPASSWORD).
 * Output: psql -t -A style — one line per row, fields joined by '|', NULL as
 * empty. Any ErrorResponse -> stderr + nonzero exit (ON_ERROR_STOP semantics).
 *
 * Install/activate (idempotent — scripts/db/sandbox-pg-recover.sh does this):
 *   cp scripts/db/psql-shim.mjs /home/z/pg/bin/psql && chmod +x /home/z/pg/bin/psql
 */
'use strict';

const args = process.argv.slice(2);
let host = process.env.PGHOST ?? 'localhost';
let port = process.env.PGPORT ?? '5432';
let user = process.env.PGUSER ?? 'aass_owner';
let database = process.env.PGDATABASE ?? 'aass';
let command = null;
let file = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--version') {
    console.log('psql (PostgreSQL) 16.4 (node pg shim)');
    process.exit(0);
  } else if (a === '-h') host = args[++i] ?? host;
  else if (a === '-p') port = args[++i] ?? port;
  else if (a === '-U') user = args[++i] ?? user;
  else if (a === '-d') database = args[++i] ?? database;
  else if (a === '-c') command = args[++i] ?? null;
  else if (a === '-f') file = args[++i] ?? null;
  // -t -A -q -X and -v NAME=VALUE are accepted and ignored.
  else if (a === '-v') i++;
}

if (!command && !file) process.exit(0);

/* Resolve the pg driver the API workspace already ships, wherever this copy
   of the shim lives (repo scripts, /home/z/pg/bin, or a copied bundle). */
function loadPg() {
  const { createRequire } = require('node:module');
  const here = createRequire(__filename);
  const candidates = [
    () => here('pg'),
    () => here('/home/z/i-learn/node_modules/pg'),
    () => here('/home/z/my-project/node_modules/pg'),
  ];
  for (const candidate of candidates) {
    try {
      return candidate();
    } catch {
      /* try the next location */
    }
  }
  console.error(
    'psql-shim: the pg driver was not found — run `npm ci` in the i-learn repo first.',
  );
  process.exit(2);
}

const { Client } = loadPg();
const fs = require('node:fs');

const text = command ?? fs.readFileSync(file, 'utf8');
const client = new Client({
  host,
  port: Number(port),
  user,
  database,
  password: process.env.PGPASSWORD || undefined,
});

function emit(result) {
  for (const row of result.rows ?? []) {
    console.log(
      Object.values(row)
        .map((value) => (value === null || value === undefined ? '' : String(value)))
        .join('|'),
    );
  }
}

(async () => {
  try {
    await client.connect();
    const result = await client.query(text);
    if (Array.isArray(result)) for (const part of result) emit(part);
    else emit(result);
    await client.end();
    process.exit(0);
  } catch (error) {
    console.error(`psql-shim: ${error.message}`);
    try {
      await client.end();
    } catch {
      /* connection already gone */
    }
    process.exit(1);
  }
})();
