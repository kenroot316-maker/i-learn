#!/usr/bin/env node
/**
 * Transfer and multi-campus Guardian RLS integration probe.
 *
 * Runs only in disposable PostgreSQL CI after db:push, seed, least-privilege
 * role creation, and scripts/db/apply-rls.mjs. All fixtures are inserted and
 * tested in one transaction, which is rolled back even on assertion failure.
 */
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';

const { Client } = pg;
const OWNER = process.env.DB_USER ?? process.env.PGUSER ?? 'postgres';
const APP = process.env.APP_DB_USER ?? 'aass_app';
const client = new Client({
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 5432),
  database: process.env.PGDATABASE ?? process.env.DB ?? 'ilearn_test',
  user: OWNER,
  password: process.env.PGPASSWORD ?? 'postgres',
  application_name: 'ilearn-transfer-rls-probe',
});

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

async function rowCount(sql, values = []) {
  const result = await client.query(sql, values);
  return Number(result.rows[0]?.n ?? 0);
}

async function expectSqlError(name, sql, values, expectedCode) {
  await client.query('SAVEPOINT transfer_probe_denial');
  let error = null;
  try {
    await client.query(sql, values);
  } catch (caught) {
    error = caught;
  }
  await client.query('ROLLBACK TO SAVEPOINT transfer_probe_denial');
  await client.query('RELEASE SAVEPOINT transfer_probe_denial');
  check(name, error?.code === expectedCode, error
    ? `expected SQLSTATE ${expectedCode}, got ${error.code}: ${error.message}`
    : `expected SQLSTATE ${expectedCode}, statement unexpectedly succeeded`);
}

async function tenant(campusId) {
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [campusId]);
}

async function main() {
  console.log('\nI-LEARN student-transfer / GuardianCampusAccess RLS matrix');
  await client.connect();
  await client.query('BEGIN');

  const fixture = await client.query(`
    SELECT
      org.id AS "organizationId",
      source.id AS "sourceCampusId",
      destination.id AS "destinationCampusId",
      student.id AS "studentId",
      student."lrn" AS "studentLrnSnapshot",
      concat_ws(' ', person."firstName", person."middleName", person."lastName") AS "studentNameSnapshot",
      source.name AS "sourceCampusNameSnapshot",
      destination.name AS "destinationCampusNameSnapshot",
      source_section.name AS "sourceSectionNameSnapshot",
      source_year.code AS "sourceAcademicYearCodeSnapshot",
      CASE
        WHEN source_section."gradeLevel" IS NOT NULL
          THEN source_section."levelType"::text || ' · ' || source_section."gradeLevel"
        ELSE source_section."levelType"::text
      END AS "sourceLevelSnapshot",
      enrollment.id AS "sourceEnrollmentId",
      guardian.id AS "guardianId",
      guardian."userId" AS "parentUserId",
      requester.id AS "requesterId",
      requester.name AS "requesterName",
      requester.role::text AS "requesterRole"
    FROM "Campus" source
    JOIN "Organization" org ON org.id = source."organizationId"
    JOIN "Campus" destination
      ON destination."organizationId" = source."organizationId"
     AND destination.id <> source.id
     AND destination.status = 'ACTIVE'
    JOIN "Student" student ON student."campusId" = source.id
    JOIN "Person" person ON person.id = student."personId"
    JOIN "Enrollment" enrollment
      ON enrollment."studentId" = student.id
     AND enrollment."campusId" = source.id
     AND enrollment.status = 'ENROLLED'
    JOIN "Section" source_section ON source_section.id = enrollment."sectionId"
    JOIN "AcademicYear" source_year ON source_year.id = enrollment."academicYearId"
    JOIN "GuardianStudent" link ON link."studentId" = student.id
    JOIN "Guardian" guardian
      ON guardian.id = link."guardianId"
     AND guardian."campusId" = source.id
     AND guardian."userId" IS NOT NULL
    JOIN "User" requester
      ON requester."campusId" = source.id
     AND requester.role IN ('REGISTRAR', 'CAMPUS_ADMIN')
    WHERE source.status = 'ACTIVE'
    ORDER BY source.slug, destination.slug, student.id
    LIMIT 1
  `);
  if (!fixture.rows.length) {
    throw new Error('Seed must provide two active campuses in one organization, one enrolled student, one linked parent Guardian, and a source-campus Registrar/Admin.');
  }
  const f = fixture.rows[0];

  const thirdCampusId = `ci_transfer_third_${randomUUID().replaceAll('-', '')}`;
  const thirdCampusSlug = `ci-transfer-third-${randomUUID().replaceAll('-', '')}`;
  await client.query(`
    INSERT INTO "Campus"
      (id, "organizationId", name, slug, "levelTypes", "faithFormationEnabled", "createdAt", status)
    VALUES ($1, $2, 'CI Transfer Unrelated Campus', $3,
      ARRAY['JHS']::"AcademicLevelType"[], false, now(), 'ACTIVE')
  `, [thirdCampusId, f.organizationId, thirdCampusSlug]);

  const suffix = randomUUID().replaceAll('-', '');
  const transferId = `ci_transfer_${suffix}`;
  const eventId = `ci_transfer_event_${suffix}`;
  const packetId = `ci_transfer_packet_${suffix}`;
  const accessId = `ci_guardian_access_${suffix}`;
  const idempotencyKey = `ci-transfer-${suffix}`;
  const payload = { schemaVersion: 1, fixture: true, provenance: 'disposable-ci-only' };
  const payloadText = JSON.stringify(payload);
  const digest = createHash('sha256').update(payloadText).digest('hex');

  // The database trigger requires an explicit source-campus context even for
  // this owner-managed disposable fixture insert.
  await tenant(f.sourceCampusId);

  await client.query(`
    INSERT INTO "StudentTransfer"
      (id, "organizationId", "studentId", "sourceCampusId", "destinationCampusId",
       status, reason, "effectiveDate", "requestedById", "requestedByName", "requestedByRole",
       "idempotencyKey", "sourceEnrollmentId", "studentNameSnapshot", "studentLrnSnapshot",
       "sourceCampusNameSnapshot", "destinationCampusNameSnapshot", "sourceSectionNameSnapshot",
       "sourceAcademicYearCodeSnapshot", "sourceLevelSnapshot", "createdAt", "updatedAt")
    VALUES ($1,$2,$3,$4,$5,'REQUESTED','Disposable CI RLS probe',CURRENT_DATE,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now(),now())
  `, [
    transferId, f.organizationId, f.studentId, f.sourceCampusId,
    f.destinationCampusId, f.requesterId, f.requesterName, f.requesterRole,
    idempotencyKey, f.sourceEnrollmentId, f.studentNameSnapshot, f.studentLrnSnapshot,
    f.sourceCampusNameSnapshot, f.destinationCampusNameSnapshot,
    f.sourceSectionNameSnapshot, f.sourceAcademicYearCodeSnapshot, f.sourceLevelSnapshot,
  ]);
  await client.query(`
    INSERT INTO "StudentTransferEvent"
      (id, "transferId", sequence, "eventType", "toStatus",
       "actorUserId", "actorName", "actorRole", "createdAt")
    VALUES ($1,$2,1,'REQUESTED','REQUESTED',$3,$4,$5,now())
  `, [eventId, transferId, f.requesterId, f.requesterName, f.requesterRole]);

  await client.query(`
    INSERT INTO "StudentTransferPacket"
      (id, "transferId", "schemaVersion", payload, sha256, "generatedById", "generatedByName", "generatedAt")
    VALUES ($1,$2,1,$3::jsonb,$4,$5,$6,now())
  `, [packetId, transferId, payloadText, digest, f.requesterId, f.requesterName]);

  await client.query(`
    INSERT INTO "GuardianCampusAccess"
      (id, "guardianId", "userId", "campusId", "sourceTransferId", "createdAt")
    VALUES ($1,$2,$3,$4,$5,now())
  `, [accessId, f.guardianId, f.parentUserId, f.destinationCampusId, transferId]);

  const role = String(APP).replaceAll('"', '""');
  await client.query(`SET LOCAL ROLE "${role}"`);

  // Source/home tenant: transfer workflow visible, destination membership not.
  await tenant(f.sourceCampusId);
  check('source tenant sees the transfer aggregate',
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransfer" WHERE id=$1', [transferId]) === 1);
  check('source tenant sees its transfer event and packet',
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransferEvent" WHERE id=$1', [eventId]) === 1 &&
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransferPacket" WHERE id=$1', [packetId]) === 1);
  check('source tenant sees its home Guardian but not the destination membership row',
    await rowCount('SELECT count(*)::int AS n FROM "Guardian" WHERE id=$1', [f.guardianId]) === 1 &&
    await rowCount('SELECT count(*)::int AS n FROM "GuardianCampusAccess" WHERE id=$1', [accessId]) === 0);
  check('source tenant sees the Student and source Enrollment',
    await rowCount('SELECT count(*)::int AS n FROM "Student" WHERE id=$1', [f.studentId]) === 1 &&
    await rowCount('SELECT count(*)::int AS n FROM "Enrollment" WHERE id=$1', [f.sourceEnrollmentId]) === 1);

  // Destination sees only the allowed workflow/Guardian identity, never the
  // source-owned Student or Enrollment base rows.
  await tenant(f.destinationCampusId);
  check('destination tenant sees the transfer aggregate, event, and packet',
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransfer" WHERE id=$1', [transferId]) === 1 &&
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransferEvent" WHERE id=$1', [eventId]) === 1 &&
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransferPacket" WHERE id=$1', [packetId]) === 1);
  check('destination tenant sees only the explicitly granted Guardian and membership',
    await rowCount('SELECT count(*)::int AS n FROM "Guardian" WHERE id=$1', [f.guardianId]) === 1 &&
    await rowCount('SELECT count(*)::int AS n FROM "GuardianCampusAccess" WHERE id=$1', [accessId]) === 1);
  check('destination tenant cannot read the live source Student or Enrollment',
    await rowCount('SELECT count(*)::int AS n FROM "Student" WHERE id=$1', [f.studentId]) === 0 &&
    await rowCount('SELECT count(*)::int AS n FROM "Enrollment" WHERE id=$1', [f.sourceEnrollmentId]) === 0);

  // An unrelated third campus must not see the transfer tuple or parent identity.
  await tenant(thirdCampusId);
  check('unrelated campus cannot see transfer, event, or packet',
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransfer" WHERE id=$1', [transferId]) === 0 &&
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransferEvent" WHERE id=$1', [eventId]) === 0 &&
    await rowCount('SELECT count(*)::int AS n FROM "StudentTransferPacket" WHERE id=$1', [packetId]) === 0);
  check('unrelated campus cannot see Guardian or GuardianCampusAccess',
    await rowCount('SELECT count(*)::int AS n FROM "Guardian" WHERE id=$1', [f.guardianId]) === 0 &&
    await rowCount('SELECT count(*)::int AS n FROM "GuardianCampusAccess" WHERE id=$1', [accessId]) === 0);

  // RLS shares the transfer aggregate across campuses; it must not delegate actions.
  await tenant(f.destinationCampusId);
  await expectSqlError(
    'destination tenant cannot perform source-campus release',
    `UPDATE "StudentTransfer"
       SET status = 'SOURCE_RELEASED', "sourceReleasedAt" = now(),
           "sourceReleasedById" = $2, "sourceReleasedByName" = $3,
           "sourceReleasedByRole" = $4, "sourceDecisionNote" = 'Forged source release'
     WHERE id = $1`,
    [transferId, f.requesterId, f.requesterName, f.requesterRole],
    'P0001',
  );
  await tenant(f.sourceCampusId);
  await expectSqlError(
    'source tenant cannot perform destination rejection',
    `UPDATE "StudentTransfer"
       SET status = 'REJECTED', "destinationDecisionNote" = 'Forged destination rejection'
     WHERE id = $1`,
    [transferId],
    'P0001',
  );

  // Negative controls: cross-campus membership inserts, identity rewrites,
  // invalid direct completion, and event/packet edits are refused.
  await tenant(f.sourceCampusId);
  await expectSqlError(
    'source tenant cannot forge a destination GuardianCampusAccess row',
    `INSERT INTO "GuardianCampusAccess" (id,"guardianId","userId","campusId")
     VALUES ($1,$2,$3,$4)`,
    [`ci_forged_${suffix}`, f.guardianId, f.parentUserId, f.destinationCampusId],
    '42501',
  );
  await expectSqlError(
    'transfer identity/provenance cannot be rewritten',
    'UPDATE "StudentTransfer" SET "destinationCampusId"=$2 WHERE id=$1',
    [transferId, thirdCampusId],
    'P0001',
  );
  await expectSqlError(
    'REQUESTED cannot be promoted directly to COMPLETED',
    `UPDATE "StudentTransfer" SET status='COMPLETED' WHERE id=$1`,
    [transferId],
    'P0001',
  );
  await expectSqlError(
    'transfer events are append-only',
    'UPDATE "StudentTransferEvent" SET note=\'tampered\' WHERE id=$1',
    [eventId],
    'P0001',
  );
  await expectSqlError(
    'transfer packets are append-only',
    'DELETE FROM "StudentTransferPacket" WHERE id=$1',
    [packetId],
    'P0001',
  );

  // Simulate only the post-move row-visibility state inside this disposable
  // transaction. This is NOT the finalization implementation: the owner updates
  // prove existing FORCE RLS behavior after a Student moves. A real finalizer
  // must create the immutable transfer packet before this point.
  await client.query('RESET ROLE');
  await client.query(
    `UPDATE public."Enrollment" SET status = 'TRANSFERRED_OUT' WHERE id = $1`,
    [f.sourceEnrollmentId],
  );
  await client.query(
    `UPDATE public."Student" SET "campusId" = $2 WHERE id = $1`,
    [f.studentId, f.destinationCampusId],
  );
  await client.query(`SET LOCAL ROLE "${role}"`);

  await tenant(f.sourceCampusId);
  check('after a simulated move, source retains its TRANSFERRED_OUT enrollment but not the live Student',
    await rowCount(`SELECT count(*)::int AS n FROM "Enrollment" WHERE id=$1 AND status='TRANSFERRED_OUT'`, [f.sourceEnrollmentId]) === 1 &&
    await rowCount(`SELECT count(*)::int AS n FROM "Student" WHERE id=$1`, [f.studentId]) === 0);
  const sourceJoin = await client.query(`
    SELECT count(e.id)::int AS enrollment_rows, count(s.id)::int AS hydrated_students
    FROM "Enrollment" e
    LEFT JOIN "Student" s ON s.id = e."studentId"
    WHERE e.id = $1
  `, [f.sourceEnrollmentId]);
  check('source historical enrollment cannot hydrate the moved Student through RLS',
    Number(sourceJoin.rows[0]?.enrollment_rows) === 1 &&
    Number(sourceJoin.rows[0]?.hydrated_students) === 0,
    JSON.stringify(sourceJoin.rows[0]));
  check('source campus retains access to the immutable transfer archive packet',
    await rowCount(`SELECT count(*)::int AS n FROM "StudentTransferPacket" WHERE id=$1`, [packetId]) === 1);

  await tenant(f.destinationCampusId);
  check('destination sees the moved Student but not the source-campus historical Enrollment',
    await rowCount(`SELECT count(*)::int AS n FROM "Student" WHERE id=$1`, [f.studentId]) === 1 &&
    await rowCount(`SELECT count(*)::int AS n FROM "Enrollment" WHERE id=$1`, [f.sourceEnrollmentId]) === 0);
  check('destination can read the same immutable transfer archive packet',
    await rowCount(`SELECT count(*)::int AS n FROM "StudentTransferPacket" WHERE id=$1`, [packetId]) === 1);

  await tenant(thirdCampusId);
  check('unrelated campus still cannot read the moved Student, source Enrollment, or archive packet',
    await rowCount(`SELECT count(*)::int AS n FROM "Student" WHERE id=$1`, [f.studentId]) === 0 &&
    await rowCount(`SELECT count(*)::int AS n FROM "Enrollment" WHERE id=$1`, [f.sourceEnrollmentId]) === 0 &&
    await rowCount(`SELECT count(*)::int AS n FROM "StudentTransferPacket" WHERE id=$1`, [packetId]) === 0);

  await client.query('RESET ROLE');
  await client.query('ROLLBACK');

  // Verify the simulated move and enrollment status were fully rolled back
  // before checking that the disposable fixtures themselves left no residue.
  const restoredIdentity = await client.query(`
    SELECT s."campusId" AS campus_id, e.status::text AS enrollment_status
    FROM public."Student" s
    JOIN public."Enrollment" e ON e.id = $2 AND e."studentId" = s.id
    WHERE s.id = $1
  `, [f.studentId, f.sourceEnrollmentId]);
  check('post-move RLS simulation fully rolls back the Student and source Enrollment',
    restoredIdentity.rows.length === 1 &&
    restoredIdentity.rows[0].campus_id === f.sourceCampusId &&
    restoredIdentity.rows[0].enrollment_status === 'ENROLLED',
    JSON.stringify(restoredIdentity.rows[0] ?? null));


  // A fresh owner query proves all synthetic rows were rolled back.
  const residue = await client.query(`
    SELECT
      (SELECT count(*) FROM "StudentTransfer" WHERE id=$1) +
      (SELECT count(*) FROM "StudentTransferEvent" WHERE id=$2) +
      (SELECT count(*) FROM "StudentTransferPacket" WHERE id=$3) +
      (SELECT count(*) FROM "GuardianCampusAccess" WHERE id=$4) +
      (SELECT count(*) FROM "Campus" WHERE id=$5) AS n
  `, [transferId, eventId, packetId, accessId, thirdCampusId]);
  check('all synthetic transfer, membership, and campus rows were rolled back',
    Number(residue.rows[0].n) === 0, `residue count = ${residue.rows[0].n}`);

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main()
  .catch(async (error) => {
    try { await client.query('ROLLBACK'); } catch {}
    console.error('\nStudent-transfer RLS probe aborted:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try { await client.end(); } catch {}
  });
