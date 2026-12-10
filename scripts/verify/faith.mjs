#!/usr/bin/env node
/**
 * Faith Formation lifecycle and tenant-integrity matrix.
 *
 * Runs only against the disposable PostgreSQL service in GitHub Actions.
 * It uses seeded Main Campus and North Campus fixture accounts, then writes
 * synthetic sacrament/event/service-hour rows which CI reseeds afterward.
 */
import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = 'ChangeMe_123';
let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function message(response) {
  const value = response.body?.message;
  return Array.isArray(value) ? value.join('; ') : value ?? response.raw ?? '';
}

async function call(token, path, { tenantId, method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['x-tenant-id'] = tenantId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    payload = raw;
  }
  return { status: response.status, body: payload, raw };
}

function expectStatus(name, response, expected) {
  const ok = expected.includes(response.status);
  check(name, ok, `expected ${expected.join('/')} but got ${response.status}: ${message(response)}`);
  if (!ok) throw new Error(`${name} failed; stopping dependent Faith Formation checks.`);
  return response.body;
}

async function login(username) {
  const response = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password: PASSWORD },
  });
  if (response.status !== 200 || !response.body?.accessToken) {
    throw new Error(`Unable to authenticate seeded ${username}: ${response.status} ${message(response)}`);
  }
  return response.body;
}

async function main() {
  console.log('\nI-LEARN Faith Formation lifecycle and tenant-integrity matrix');
  // Migrate seeded legacy rows only in this disposable CI database before the
  // production-mode API attempts to decrypt the FFC register.
  execFileSync(process.execPath, ['scripts/db/backfill-sacraments.mjs', '--apply'], {
    stdio: 'inherit',
    env: process.env,
  });

  const [ffc, faculty, northAdmin, campusAdmin, superAdmin, maria, pedro] = await Promise.all([
    login('ffc'),
    login('faculty'),
    login('northadmin'),
    login('campusadmin'),
    login('superadmin'),
    login('maria'),
    login('pedro'),
  ]);

  const mariaProfile = expectStatus('Maria can resolve her own student identity for Faith attendance',
    await call(maria.accessToken, '/portal/me'), [200]);
  const pedroProfile = expectStatus('North Campus student can resolve his own student identity',
    await call(pedro.accessToken, '/portal/me'), [200]);
  const mariaId = mariaProfile.student?.id;
  const pedroId = pedroProfile.student?.id;
  check('seeded test identities resolve to distinct campus students',
    Boolean(mariaId && pedroId && mariaId !== pedroId));
  if (!mariaId || !pedroId) throw new Error('Seeded Maria/Pedro student profiles were incomplete.');

  /* ------------------------------- feature gate ----------------------------- */

  const overview = expectStatus('FFC can open the enabled Main Campus Faith Formation overview',
    await call(ffc.accessToken, '/faith/overview'), [200]);
  check('FFC overview returns the seeded sacrament, event and service-hour summaries',
    Number(overview.sacraments) >= 3 &&
    Number(overview.totalEvents) >= 2 &&
    Number(overview.approvedHours) >= 14);
  const adminOverview = expectStatus('Campus admin can see non-sacramental Faith Formation operations',
    await call(campusAdmin.accessToken, '/faith/overview'), [200]);
  check('Campus admin overview omits sacrament counts and categories',
    !Object.prototype.hasOwnProperty.call(adminOverview, 'sacraments') &&
    !Object.prototype.hasOwnProperty.call(adminOverview, 'sacramentsByType'));
  const superAdminOverview = expectStatus('Network admin can see non-sacramental Faith Formation operations',
    await call(superAdmin.accessToken, '/faith/overview', { tenantId: ffc.user.campusId }), [200]);
  check('Network admin overview omits sacrament counts and categories',
    !Object.prototype.hasOwnProperty.call(superAdminOverview, 'sacraments') &&
    !Object.prototype.hasOwnProperty.call(superAdminOverview, 'sacramentsByType'));

  check('ordinary faculty cannot enter the Faith Formation administration module',
    (await call(faculty.accessToken, '/faith/overview')).status === 403);
  check('North Campus admin is blocked because Faith Formation is disabled there',
    (await call(northAdmin.accessToken, '/faith/overview')).status === 403);
  check('Main Campus student portal exposes the enabled Faith Formation view',
    (await call(maria.accessToken, '/portal/me/faith')).status === 200);
  check('North Campus student portal respects the disabled Faith Formation gate',
    (await call(pedro.accessToken, '/portal/me/faith')).status === 403);

  const studentFaith = expectStatus('Main Campus student can read non-sacramental Faith Formation data',
    await call(maria.accessToken, '/portal/me/faith'), [200]);
  check('student self-service payload omits sacramental details pending approved disclosure policy',
    !Object.prototype.hasOwnProperty.call(studentFaith, 'sacraments'));
  check('student self-service still includes service-hour and event information',
    Array.isArray(studentFaith.logs) && Array.isArray(studentFaith.events));

  /* -------------------------------- sacraments ------------------------------- */

  const originalSacraments = expectStatus('FFC can read the campus sacrament register',
    await call(ffc.accessToken, '/faith/sacraments'), [200]);
  check('sacrament register contains the seeded campus records',
    originalSacraments.length >= 3 &&
    originalSacraments.every((row) => row.campusId === ffc.user.campusId));
  const mariaSacraments = expectStatus('FFC can search the encrypted register by student blind index',
    await call(ffc.accessToken, `/faith/sacraments?studentId=${encodeURIComponent(mariaId)}`), [200]);
  check('blind-index lookup returns Maria’s two seeded sacrament records',
    mariaSacraments.length === 2 &&
    mariaSacraments.every((row) => row.studentId === mariaId));
  const mariaBaptism = expectStatus('FFC can filter encrypted student records by sacrament type',
    await call(ffc.accessToken, `/faith/sacraments?studentId=${encodeURIComponent(mariaId)}&type=BAPTISM`), [200]);
  check('type filtering returns Maria’s expected Baptism record',
    mariaBaptism.length === 1 &&
    mariaBaptism[0].studentId === mariaId &&
    mariaBaptism[0].type === 'BAPTISM');
  check('Campus admin is denied access to individual sacramental records',
    (await call(campusAdmin.accessToken, '/faith/sacraments')).status === 403);
  check('Network admin is denied access to individual sacramental records',
    (await call(superAdmin.accessToken, '/faith/sacraments')).status === 403);
  check('ordinary faculty remains denied access to individual sacramental records',
    (await call(faculty.accessToken, '/faith/sacraments')).status === 403);

  const sacrament = expectStatus('FFC can record a new Confirmation sacrament for Maria',
    await call(ffc.accessToken, '/faith/sacraments', {
      method: 'POST',
      body: {
        studentId: mariaId,
        type: 'CONFIRMATION',
        churchName: 'CI Main Chapel',
        date: '2026-10-10',
        officiant: 'CI Faith Formation Officer',
        notes: 'Synthetic integration fixture only.',
      },
    }), [201]);
  check('new sacrament is bound to Maria and the caller campus',
    sacrament.studentId === mariaId &&
    sacrament.campusId === ffc.user.campusId &&
    sacrament.type === 'CONFIRMATION' &&
    sacrament.student?.id === mariaId);
  check('sacrament API response omits ciphertext and blind-index storage fields',
    !Object.prototype.hasOwnProperty.call(sacrament, 'encryptedData') &&
    !Object.prototype.hasOwnProperty.call(sacrament, 'studentLookupHash') &&
    !Object.prototype.hasOwnProperty.call(sacrament, 'legacyStudentId'));

  let storage = '';
  try {
    const psql = process.env.PSQL_BIN || process.env.PSQL || 'psql';
    const query = `SELECT
      ("encryptedData" IS NOT NULL)::text || '|' ||
      ("studentLookupHash" IS NOT NULL)::text || '|' ||
      ("studentId" IS NULL)::text || '|' ||
      ("type" IS NULL)::text || '|' ||
      ("churchName" IS NULL)::text || '|' ||
      ("date" IS NULL)::text || '|' ||
      ("officiant" IS NULL)::text || '|' ||
      ("notes" IS NULL)::text || '|' ||
      COALESCE("encryptedData", '')
      FROM "SacramentRecord" WHERE id = '${String(sacrament.id).replaceAll("'", "''")}'`;
    storage = execFileSync(psql, [
      '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', query,
    ], { encoding: 'utf8', env: process.env }).trim();
  } catch (error) {
    check('database confirms new sacramental ciphertext storage', false,
      String(error?.stderr ?? error?.message ?? error));
  }
  const storageParts = storage.split('|');
  check('database stores ciphertext and a blind index, not student or sacrament fields in plaintext',
    storageParts.length >= 9 &&
    storageParts.slice(0, 8).every((value) => value === 'true') &&
    !storageParts[8].includes('CI Main Chapel') &&
    !storageParts[8].includes('CI Faith Formation Officer') &&
    !storageParts[8].includes('Synthetic integration fixture only.'));

  const oversizedUpdate = await call(ffc.accessToken,
    `/faith/sacraments/${encodeURIComponent(sacrament.id)}`, {
      method: 'PATCH',
      body: { notes: 'x'.repeat(501) },
    });
  check('FFC cannot store sacramental notes beyond the 500-character limit',
    oversizedUpdate.status === 400,
    `received ${oversizedUpdate.status}: ${message(oversizedUpdate)}`);


  // Exercise immutability as the restricted runtime role, with the campus
  // context set exactly as it is for a tenant-scoped API request.
  let auditMutationError = '';
  try {
    const psql = process.env.PSQL_BIN || process.env.PSQL || 'psql';
    const campusId = String(ffc.user.campusId).replaceAll("'", "''");
    const recordId = String(sacrament.id).replaceAll("'", "''");
    const query = `BEGIN;
      SELECT set_config('app.tenant_id', '${campusId}', true);
      WITH target AS (
        SELECT id FROM "AuditLog"
        WHERE "campusId" = '${campusId}'
          AND "action" LIKE 'sacrament.%'
          AND "entityId" = '${recordId}'
        ORDER BY "createdAt" DESC LIMIT 1
      )
      UPDATE "AuditLog" AS log
      SET "actorName" = log."actorName" || ' altered'
      FROM target WHERE log.id = target.id;
      ROLLBACK;`;
    execFileSync(psql, [
      '-X', '-v', 'ON_ERROR_STOP=1', '-c', query,
    ], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PGUSER: process.env.APP_DB_USER || 'aass_app',
        PGPASSWORD: process.env.APP_DB_PASSWORD || 'aass_app_pw',
      },
    });
  } catch (error) {
    auditMutationError = String(error?.stderr ?? error?.message ?? error);
  }
  check('sacramental audit entries cannot be changed by the restricted database role',
    auditMutationError.includes('sacramental audit records are append-only'),
    auditMutationError || 'update was not rejected');

  // TRUNCATE is not covered by row-level triggers. Exercise its statement-level
  // guard and the runtime role's DDL boundary only against the explicitly named
  // disposable loopback CI databases.
  const auditProbeHost = (process.env.PGHOST ?? '').toLowerCase();
  const auditProbeDatabase = process.env.PGDATABASE ?? '';
  const auditProbeAllowed =
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.NODE_ENV === 'test' &&
    ['127.0.0.1', 'localhost', '::1'].includes(auditProbeHost) &&
    ['ilearn_test', 'ilearn_faith_privacy'].includes(auditProbeDatabase);

  if (auditProbeAllowed) {
    let auditTruncateError = '';
    try {
      const psql = process.env.PSQL_BIN || process.env.PSQL || 'psql';
      execFileSync(psql, [
        '-X', '-v', 'ON_ERROR_STOP=1', '-c',
        'BEGIN; TRUNCATE TABLE "AuditLog"; ROLLBACK;',
      ], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PGUSER: process.env.APP_DB_USER || 'aass_app',
          PGPASSWORD: process.env.APP_DB_PASSWORD || 'aass_app_pw',
        },
      });
    } catch (error) {
      auditTruncateError = String(error?.stderr ?? error?.message ?? error);
    }
    check('AuditLog TRUNCATE is blocked through the runtime role',
      auditTruncateError.includes('sacramental audit records are append-only'),
      auditTruncateError || 'TRUNCATE was not rejected');

    let auditDdlError = '';
    try {
      const psql = process.env.PSQL_BIN || process.env.PSQL || 'psql';
      execFileSync(psql, [
        '-X', '-v', 'ON_ERROR_STOP=1', '-c',
        'ALTER TABLE "AuditLog" DISABLE TRIGGER sacrament_audit_append_only;',
      ], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PGUSER: process.env.APP_DB_USER || 'aass_app',
          PGPASSWORD: process.env.APP_DB_PASSWORD || 'aass_app_pw',
        },
      });
    } catch (error) {
      auditDdlError = String(error?.stderr ?? error?.message ?? error);
    }
    check('runtime database role cannot disable the sacramental audit trigger',
      /must be owner of table|must be owner/i.test(auditDdlError),
      auditDdlError || 'trigger-disable DDL unexpectedly succeeded');
  } else {
    console.log('  SKIP  AuditLog TRUNCATE probe is restricted to disposable loopback GitHub Actions databases.');
  }

  const updatedSacrament = expectStatus('FFC can update a sacrament record',
    await call(ffc.accessToken, `/faith/sacraments/${encodeURIComponent(sacrament.id)}`, {
      method: 'PATCH',
      body: { churchName: 'CI Verified Parish', notes: 'Updated by Faith Formation CI.' },
    }), [200]);
  check('sacrament update persists the corrected parish and note',
    updatedSacrament.churchName === 'CI Verified Parish' &&
    updatedSacrament.notes === 'Updated by Faith Formation CI.');

  const removedSacrament = expectStatus('FFC can remove a test sacrament record',
    await call(ffc.accessToken, `/faith/sacraments/${encodeURIComponent(sacrament.id)}`, {
      method: 'DELETE',
    }), [200]);
  check('sacrament deletion is acknowledged', removedSacrament.ok === true);

  check('Faculty cannot create sacrament records',
    (await call(faculty.accessToken, '/faith/sacraments', {
      method: 'POST',
      body: { studentId: mariaId, type: 'BAPTISM' },
    })).status === 403);

  /* --------------------------------- events --------------------------------- */

  const event = expectStatus('FFC can create a Formation of Faith event',
    await call(ffc.accessToken, '/faith/events', {
      method: 'POST',
      body: {
        title: 'CI Faith Formation Attendance Check',
        kind: 'SERVICE',
        startsAt: '2026-12-20T08:00:00.000Z',
        endsAt: '2026-12-20T10:00:00.000Z',
        location: 'CI Test Chapel',
        description: 'Synthetic event created in disposable CI only.',
      },
    }), [201]);
  check('new event is assigned to the Main Campus and preserves its kind',
    event.campusId === ffc.user.campusId &&
    event.kind === 'SERVICE' &&
    event.title === 'CI Faith Formation Attendance Check');

  const updatedEvent = expectStatus('FFC can update its event metadata',
    await call(ffc.accessToken, `/faith/events/${encodeURIComponent(event.id)}`, {
      method: 'PATCH',
      body: { title: 'CI Faith Formation Attendance Check — Updated' },
    }), [200]);
  check('event title update persists', updatedEvent.title.endsWith('Updated'));

  const rosterBefore = expectStatus('FFC can open the event attendance roster',
    await call(ffc.accessToken, `/faith/events/${encodeURIComponent(event.id)}/attendance`), [200]);
  check('the roster includes Maria and excludes students from North Campus',
    rosterBefore.roster?.some((row) => row.studentId === mariaId) &&
    !rosterBefore.roster?.some((row) => row.studentId === pedroId));

  const savedAttendance = expectStatus('FFC can record event attendance for local students',
    await call(ffc.accessToken, `/faith/events/${encodeURIComponent(event.id)}/attendance`, {
      method: 'PUT',
      body: {
        entries: [
          { studentId: mariaId, attended: true, note: 'CI present' },
          { studentId: (rosterBefore.roster ?? []).find((row) => row.studentId !== mariaId)?.studentId,
            attended: false, note: 'CI absent' },
        ],
      },
    }), [200]);
  check('event attendance saves one present and one absent learner',
    savedAttendance.ok === true && savedAttendance.saved === 2);

  const rosterAfter = expectStatus('event attendance reloads after the save',
    await call(ffc.accessToken, `/faith/events/${encodeURIComponent(event.id)}/attendance`), [200]);
  const mariaAttendance = rosterAfter.roster?.find((row) => row.studentId === mariaId);
  check('event attendance persists Maria as present with the CI note',
    mariaAttendance?.attended === true && mariaAttendance?.note === 'CI present');

  const beforeForeignWrite = rosterAfter.roster?.length ?? 0;
  const foreignAttendance = await call(ffc.accessToken,
    `/faith/events/${encodeURIComponent(event.id)}/attendance`, {
      method: 'PUT',
      body: { entries: [{ studentId: pedroId, attended: true, note: 'Cross-campus probe' }] },
    });
  check('Main Campus FFC cannot attach a North Campus student to a Main Campus event',
    foreignAttendance.status === 404,
    `received ${foreignAttendance.status}: ${message(foreignAttendance)}`);

  const rosterAfterForeignProbe = expectStatus('roster remains readable after the rejected cross-campus write',
    await call(ffc.accessToken, `/faith/events/${encodeURIComponent(event.id)}/attendance`), [200]);
  check('the rejected foreign student is not present in the Main Campus roster',
    rosterAfterForeignProbe.roster?.length === beforeForeignWrite &&
    !rosterAfterForeignProbe.roster?.some((row) => row.studentId === pedroId));

  const eventList = expectStatus('FFC can reload the event list with attendance counts',
    await call(ffc.accessToken, '/faith/events'), [200]);
  check('event list counts only attended learners for the new event',
    eventList.find((row) => row.id === event.id)?.attendanceCount === 1);

  /* ------------------------------- service hours ----------------------------- */

  const createdLog = expectStatus('FFC can record a new Maria service-hour log',
    await call(ffc.accessToken, '/faith/service-logs', {
      method: 'POST',
      body: {
        studentId: mariaId,
        date: '2026-11-18',
        hours: 2.5,
        description: 'CI synthetic community service activity.',
      },
    }), [201]);
  check('new service log begins pending and is bound to the right student',
    createdLog.studentId === mariaId &&
    createdLog.campusId === ffc.user.campusId &&
    createdLog.status === 'PENDING' &&
    Number(createdLog.hours) === 2.5);

  check('FFC cannot submit a service log for a student in another campus',
    (await call(ffc.accessToken, '/faith/service-logs', {
      method: 'POST',
      body: {
        studentId: pedroId,
        date: '2026-11-18',
        hours: 1,
        description: 'Cross-campus service-log probe.',
      },
    })).status === 404);

  const approvedLog = expectStatus('FFC can review and approve a pending service log',
    await call(ffc.accessToken, `/faith/service-logs/${encodeURIComponent(createdLog.id)}/review`, {
      method: 'POST',
      body: { status: 'APPROVED', reviewNote: 'Verified by Faith Formation CI.' },
    }), [201]);
  check('service-hour approval stores the review status and note',
    approvedLog.status === 'APPROVED' &&
    approvedLog.reviewNote === 'Verified by Faith Formation CI.');

  const pendingLogs = expectStatus('FFC can filter the service log queue',
    await call(ffc.accessToken, '/faith/service-logs?status=PENDING'), [200]);
  check('approved service log no longer appears in the pending queue',
    !pendingLogs.some((row) => row.id === createdLog.id));

  const reports = expectStatus('FFC can open Faith Formation reports',
    await call(ffc.accessToken, '/faith/reports'), [200]);
  const mariaHours = reports.serviceHours?.find((row) => row.studentId === mariaId);
  check('reports aggregate Maria’s approved hours after the new service log',
    Number(mariaHours?.approved) === 10.5);
  check('FFC report includes the decrypted sacrament category',
    reports.sacramentsByType?.some((row) => row.type === 'BAPTISM' && row.count >= 1));

  const adminReports = expectStatus('Campus admin can open operational Faith Formation reports',
    await call(campusAdmin.accessToken, '/faith/reports'), [200]);
  check('Campus admin report does not include sacrament categories',
    !Object.prototype.hasOwnProperty.call(adminReports, 'sacramentsByType'));

  const networkReports = expectStatus('Network admin can open operational Faith Formation reports',
    await call(superAdmin.accessToken, '/faith/reports', { tenantId: ffc.user.campusId }), [200]);
  check('Network admin report does not include sacrament categories',
    !Object.prototype.hasOwnProperty.call(networkReports, 'sacramentsByType'));

  console.log(`\nFaith Formation integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
