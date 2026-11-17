#!/usr/bin/env node
/**
 * Admissions (M4) — the row-level-security denial probe.
 *
 * Run against the seeded dev database:  node scripts/verify/admissions-rls.mjs
 *
 * WHY THIS EXISTS SEPARATELY FROM `admissions.mjs`
 * The live matrix proves what the API does through HTTP. This proves the layer
 * BELOW it: that the five admissions tables actually deny a tenant what is not
 * its own — not that a policy exists, which the catalogue would only tell you,
 * but that it DENIES. A policy listed in `pg_policies` denies nothing on its own;
 * a `USING` with no `WITH CHECK` admits every insert; and a policy that reads
 * `current_setting('app.tenant_id', true)` without guarding the unset case
 * admits EVERY tenant whenever the setting is absent. Each of those is a hole
 * that a catalogue listing cannot see and this probe can.
 *
 * PREREQUISITES
 *   - The local Postgres is up and seeded:  npm run db:seed && npm run db:rls
 *     (the RLS file is what creates the policies this probe measures)
 *   - `C:/pgsql/pgsql/bin/psql.exe` is on disk (override with PSQL=...).
 *   - `aass_owner` (superuser, password `postgres`) and `aass_app`
 *     (the API's runtime role, password `aass_app_pw`) both exist.
 *   - The five admissions tables exist. The probe asserts this and aborts if not.
 *
 * It touches NOTHING and leaves NOTHING: every row it writes is written inside a
 * single transaction that ends in ROLLBACK, so a crash mid-run rolls back on
 * disconnect and a clean run rolls back on exit. The closing section re-reads
 * the table as the owner and proves the fixtures are gone.
 *
 * THE ONE THING THAT MUST BE TRUE FOR ANY OF THIS TO MEAN ANYTHING
 * `aass_app` must not be a superuser and must not have BYPASSRLS. A superuser
 * bypasses RLS entirely, so running this probe as `aass_owner` would return the
 * same rows whether the policies worked or not — a probe that cannot fail. That
 * is why section 0 checks both flags from the catalogue before a single denial
 * is measured, and why the negative control at the end runs the SAME read as
 * `aass_owner` and shows it SUCCEEDING. If both roles returned the same thing,
 * this probe would be broken, not the policy.
 */

import { execFileSync } from 'node:child_process';

const PSQL = process.env.PSQL ?? 'C:/pgsql/pgsql/bin/psql.exe';
const DB = process.env.DB ?? 'aass';
const HOST = process.env.DB_HOST ?? 'localhost';
const OWNER = process.env.DB_USER ?? 'aass_owner';
const OWNER_PW = process.env.PGPASSWORD ?? 'postgres';
const APP = process.env.APP_DB_USER ?? 'aass_app';
const APP_PW = process.env.APP_DB_PASSWORD ?? 'aass_app_pw';

/** The five tables M4 adds, plus the tenant table they must not look like. */
const TABLES = [
  'AdmissionWindow',
  'AdmissionRequirement',
  'Application',
  'ApplicationDocument',
  'AdmissionEvent',
];
/** A prefix only this probe uses, so the fixtures are distinguishable and swept. */
const PREFIX = 'verify-rls-';

/* ------------------------------- harness -------------------------------- */

let passed = 0;
const failures = [];
const skipped = [];

function ok(name) {
  passed += 1;
  console.log(`  \x1b[32mPASS\x1b[0m  ${name}`);
}
function no(name, detail) {
  failures.push({ name, detail });
  console.log(`  \x1b[31mFAIL\x1b[0m  ${name}`);
  if (detail) console.log(`        ${String(detail).split('\n').join('\n        ')}`);
}
function check(name, condition, detail = '') {
  if (condition) ok(name);
  else no(name, detail);
}
function checkEq(name, actual, expected) {
  if (actual === expected) ok(name);
  else no(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function skip(name, reason) {
  skipped.push({ name, reason });
  console.log(`  \x1b[33mSKIP\x1b[0m  ${name} — ${reason}`);
}
function section(title) {
  console.log(`\n\x1b[1m== ${title} ==\x1b[0m`);
}

/* ------------------------------ psql bridge ------------------------------ */

/**
 * Run psql and return its stdout as `{ stdout, stderr }`.
 *
 * `-t -A -q` gives us one unaligned row per line with no headers, which is what
 * makes the tagged `SELECT` lines parseable. `ON_ERROR_STOP=1` is set by callers
 * that want an unexpected error to abort loudly.
 */
function psql(user, password, args, { input, tolerateFailure = false } = {}) {
  try {
    const stdout = execFileSync(
      PSQL,
      ['-U', user, '-d', DB, '-h', HOST, '-t', '-A', '-q', ...args],
      { input, env: { ...process.env, PGPASSWORD: password }, encoding: 'utf8' },
    );
    return { ok: true, stdout, stderr: '' };
  } catch (error) {
    if (!tolerateFailure) throw error;
    return {
      ok: false,
      stdout: error.stdout ? String(error.stdout) : '',
      stderr: error.stderr ? String(error.stderr) : String(error.message ?? ''),
    };
  }
}

/** One tagged query as the owner. Returns the trimmed last line. */
function ownerSql(statement) {
  const { stdout } = psql(OWNER, OWNER_PW, ['-v', 'ON_ERROR_STOP=1', '-c', statement]);
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

/** Split psql's tagged `RLS|...` output lines into a `tag -> value` map. */
function parseTags(stdout) {
  const out = {};
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('RLS|')) continue;
    const rest = line.slice(4);
    const lastBar = rest.lastIndexOf('|');
    out[rest.slice(0, lastBar)] = rest.slice(lastBar + 1);
  }
  return out;
}

const on = (b) => (b ? 't' : 'f');

/**
 * A boolean concatenated into text (`rolsuper || '|'`) renders as `'true'`/`'false'`,
 * NOT the `'t'`/`'f'` psql shows for a bare boolean column. Getting this wrong
 * makes every flag read as false — a probe that reports the opposite of the
 * truth, which is worse than a probe that cannot fail. Accept both spellings.
 */
const truthy = (v) => v === 'true' || v === 't';

/* --------------------------------- main --------------------------------- */

async function main() {
  console.log('\nAASS admissions (M4) — RLS denial probe');

  /* ------------------ 0. the probe must be able to fail ------------------ */

  section('0. Preflight — is this a probe that can fail?');

  const roles = ownerSql(
    `SELECT string_agg(rolname || '|' || rolsuper || '|' || rolbypassrls, ',')
       FROM pg_roles WHERE rolname IN ('${APP}', '${OWNER}')`,
  );
  const roleRow = Object.fromEntries(
    roles.split(',').filter(Boolean).map((pair) => {
      const [name, super_, bypass] = pair.split('|');
      return [name, { super: truthy(super_), bypass: truthy(bypass) }];
    }),
  );
  check(`the API's runtime role \`${APP}\` exists`, Boolean(roleRow[APP]),
    `roles found: ${roles}`);
  if (!roleRow[APP]) {
    throw new Error(
      `\`${APP}\` does not exist — run scripts/db/001-rls.sql (npm run db:rls) first; `
      + 'the API connects as this role, so a probe without it proves nothing.',
    );
  }
  // The load-bearing precondition. A superuser or a BYPASSRLS role reads every
  // row regardless of any policy, so every "denied" below would be unearned.
  checkEq(`${APP} is not a superuser (rolsuper = false)`, roleRow[APP].super, false);
  checkEq(`${APP} cannot bypass RLS (rolbypassrls = false)`, roleRow[APP].bypass, false);
  if (roleRow[APP].super || roleRow[APP].bypass) {
    throw new Error(
      `\`${APP}\` bypasses RLS (super=${roleRow[APP].super}, bypassrls=${roleRow[APP].bypass}); `
      + 'no denial measured from this role would mean anything. Aborting rather than reporting a false pass.',
    );
  }
  check(`${OWNER} IS the superuser the negative control needs (rolsuper = true)`,
    Boolean(roleRow[OWNER]?.super),
    `${OWNER} rolsuper=${roleRow[OWNER]?.super}`);

  const tableMeta = ownerSql(
    `SELECT string_agg(relname || '|' || relrowsecurity || '|' || relforcerowsecurity, ',')
       FROM pg_class WHERE relname IN (${TABLES.map((t) => `'${t}'`).join(',')}, 'Campus')`,
  );
  const meta = Object.fromEntries(
    tableMeta.split(',').filter(Boolean).map((row) => {
      const [name, enabled, forced] = row.split('|');
      return [name, { enabled: truthy(enabled), forced: truthy(forced) }];
    }),
  );

  const missing = TABLES.filter((t) => !meta[t]);
  check('all five admissions tables exist', missing.length === 0,
    `missing: ${JSON.stringify(missing)} — run prisma db push, then npm run db:rls`);
  if (missing.length) throw new Error(`tables missing: ${missing.join(', ')}`);

  for (const t of TABLES) {
    check(`${t}: RLS is enabled AND forced (FORCE binds the table owner too)`,
      meta[t].enabled && meta[t].forced,
      `relrowsecurity=${meta[t].enabled}, relforcerowsecurity=${meta[t].forced}`);
  }

  // The campus table is the deliberate exception, and it is load-bearing: the
  // admission code is read to RESOLVE a tenant, so it must be readable before
  // any tenant is known. If someone "fixes" this by adding RLS, code resolution
  // fails closed against itself and the whole public half stops working.
  check('Campus has NO row-level security at all (deliberate: the code resolves before a tenant exists)',
    meta.Campus && !meta.Campus.enabled,
    `Campus relrowsecurity=${meta.Campus?.enabled}, relforcerowsecurity=${meta.Campus?.forced}`);

  /* --------------------- two real campuses to tell apart ------------------ */

  const campusIds = ownerSql(`SELECT string_agg(id, ',' ORDER BY id) FROM "Campus"`);
  const campuses = campusIds.split(',').filter(Boolean);
  check('at least two campuses exist to test cross-tenant access', campuses.length >= 2,
    `found: ${JSON.stringify(campuses)}`);
  if (campuses.length < 2) {
    throw new Error('need two campuses (HR Main and HR North) — reseed: npm run db:seed');
  }
  const [A, B] = campuses;

  /* --------- 1. the run: one transaction, as aass_app, rolled back --------- */

  section('1. Denial, measured as aass_app, inside one rolled-back transaction');

  // The whole measurement happens in ONE psql session so it can end in ROLLBACK.
  // The fixtures are inserted BEFORE `SET LOCAL ROLE aass_app`, as the owner,
  // who bypasses RLS — so rows for BOTH campuses exist while the app role is
  // subject to the policy. A count that is non-zero for the owner and zero for
  // the app role is the proof the policy is doing the denying, not an empty
  // table.
  const script = `
BEGIN;

-- 1a. fixtures, as the owner (superuser bypasses RLS). One row per campus per
-- table, so "sees its own" and "cannot see the other" are both measurable.
INSERT INTO "AdmissionWindow"(id,"campusId",name,status,"opensAt","closesAt","levelTypes","createdAt","updatedAt") VALUES
  ('${PREFIX}winA','${A}','Verify RLS A','OPEN',now(),now()+interval '1 day','{JHS}'::"AcademicLevelType"[],now(),now()),
  ('${PREFIX}winB','${B}','Verify RLS B','OPEN',now(),now()+interval '1 day','{JHS}'::"AcademicLevelType"[],now(),now());

INSERT INTO "AdmissionRequirement"(id,"campusId","windowId",code,label,mode,required,"levelTypes","applicantTypes","createdAt") VALUES
  ('${PREFIX}reqA','${A}','${PREFIX}winA','VERIFY_DOC','Verify doc','UPLOAD',true,'{JHS}'::"AcademicLevelType"[],'{}'::"ApplicantType"[],now()),
  ('${PREFIX}reqB','${B}','${PREFIX}winB','VERIFY_DOC','Verify doc','UPLOAD',true,'{JHS}'::"AcademicLevelType"[],'{}'::"ApplicantType"[],now());

INSERT INTO "Application"(id,"campusId","windowId","applicationNo","codeHash",status,"applicantType","levelType","gradeLevel","firstName","lastName","createdAt","updatedAt") VALUES
  ('${PREFIX}appA','${A}','${PREFIX}winA','VERIFY-RLS-A',repeat('a',64),'SUBMITTED','NEW_STUDENT','JHS','G7','Verify','RlsA',now(),now()),
  ('${PREFIX}appB','${B}','${PREFIX}winB','VERIFY-RLS-B',repeat('b',64),'SUBMITTED','NEW_STUDENT','JHS','G7','Verify','RlsB',now(),now());

INSERT INTO "ApplicationDocument"(id,"campusId","applicationId","requirementId",status,"createdAt","updatedAt") VALUES
  ('${PREFIX}docA','${A}','${PREFIX}appA','${PREFIX}reqA','EXPECTED',now(),now()),
  ('${PREFIX}docB','${B}','${PREFIX}appB','${PREFIX}reqB','EXPECTED',now(),now());

INSERT INTO "AdmissionEvent"(id,"campusId",kind,"createdAt") VALUES
  ('${PREFIX}evA','${A}','SUBMITTED',now()),
  ('${PREFIX}evB','${B}','SUBMITTED',now());

-- 1b. become the app role. From here current_user = aass_app, so every policy
-- is evaluated exactly as it is for the API.
SET LOCAL ROLE ${APP};

CREATE TEMP TABLE rls_probe(tag text, val text);

-- 1c. no tenant in force. Reader + writer both fail closed; the fixtures OBJECT
--    is that the counts are zero while the owner just wrote rows to these very
--    tables (proven by the negative control at the end).
SELECT 'RLS|unset|AdmissionWindow|'      || (SELECT count(*) FROM "AdmissionWindow"      WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|unset|AdmissionRequirement|' || (SELECT count(*) FROM "AdmissionRequirement" WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|unset|Application|'          || (SELECT count(*) FROM "Application"          WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|unset|ApplicationDocument|'  || (SELECT count(*) FROM "ApplicationDocument"  WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|unset|AdmissionEvent|'       || (SELECT count(*) FROM "AdmissionEvent"       WHERE id LIKE '${PREFIX}%');

-- 1d. tenant A: sees its own exactly, and B's row is invisible BY ID.
SET LOCAL app.tenant_id = '${A}';
SELECT 'RLS|tenantA_own|AdmissionWindow|'      || (SELECT count(*) FROM "AdmissionWindow"      WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|tenantA_own|AdmissionRequirement|' || (SELECT count(*) FROM "AdmissionRequirement" WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|tenantA_own|Application|'          || (SELECT count(*) FROM "Application"          WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|tenantA_own|ApplicationDocument|'  || (SELECT count(*) FROM "ApplicationDocument"  WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|tenantA_own|AdmissionEvent|'       || (SELECT count(*) FROM "AdmissionEvent"       WHERE id LIKE '${PREFIX}%');
SELECT 'RLS|tenantA_hidesB|AdmissionWindow|'      || (SELECT count(*) FROM "AdmissionWindow"      WHERE id = '${PREFIX}winB');
SELECT 'RLS|tenantA_hidesB|AdmissionRequirement|' || (SELECT count(*) FROM "AdmissionRequirement" WHERE id = '${PREFIX}reqB');
SELECT 'RLS|tenantA_hidesB|Application|'          || (SELECT count(*) FROM "Application"          WHERE id = '${PREFIX}appB');
SELECT 'RLS|tenantA_hidesB|ApplicationDocument|'  || (SELECT count(*) FROM "ApplicationDocument"  WHERE id = '${PREFIX}docB');
SELECT 'RLS|tenantA_hidesB|AdmissionEvent|'       || (SELECT count(*) FROM "AdmissionEvent"       WHERE id = '${PREFIX}evB');

-- 1e. aass_app CAN read Campus (no RLS): the design needs it, and it confirms
--    the zeros above are the admissions policies, not a broken connection.
SELECT 'RLS|campus_readable|aass_app|' || (SELECT count(*) FROM "Campus");

-- 1f. tenant B: sees its own. Proves RLS narrows to the tenant rather than
--    blanking the table for everyone.
SET LOCAL app.tenant_id = '${B}';
SELECT 'RLS|tenantB_own|AdmissionWindow|'      || (SELECT count(*) FROM "AdmissionWindow"      WHERE id = '${PREFIX}winB');
SELECT 'RLS|tenantB_own|AdmissionRequirement|' || (SELECT count(*) FROM "AdmissionRequirement" WHERE id = '${PREFIX}reqB');
SELECT 'RLS|tenantB_own|Application|'          || (SELECT count(*) FROM "Application"          WHERE id = '${PREFIX}appB');
SELECT 'RLS|tenantB_own|ApplicationDocument|'  || (SELECT count(*) FROM "ApplicationDocument"  WHERE id = '${PREFIX}docB');
SELECT 'RLS|tenantB_own|AdmissionEvent|'       || (SELECT count(*) FROM "AdmissionEvent"       WHERE id = '${PREFIX}evB');

-- 1g. the WITH CHECK half. As tenant A, an INSERT carrying campus B's id must
--    raise SQLSTATE 42501 (new row violates row-level security policy). If a
--    policy had a USING and no WITH CHECK, these would SUCCEED — which is the
--    exact hole this block closes. Each is wrapped so one failure cannot abort
--    the transaction and hide the remaining four.
SET LOCAL app.tenant_id = '${A}';
DO $$
DECLARE
  b text := '${B}';
BEGIN
  BEGIN
    INSERT INTO "AdmissionWindow"(id,"campusId",name,status,"opensAt","closesAt","levelTypes","createdAt","updatedAt")
      VALUES ('${PREFIX}fxWin', b, 'x','OPEN',now(),now()+interval '1 day','{JHS}'::"AcademicLevelType"[],now(),now());
    INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionWindow','NO_ERROR');
  EXCEPTION WHEN insufficient_privilege THEN INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionWindow','42501');
           WHEN others THEN INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionWindow','other:'||SQLSTATE);
  END;
  BEGIN
    INSERT INTO "AdmissionRequirement"(id,"campusId","windowId",code,label,mode,required,"createdAt")
      VALUES ('${PREFIX}fxReq', b, '${PREFIX}winB','FX','fx','UPLOAD',true,now());
    INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionRequirement','NO_ERROR');
  EXCEPTION WHEN insufficient_privilege THEN INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionRequirement','42501');
           WHEN others THEN INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionRequirement','other:'||SQLSTATE);
  END;
  BEGIN
    INSERT INTO "Application"(id,"campusId","windowId","applicationNo","codeHash",status,"applicantType","levelType","gradeLevel","firstName","lastName","createdAt","updatedAt")
      VALUES ('${PREFIX}fxApp', b, '${PREFIX}winB','FX-1',repeat('c',64),'SUBMITTED','NEW_STUDENT','JHS','G7','X','Y',now(),now());
    INSERT INTO rls_probe VALUES ('insert_foreign|Application','NO_ERROR');
  EXCEPTION WHEN insufficient_privilege THEN INSERT INTO rls_probe VALUES ('insert_foreign|Application','42501');
           WHEN others THEN INSERT INTO rls_probe VALUES ('insert_foreign|Application','other:'||SQLSTATE);
  END;
  BEGIN
    INSERT INTO "ApplicationDocument"(id,"campusId","applicationId","requirementId",status,"createdAt","updatedAt")
      VALUES ('${PREFIX}fxDoc', b, '${PREFIX}appB','${PREFIX}reqB','EXPECTED',now(),now());
    INSERT INTO rls_probe VALUES ('insert_foreign|ApplicationDocument','NO_ERROR');
  EXCEPTION WHEN insufficient_privilege THEN INSERT INTO rls_probe VALUES ('insert_foreign|ApplicationDocument','42501');
           WHEN others THEN INSERT INTO rls_probe VALUES ('insert_foreign|ApplicationDocument','other:'||SQLSTATE);
  END;
  BEGIN
    INSERT INTO "AdmissionEvent"(id,"campusId",kind,"createdAt") VALUES ('${PREFIX}fxEv', b,'SUBMITTED',now());
    INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionEvent','NO_ERROR');
  EXCEPTION WHEN insufficient_privilege THEN INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionEvent','42501');
           WHEN others THEN INSERT INTO rls_probe VALUES ('insert_foreign|AdmissionEvent','other:'||SQLSTATE);
  END;
END $$;

-- 1h. UPDATE / DELETE touching a foreign row affect ZERO rows — not an error,
--    just silence, which is the correct shape for a read-then-write. The "own"
--    controls (1 row each) prove these verbs are not blocked wholesale.
WITH u AS (UPDATE "Application" SET "lastName"='tampered' WHERE id='${PREFIX}appB' RETURNING 1)
  SELECT 'RLS|update_foreign|Application|' || count(*) FROM u;
WITH u AS (UPDATE "Application" SET "lastName"='RlsA2' WHERE id='${PREFIX}appA' RETURNING 1)
  SELECT 'RLS|update_own|Application|' || count(*) FROM u;
WITH d AS (DELETE FROM "Application" WHERE id='${PREFIX}appB' RETURNING 1)
  SELECT 'RLS|delete_foreign|Application|' || count(*) FROM d;
WITH d AS (DELETE FROM "AdmissionEvent" WHERE id='${PREFIX}evA' RETURNING 1)
  SELECT 'RLS|delete_own|AdmissionEvent|' || count(*) FROM d;

SELECT 'RLS|' || tag || '|' || val FROM rls_probe ORDER BY tag;

-- 1i. negative control. Back to the superuser, tenant A still in force, run the
--    exact read that returned 0 above. If it returns the B row here and 0 for
--    aass_app, the difference IS the policy. If both returned the same, the
--    probe would be measuring nothing.
RESET ROLE;
SELECT 'RLS|owner_cross_read|Application|'  || (SELECT count(*) FROM "Application"  WHERE id='${PREFIX}appB');
SELECT 'RLS|owner_cross_read|AdmissionEvent|' || (SELECT count(*) FROM "AdmissionEvent" WHERE id='${PREFIX}evB');

ROLLBACK;
`;

  const { ok: ran, stdout, stderr } = psql(OWNER, OWNER_PW, [
    '-v', 'ON_ERROR_STOP=1', '-f', '-',
  ], { input: script, tolerateFailure: true });

  check('the probe transaction ran to completion and rolled back', ran,
    stderr.trim() || stdout.trim());
  if (!ran) {
    throw new Error(`the RLS probe aborted:\n${stderr || stdout}`);
  }

  const t = parseTags(stdout);
  const zero = '0';

  /* ------------------------- 2. fail-closed when unset ------------------- */

  section('2. No tenant in force — every table fails closed');

  for (const table of TABLES) {
    checkEq(`with app.tenant_id unset, ${table} returns 0 rows`, t[`unset|${table}`], zero);
  }
  check('aass_app can still read Campus (the no-RLS exception the design needs)',
    Number(t['campus_readable|aass_app'] ?? '0') >= 2,
    `Campus count as aass_app = ${t['campus_readable|aass_app']}`);

  /* ------------------------ 3. the tenant boundary ----------------------- */

  section('3. With tenant A in force — its own row visible, B\u2019s invisible');

  for (const table of TABLES) {
    checkEq(`tenant A sees exactly its own ${table} row`, t[`tenantA_own|${table}`], '1');
  }
  for (const table of TABLES) {
    checkEq(`tenant A cannot see campus B\u2019s ${table} row by id`, t[`tenantA_hidesB|${table}`], zero);
  }
  for (const table of TABLES) {
    checkEq(`tenant B sees its own ${table} row (RLS narrows, it does not blank)`,
      t[`tenantB_own|${table}`], '1');
  }

  /* ------------------------- 4. the WITH CHECK half ---------------------- */

  section('4. Writing across the boundary is refused by WITH CHECK');

  for (const table of TABLES) {
    const val = t[`insert_foreign|${table}`];
    checkEq(`an INSERT for campus B while tenant A is in force raises SQLSTATE 42501 on ${table}`,
      val, '42501');
  }
  checkEq('an UPDATE of a foreign row affects 0 rows', t['update_foreign|Application'], zero);
  checkEq('an UPDATE of its own row still works (1 row)', t['update_own|Application'], '1');
  checkEq('a DELETE of a foreign row affects 0 rows', t['delete_foreign|Application'], zero);
  checkEq('a DELETE of its own row still works (1 row)', t['delete_own|AdmissionEvent'], '1');

  /* ------------------------- 5. the negative control --------------------- */

  section('5. Negative control — the same read as the superuser SUCCEEDS');

  // If these returned 0 like the app-role reads, the probe could not fail and
  // every "PASS" above would be worthless. This project has shipped a bug from
  // exactly that kind of probe; the control is not optional.
  checkEq('as aass_owner, tenant A can read campus B\u2019s Application row',
    t['owner_cross_read|Application'], '1');
  checkEq('as aass_owner, tenant A can read campus B\u2019s AdmissionEvent row',
    t['owner_cross_read|AdmissionEvent'], '1');
  check('the app role and the owner DISAGREE — the policies are what differs',
    t['owner_cross_read|Application'] !== t['tenantA_hidesB|Application'],
    `owner=${t['owner_cross_read|Application']} app=${t['tenantA_hidesB|Application']}`);

  /* ---------------------------- 6. no residue ---------------------------- */

  section('6. Nothing was left behind');

  // The transaction rolled back; this proves it from a fresh connection.
  const residue = ownerSql(
    `SELECT (SELECT count(*) FROM "AdmissionWindow" WHERE id LIKE '${PREFIX}%')
          + (SELECT count(*) FROM "AdmissionRequirement" WHERE id LIKE '${PREFIX}%')
          + (SELECT count(*) FROM "Application" WHERE id LIKE '${PREFIX}%')
          + (SELECT count(*) FROM "ApplicationDocument" WHERE id LIKE '${PREFIX}%')
          + (SELECT count(*) FROM "AdmissionEvent" WHERE id LIKE '${PREFIX}%')`,
  );
  checkEq('every fixture row was rolled back', residue, zero);

  /* ------------------------------ summary ------------------------------- */

  console.log(`\n\x1b[1m${passed} passed, ${failures.length} failed, ${skipped.length} skipped\x1b[0m`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const failure of failures) {
      console.log(`  - ${failure.name}`);
      if (failure.detail) console.log(`      ${String(failure.detail).split('\n')[0]}`);
    }
    process.exitCode = 1;
  }
  if (skipped.length) {
    console.log('\nSkipped (not counted as passes):');
    for (const item of skipped) console.log(`  - ${item.name}: ${item.reason}`);
  }
}

main().catch((error) => {
  console.error('\n\x1b[31mthe RLS probe could not run to completion\x1b[0m');
  console.error(error);
  process.exitCode = 1;
});
