#!/usr/bin/env node
/**
 * Verifies that NULL-campus network rows can only be written outside a tenant
 * session, while campus-scoped Announcement and AuditLog writes still work.
 * Runs only against the disposable PostgreSQL CI database.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const PSQL = process.env.PSQL ?? 'psql';
const DB = process.env.DB ?? 'ilearn_test';
const HOST = process.env.DB_HOST ?? '127.0.0.1';
const OWNER = process.env.DB_USER ?? 'postgres';
const OWNER_PW = process.env.PGPASSWORD ?? 'postgres';
const APP = process.env.APP_DB_USER ?? 'aass_app';
const APP_PW = process.env.APP_DB_PASSWORD ?? 'aass_app_pw';

let passed = 0;
const failures = [];

function run(user, password, sql) {
  try {
    const stdout = execFileSync(
      PSQL,
      ['-U', user, '-d', DB, '-h', HOST, '-t', '-A', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql],
      { env: { ...process.env, PGPASSWORD: password }, encoding: 'utf8' },
    );
    return { ok: true, stdout: stdout.trim(), error: '' };
  } catch (error) {
    return {
      ok: false,
      stdout: error.stdout ? String(error.stdout) : '',
      error: error.stderr ? String(error.stderr) : String(error.message ?? error),
    };
  }
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function appWrite(name, sql, expectedSuccess) {
  const result = run(APP, APP_PW, sql);
  check(name, result.ok === expectedSuccess, result.ok ? result.stdout : result.error);
}

async function main() {
  const campusId = run(OWNER, OWNER_PW,
    'SELECT id FROM "Campus" ORDER BY "createdAt" LIMIT 1').stdout;
  const actorId = run(OWNER, OWNER_PW,
    'SELECT id FROM "User" WHERE email = \'superadmin@aass.local\' LIMIT 1').stdout;
  const organizationId = run(OWNER, OWNER_PW,
    `SELECT COALESCE("organizationId", '') FROM "User" WHERE id = '${actorId}'`).stdout;
  check('seeded campus fixture exists', Boolean(campusId));
  check('seeded network actor fixture exists', Boolean(actorId));
  check('seeded network actor has an organization', Boolean(organizationId));
  if (!campusId || !actorId || !organizationId) throw new Error('Required synthetic CI fixtures are missing.');

  const flags = run(OWNER, OWNER_PW,
    `SELECT rolsuper::text || '|' || rolbypassrls::text FROM pg_roles WHERE rolname = '${APP}'`).stdout;
  check('runtime role exists and cannot bypass RLS', flags === 'false|false', flags);
  if (flags !== 'false|false') throw new Error('RLS probe must use a non-superuser, non-BYPASSRLS role.');

  const id = () => randomUUID().replace(/-/g, '');
  const campusAnnouncement = id();
  const campusAudit = id();
  const networkAnnouncement = id();
  const networkAudit = id();
  const deniedAnnouncement = id();
  const deniedAudit = id();

  const tenant = `BEGIN; SELECT set_config('app.tenant_id', '${campusId}', true);`;
  const end = ' ROLLBACK;';

  appWrite('campus session can insert its own campus announcement', `${tenant}
    INSERT INTO "Announcement" ("id","campusId","authorId","title","body","audience","pinned")
    VALUES ('${campusAnnouncement}','${campusId}','${actorId}','RLS probe','Synthetic campus row',ARRAY['ALL'],false);
    ${end}`, true);

  appWrite('campus session can insert its own campus audit event', `${tenant}
    INSERT INTO "AuditLog" ("id","campusId","userId","actorName","action","entity","entityId","meta")
    VALUES ('${campusAudit}','${campusId}','${actorId}','CI RLS','rls.probe','Probe','campus','{}'::jsonb);
    ${end}`, true);

  appWrite('campus session cannot create a network-wide announcement', `${tenant}
    INSERT INTO "Announcement" ("id","campusId","authorId","title","body","audience","pinned")
    VALUES ('${deniedAnnouncement}',NULL,'${actorId}','RLS denied','Must not become global',ARRAY['ALL'],false);
    COMMIT;`, false);

  appWrite('campus session cannot create a network-wide audit event', `${tenant}
    INSERT INTO "AuditLog" ("id","campusId","userId","actorName","action","entity","entityId","meta")
    VALUES ('${deniedAudit}',NULL,'${actorId}','CI RLS','rls.probe','Probe','network','{}'::jsonb);
    COMMIT;`, false);

  appWrite('tenant-less network session can insert a network-wide announcement', `BEGIN;
    INSERT INTO "Announcement" ("id","campusId","authorId","title","body","audience","pinned")
    VALUES ('${networkAnnouncement}',NULL,'${actorId}','RLS network probe','Synthetic network row',ARRAY['ALL'],false);
    ROLLBACK;`, true);

  appWrite('tenant-less network session can insert a network-wide audit event', `BEGIN;
    INSERT INTO "AuditLog" ("id","campusId","userId","organizationId","actorName","action","entity","entityId","meta")
    VALUES ('${networkAudit}',NULL,'${actorId}','${organizationId}','CI RLS','rls.probe','Probe','network','{}'::jsonb);
    ROLLBACK;`, true);

  // Read-boundary regression: campus sessions must not inherit network audit
  // rows, while an explicitly scoped network session can read only its org.
  const scopedAuditId = id();
  const campusEventAuditId = id();
  appWrite('network audit fixture can be inserted with its event-time organization',
    `INSERT INTO "AuditLog" ("id","campusId","userId","organizationId","actorName","action","entity","entityId","meta")
     VALUES ('${scopedAuditId}',NULL,'${actorId}','${organizationId}','CI RLS','rls.read.probe','Probe','network-read','{}'::jsonb);`,
    true);
  appWrite('campus audit fixture can retain its event-time organization snapshot',
    `BEGIN;
     SELECT set_config('app.tenant_id','${campusId}',true);
     INSERT INTO "AuditLog" ("id","campusId","userId","organizationId","actorName","action","entity","entityId","meta")
     VALUES ('${campusEventAuditId}','${campusId}','${actorId}','${organizationId}','CI RLS','rls.read.probe','Probe','campus-read','{}'::jsonb);
     COMMIT;`,
    true);
  const campusAuditRead = run(APP, APP_PW, `BEGIN;
    SELECT set_config('app.tenant_id','${campusId}',true);
    SELECT set_config('app.organization_id','${organizationId}',true);
    SELECT count(*) FROM "AuditLog" WHERE "id"='${scopedAuditId}';
    ROLLBACK;`);
  check('campus tenant cannot read network audit rows',
    campusAuditRead.ok && campusAuditRead.stdout.endsWith('0'),
    campusAuditRead.ok ? campusAuditRead.stdout : campusAuditRead.error);
  const ownCampusAuditRead = run(APP, APP_PW, `BEGIN;
    SELECT set_config('app.tenant_id','${campusId}',true);
    SELECT count(*) FROM "AuditLog" WHERE "id"='${campusEventAuditId}';
    ROLLBACK;`);
  check('campus tenant can read its own campus audit history',
    ownCampusAuditRead.ok && ownCampusAuditRead.stdout.endsWith('1'),
    ownCampusAuditRead.ok ? ownCampusAuditRead.stdout : ownCampusAuditRead.error);

  const networkAuditRead = run(APP, APP_PW, `BEGIN;
    SELECT set_config('app.organization_id','${organizationId}',true);
    SELECT count(*) FROM "AuditLog" WHERE "id" IN ('${scopedAuditId}','${campusEventAuditId}');
    ROLLBACK;`);

  check('network organization scope can read network and campus events from its organization',
    networkAuditRead.ok && networkAuditRead.stdout.endsWith('2'),
    networkAuditRead.ok ? networkAuditRead.stdout : networkAuditRead.error);

  const foreignOrgAuditRead = run(APP, APP_PW, `BEGIN;
    SELECT set_config('app.organization_id','not-the-event-organization',true);
    SELECT count(*) FROM "AuditLog" WHERE "id" IN ('${scopedAuditId}','${campusEventAuditId}');
    ROLLBACK;`);
  check('network organization scope cannot read another organization audit history',
    foreignOrgAuditRead.ok && foreignOrgAuditRead.stdout.endsWith('0'),
    foreignOrgAuditRead.ok ? foreignOrgAuditRead.stdout : foreignOrgAuditRead.error);

  const unscopedAuditRead = run(APP, APP_PW,
    `SELECT count(*) FROM "AuditLog" WHERE "id"='${scopedAuditId}'`);
  check('tenant-less session without organization scope cannot read network audit rows',
    unscopedAuditRead.ok && unscopedAuditRead.stdout.endsWith('0'),
    unscopedAuditRead.ok ? unscopedAuditRead.stdout : unscopedAuditRead.error);
  run(OWNER, OWNER_PW, `DELETE FROM "AuditLog" WHERE "id" IN ('${scopedAuditId}','${campusEventAuditId}')`);

  console.log(`\nNetwork NULL-scope RLS result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
