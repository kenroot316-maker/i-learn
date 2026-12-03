#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * Inter-campus transfer request/review lifecycle matrix.
 *
 * Runs only against the disposable seeded PostgreSQL database in CI. It does
 * not move students or create destination enrollments; READY_TO_FINALIZE is a
 * review gate only.
 */
const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = process.env.AASS_PASSWORD;
if (!PASSWORD) throw new Error('AASS_PASSWORD must be provided by the CI environment.');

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

async function call(token, path, { method = 'GET', body, tenantId } = {}) {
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

async function login(username) {
  const response = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password: PASSWORD },
  });
  if (response.status !== 200 || !response.body?.accessToken) {
    throw new Error(`login failed for ${username}: ${response.status} ${message(response)}`);
  }
  return { token: response.body.accessToken, user: response.body.user };
}

function requireStatus(name, response, expected) {
  if (!expected.includes(response.status)) {
    check(name, false, `expected ${expected.join('/')} got ${response.status}: ${message(response)}`);
    throw new Error(`${name} failed; stopping dependent transfer checks.`);
  }
  check(name, true);
  return response.body;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

async function expectDatabaseRejection(database, name, statement, values = []) {
  await database.query('BEGIN');
  try {
    await database.query(statement, values);
    await database.query('COMMIT');
    check(name, false, 'the database accepted a forbidden transfer-ledger mutation');
  } catch (error) {
    await database.query('ROLLBACK').catch(() => undefined);
    check(name, true);
  }
}

async function expectTenantDatabaseRejection(database, tenantId, name, statement, values, expectedMessage) {
  await database.query('BEGIN');
  try {
    await database.query('SET LOCAL ROLE "aass_app"');
    await database.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    await database.query(statement, values);
    await database.query('COMMIT');
    check(name, false, 'the database accepted a lifecycle action from the wrong campus');
  } catch (error) {
    await database.query('ROLLBACK').catch(() => undefined);
    const message = String(error?.message ?? error);
    check(name, error?.code === 'P0001' && message.includes(expectedMessage),
      `expected tenant-bound trigger rejection containing "${expectedMessage}", got ${error?.code}: ${message}`);
  }
}

async function main() {
  console.log('\nI-LEARN inter-campus student-transfer lifecycle integration matrix');

  // Keep each authentication batch below the shared per-IP login ceiling.
  const [registrar, northAdmin, parent, faculty, superAdmin] = await Promise.all([
    login('registrar'),
    login('northadmin'),
    login('parent'),
    login('faculty'),
    login('superadmin'),
  ]);
  // parent2 is deliberately linked to Angel, not Maria. Authenticate it only
  // after the shared login throttle resets so the negative privacy probe does
  // not make the rest of this disposable suite rate-limit sensitive.
  await new Promise((resolve) => setTimeout(resolve, 65_000));
  const unrelatedParent = await login('parent2');

  const db = new pg.Client({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    database: process.env.PGDATABASE ?? process.env.DB ?? 'ilearn_test',
    user: process.env.DB_USER ?? process.env.PGUSER ?? 'postgres',
    password: process.env.PGPASSWORD ?? 'postgres',
    application_name: 'ilearn-student-transfer-workflow-ci',
  });
  await db.connect();

  async function fixture(email) {
    const result = await db.query(`
      SELECT
        s.id AS "studentId",
        e.id AS "sourceEnrollmentId",
        src.id AS "sourceCampusId",
        dst.id AS "destinationCampusId",
        target_year.id AS "targetAcademicYearId",
        target_section.id AS "targetSectionId",
        source_section.id AS "sourceSectionId"
      FROM "Student" s
      JOIN "Person" p ON p.id = s."personId"
      JOIN "Enrollment" e
        ON e."studentId" = s.id
       AND e."campusId" = s."campusId"
       AND e.status = 'ENROLLED'
      JOIN "Campus" src ON src.id = s."campusId" AND src.slug = 'hr-main'
      JOIN "Campus" dst ON dst.slug = 'hr-north' AND dst.status = 'ACTIVE'
      JOIN "AcademicYear" target_year
        ON target_year."campusId" = dst.id AND target_year.code = '2026-2027'
      JOIN "Section" target_section
        ON target_section."campusId" = dst.id
       AND target_section."academicYearId" = target_year.id
       AND target_section.name = 'Kalachuchi'
      JOIN "Section" source_section ON source_section.id = e."sectionId"
      WHERE p.email = $1
      LIMIT 1
    `, [email]);
    if (!result.rows.length) throw new Error(`Missing seeded source/destination transfer fixture for ${email}.`);
    return result.rows[0];
  }

  try {
    const maria = await fixture('maria@aass.local');
    const juan = await fixture('juan@aass.local');
    check('seeded Maria and Juan have active hr-main enrollment and destination Kalachuchi target', true);

    const registrarDestinations = requireStatus(
      'source registrar can list same-organization active destination campuses',
      await call(registrar.token, '/student-transfers/destinations'),
      [200],
    );
    check('destination choices include North Campus and exclude the current source campus',
      Array.isArray(registrarDestinations) &&
      registrarDestinations.some((campus) => campus.id === maria.destinationCampusId) &&
      !registrarDestinations.some((campus) => campus.id === maria.sourceCampusId) &&
      registrarDestinations.every((campus) => campus.id && campus.name));

    const northAdminDestinations = requireStatus(
      'destination campus admin can list its same-organization active destinations',
      await call(northAdmin.token, '/student-transfers/destinations'),
      [200],
    );
    check('destination campus admin sees Main Campus but not its own North Campus',
      Array.isArray(northAdminDestinations) &&
      northAdminDestinations.some((campus) => campus.id === maria.sourceCampusId) &&
      !northAdminDestinations.some((campus) => campus.id === maria.destinationCampusId));

    const superAdminDestinations = requireStatus(
      'Super Admin can list destinations after explicitly selecting a campus tenant',
      await call(superAdmin.token, '/student-transfers/destinations', { tenantId: maria.sourceCampusId }),
      [200],
    );
    check('Super Admin destination list is scoped to the selected source organization',
      Array.isArray(superAdminDestinations) &&
      superAdminDestinations.some((campus) => campus.id === maria.destinationCampusId) &&
      !superAdminDestinations.some((campus) => campus.id === maria.sourceCampusId));

    check('faculty cannot enumerate transfer destination campuses',
      (await call(faculty.token, '/student-transfers/destinations')).status === 403);
    check('parent cannot enumerate transfer destination campuses',
      (await call(parent.token, '/student-transfers/destinations')).status === 403);

    const mariaKey = `ci-maria-${randomUUID()}`;
    const mariaRequestBody = {
      destinationCampusId: maria.destinationCampusId,
      studentId: maria.studentId,
      sourceEnrollmentId: maria.sourceEnrollmentId,
      reason: 'Family relocation: CI transfer workflow verification.',
      effectiveDate: '2026-12-15',
      idempotencyKey: mariaKey,
      requestNote: 'Synthetic CI fixture only.',
    };

    check('parent cannot create a campus transfer request',
      (await call(parent.token, '/student-transfers', {
        method: 'POST', body: mariaRequestBody,
      })).status === 403);
    check('faculty cannot create a campus transfer request',
      (await call(faculty.token, '/student-transfers', {
        method: 'POST', body: mariaRequestBody,
      })).status === 403);

    const mariaRequest = requireStatus(
      'source registrar can create a new transfer request',
      await call(registrar.token, '/student-transfers', {
        method: 'POST', body: mariaRequestBody,
      }),
      [201],
    );
    check('request starts at REQUESTED and requires guardian acknowledgement when DOB is absent',
      mariaRequest.status === 'REQUESTED' &&
      mariaRequest.guardianConsentRequired === true &&
      mariaRequest.studentId === maria.studentId &&
      mariaRequest.sourceCampusId === maria.sourceCampusId &&
      mariaRequest.destinationCampusId === maria.destinationCampusId &&
      Boolean(mariaRequest.studentNameSnapshot?.trim()) &&
      Boolean(mariaRequest.sourceCampusNameSnapshot?.trim()) &&
      Boolean(mariaRequest.destinationCampusNameSnapshot?.trim()) &&
      Boolean(mariaRequest.sourceSectionNameSnapshot?.trim()) &&
      Boolean(mariaRequest.sourceAcademicYearCodeSnapshot?.trim()) &&
      Boolean(mariaRequest.sourceLevelSnapshot?.trim()));

    const replay = requireStatus(
      'retrying the same idempotency key returns the original transfer',
      await call(registrar.token, '/student-transfers', {
        method: 'POST', body: mariaRequestBody,
      }),
      [201],
    );
    check('request retry does not create a second transfer ledger row',
      replay.id === mariaRequest.id && replay.idempotentReplay === true);

    check('reusing an idempotency key for a different student is rejected',
      (await call(registrar.token, '/student-transfers', {
        method: 'POST',
        body: {
          ...mariaRequestBody,
          studentId: juan.studentId,
          sourceEnrollmentId: juan.sourceEnrollmentId,
        },
      })).status === 409);

    check('one student cannot have two simultaneous open transfer requests',
      (await call(registrar.token, '/student-transfers', {
        method: 'POST',
        body: { ...mariaRequestBody, idempotencyKey: `${mariaKey}-second` },
      })).status === 409);

    const sourceList = requireStatus(
      'source registrar can list its transfer ledger',
      await call(registrar.token, '/student-transfers'),
      [200],
    );
    const sourceSummary = asArray(sourceList).find((item) => item.id === mariaRequest.id);
    check('source ledger contains the request with its immutable display snapshots',
      Boolean(sourceSummary) &&
      sourceSummary.studentNameSnapshot === mariaRequest.studentNameSnapshot &&
      sourceSummary.studentLrnSnapshot === mariaRequest.studentLrnSnapshot &&
      sourceSummary.sourceCampusNameSnapshot === mariaRequest.sourceCampusNameSnapshot &&
      sourceSummary.destinationCampusNameSnapshot === mariaRequest.destinationCampusNameSnapshot &&
      sourceSummary.sourceSectionNameSnapshot === mariaRequest.sourceSectionNameSnapshot &&
      sourceSummary.sourceAcademicYearCodeSnapshot === mariaRequest.sourceAcademicYearCodeSnapshot &&
      sourceSummary.sourceLevelSnapshot === mariaRequest.sourceLevelSnapshot);

    const destinationList = requireStatus(
      'destination campus admin can see the same transfer aggregate',
      await call(northAdmin.token, '/student-transfers'),
      [200],
    );
    const destinationSummary = asArray(destinationList).find((item) => item.id === mariaRequest.id);
    check('destination ledger sees the same minimal snapshots without live student/enrollment joins',
      Boolean(destinationSummary) &&
      destinationSummary.studentNameSnapshot === mariaRequest.studentNameSnapshot &&
      destinationSummary.studentLrnSnapshot === mariaRequest.studentLrnSnapshot &&
      destinationSummary.sourceCampusNameSnapshot === mariaRequest.sourceCampusNameSnapshot &&
      destinationSummary.destinationCampusNameSnapshot === mariaRequest.destinationCampusNameSnapshot &&
      destinationSummary.sourceSectionNameSnapshot === mariaRequest.sourceSectionNameSnapshot &&
      destinationSummary.sourceAcademicYearCodeSnapshot === mariaRequest.sourceAcademicYearCodeSnapshot &&
      destinationSummary.sourceLevelSnapshot === mariaRequest.sourceLevelSnapshot &&
      !('student' in destinationSummary) &&
      !('sourceEnrollment' in destinationSummary));

    check('destination cannot perform source-side release',
      (await call(northAdmin.token, `/student-transfers/${mariaRequest.id}/source-release`, {
        method: 'POST', body: { decisionNote: 'Must not be allowed.' },
      })).status === 403);

    const release = requireStatus(
      'source registrar can release the transfer',
      await call(registrar.token, `/student-transfers/${mariaRequest.id}/source-release`, {
        method: 'POST', body: { decisionNote: 'Source record verified and released.' },
      }),
      [201],
    );
    check('source release moves only the workflow to SOURCE_RELEASED',
      release.status === 'SOURCE_RELEASED' && release.sourceReleasedById === registrar.user.id);

    check('destination cannot choose a source-campus section as its target',
      (await call(northAdmin.token, `/student-transfers/${mariaRequest.id}/accept`, {
        method: 'POST',
        body: {
          targetAcademicYearId: maria.targetAcademicYearId,
          targetSectionId: maria.sourceSectionId,
          decisionNote: 'Invalid source campus target.',
        },
      })).status === 400);

    const accepted = requireStatus(
      'destination campus admin can accept with a destination-owned section and year',
      await call(northAdmin.token, `/student-transfers/${mariaRequest.id}/accept`, {
        method: 'POST',
        body: {
          targetAcademicYearId: maria.targetAcademicYearId,
          targetSectionId: maria.targetSectionId,
          decisionNote: 'Destination has capacity and accepted the student.',
        },
      }),
      [201],
    );
    check('destination acceptance waits for mandatory guardian acknowledgement',
      accepted.status === 'DESTINATION_ACCEPTED' &&
      accepted.targetSectionId === maria.targetSectionId &&
      accepted.targetAcademicYearId === maria.targetAcademicYearId &&
      accepted.targetSectionNameSnapshot === 'Kalachuchi' &&
      accepted.targetAcademicYearCodeSnapshot === '2026-2027' &&
      accepted.guardianConsentRequired === true);

    await expectTenantDatabaseRejection(
      db,
      maria.destinationCampusId,
      'destination tenant cannot forge the source-campus guardian acknowledgement',
      `UPDATE "StudentTransfer"
         SET status = 'READY_TO_FINALIZE', "guardianAcknowledgedAt" = now(),
             "guardianAcknowledgedById" = $2, "guardianAcknowledgedByName" = 'Forged guardian',
             "guardianAcknowledgementNote" = 'Forged acknowledgement'
       WHERE id = $1`,
      [mariaRequest.id, parent.user.id],
      'Guardian acknowledgement must be recorded in the source-campus context',
    );

    const parentView = requireStatus(
      'linked parent can read the consent summary for their own child',
      await call(parent.token, `/student-transfers/${mariaRequest.id}/guardian-view`),
      [200],
    );
    check('parent consent view contains the child, destination, reason and effective date',
      Boolean(parentView.childName) &&
      parentView.sourceCampusName &&
      parentView.destinationCampusName &&
      parentView.reason === mariaRequestBody.reason &&
      parentView.effectiveDate === mariaRequestBody.effectiveDate &&
      parentView.status === 'DESTINATION_ACCEPTED' &&
      parentView.canAcknowledge === true);
    check('parent consent view omits office-only student, enrollment and event identifiers',
      !('studentId' in parentView) &&
      !('sourceEnrollmentId' in parentView) &&
      !('destinationEnrollmentId' in parentView) &&
      !('events' in parentView));
    check('faculty cannot read a parent consent summary',
      (await call(faculty.token, `/student-transfers/${mariaRequest.id}/guardian-view`)).status === 403);
    check('linked parent cannot probe a nonexistent transfer',
      (await call(parent.token, `/student-transfers/${randomUUID()}/guardian-view`)).status === 404);
    check('unrelated parent cannot read an existing transfer for another family',
      (await call(unrelatedParent.token, `/student-transfers/${mariaRequest.id}/guardian-view`)).status === 404);
    check('unrelated parent cannot distinguish or acknowledge another family\'s existing transfer',
      (await call(unrelatedParent.token, `/student-transfers/${mariaRequest.id}/guardian-acknowledge`, {
        method: 'POST',
        body: { acknowledgementNote: 'Unrelated guardian must not acknowledge this child.' },
      })).status === 404);

    const parentPending = requireStatus(
      'linked parent can list pending consent requests for their own children',
      await call(parent.token, '/student-transfers/guardian-pending'),
      [200],
    );
    check('parent inbox contains Maria pending consent with only the consent summary fields',
      Array.isArray(parentPending) &&
      parentPending.length === 1 &&
      parentPending[0].id === mariaRequest.id &&
      Boolean(parentPending[0].childName) &&
      parentPending[0].destinationCampusName &&
      parentPending[0].reason === mariaRequestBody.reason &&
      parentPending[0].effectiveDate === mariaRequestBody.effectiveDate &&
      parentPending[0].canAcknowledge === true &&
      !('studentId' in parentPending[0]) &&
      !('sourceEnrollmentId' in parentPending[0]) &&
      !('events' in parentPending[0]));
    check('faculty cannot read the parent transfer-consent inbox',
      (await call(faculty.token, '/student-transfers/guardian-pending')).status === 403);
    const unrelatedParentInbox = requireStatus(
      'unrelated parent can open only their own consent inbox',
      await call(unrelatedParent.token, '/student-transfers/guardian-pending'),
      [200],
    );
    check('unrelated parent inbox does not contain another family\'s transfer',
      Array.isArray(unrelatedParentInbox) && unrelatedParentInbox.length === 0);

    const parentAck = requireStatus(
      'linked parent can acknowledge the transfer from the home campus',
      await call(parent.token, `/student-transfers/${mariaRequest.id}/guardian-acknowledge`, {
        method: 'POST',
        body: { acknowledgementNote: 'I acknowledge the proposed campus transfer.' },
      }),
      [201],
    );
    check('parent acknowledgement moves the workflow to READY_TO_FINALIZE',
      parentAck.status === 'READY_TO_FINALIZE' &&
      parentAck.guardianAcknowledgedById === parent.user.id &&
      Boolean(parentAck.guardianAcknowledgedAt));

    const parentViewAfterAck = requireStatus(
      'linked parent can see that acknowledgement was recorded',
      await call(parent.token, `/student-transfers/${mariaRequest.id}/guardian-view`),
      [200],
    );
    check('parent consent view disables acknowledgement after it is recorded',
      parentViewAfterAck.status === 'READY_TO_FINALIZE' &&
      Boolean(parentViewAfterAck.guardianAcknowledgedAt) &&
      parentViewAfterAck.canAcknowledge === false);

    const parentPendingAfterAck = requireStatus(
      'parent inbox reloads after acknowledgement',
      await call(parent.token, '/student-transfers/guardian-pending'),
      [200],
    );
    check('acknowledged transfer no longer appears in the pending-consent inbox',
      Array.isArray(parentPendingAfterAck) && parentPendingAfterAck.length === 0);

    check('a second guardian acknowledgement cannot append a duplicate approval',
      (await call(parent.token, `/student-transfers/${mariaRequest.id}/guardian-acknowledge`, {
        method: 'POST', body: {},
      })).status === 409);

    const detail = requireStatus(
      'both source and destination can read the transfer event history',
      await call(registrar.token, `/student-transfers/${mariaRequest.id}`),
      [200],
    );
    check('event history is ordered and records all lifecycle stages',
      asArray(detail.events).map((event) => event.eventType).join(',') ===
        'REQUESTED,SOURCE_RELEASED,DESTINATION_ACCEPTED,GUARDIAN_ACKNOWLEDGED,READY_TO_FINALIZE');
    check('detail response exposes only transfer metadata, not joined student or enrollment records',
      !('student' in detail) &&
      !('sourceEnrollment' in detail) &&
      !('destinationEnrollment' in detail) &&
      !('packet' in detail));

    const destinationDetail = requireStatus(
      'destination office can read the same event history',
      await call(northAdmin.token, `/student-transfers/${mariaRequest.id}`),
      [200],
    );
    check('source and destination observe the same ordered event sequence',
      asArray(destinationDetail.events).map((event) => event.id).join(',') ===
        asArray(detail.events).map((event) => event.id).join(','));

    // Explicitly prove this lifecycle API has not moved the learner or created
    // destination enrollment / guardian membership rows.
    const noMove = await db.query(`
      SELECT
        s."campusId" AS "studentCampusId",
        e.status AS "sourceEnrollmentStatus",
        EXISTS (
          SELECT 1 FROM "Enrollment" de
          WHERE de."studentId" = s.id AND de."campusId" = $2
        ) AS "destinationEnrollmentExists",
        EXISTS (
          SELECT 1 FROM "GuardianCampusAccess" gca
          WHERE gca."userId" = $3 AND gca."campusId" = $2 AND gca."revokedAt" IS NULL
        ) AS "destinationGuardianMembershipExists"
      FROM "Student" s
      JOIN "Enrollment" e ON e.id = $4 AND e."studentId" = s.id
      WHERE s.id = $1
    `, [maria.studentId, maria.destinationCampusId, parent.user.id, maria.sourceEnrollmentId]);
    check('student, source enrollment and guardian access remain unchanged before finalization',
      noMove.rows.length === 1 &&
      noMove.rows[0].studentCampusId === maria.sourceCampusId &&
      noMove.rows[0].sourceEnrollmentStatus === 'ENROLLED' &&
      noMove.rows[0].destinationEnrollmentExists === false &&
      noMove.rows[0].destinationGuardianMembershipExists === false);

    // Direct database-write probes must fail even when bypassing API validation.
    // Each probe is rolled back and runs only against this disposable CI database.
    await expectDatabaseRejection(
      db,
      'database prevents edits to the original transfer request and consent basis',
      `UPDATE "StudentTransfer" SET reason = reason || ' (forged edit)' WHERE id = $1`,
      [mariaRequest.id],
    );
    await expectDatabaseRejection(
      db,
      'database prevents edits to the immutable student/campus/source-placement snapshots',
      `UPDATE "StudentTransfer" SET "studentNameSnapshot" = 'Forged Student' WHERE id = $1`,
      [mariaRequest.id],
    );
    await expectDatabaseRejection(
      db,
      'database prevents backward or skipped transfer state transitions',
      `UPDATE "StudentTransfer" SET status = 'SOURCE_RELEASED' WHERE id = $1`,
      [mariaRequest.id],
    );
    await expectDatabaseRejection(
      db,
      'database prevents state changes that omit their matching immutable event',
      `UPDATE "StudentTransfer" SET status = 'CANCELLED' WHERE id = $1`,
      [mariaRequest.id],
    );
    await expectDatabaseRejection(
      db,
      'database prevents edits to the accepted destination placement snapshots',
      `UPDATE "StudentTransfer" SET "targetSectionNameSnapshot" = 'Forged Section' WHERE id = $1`,
      [mariaRequest.id],
    );
    await expectDatabaseRejection(
      db,
      'database rejects gaps in the append-only transfer event sequence',
      `INSERT INTO "StudentTransferEvent"
        (id, "transferId", sequence, "eventType", "fromStatus", "toStatus",
         "actorUserId", "actorName", "actorRole", note)
       VALUES ($1, $2, 99, 'SOURCE_RELEASED', 'REQUESTED', 'SOURCE_RELEASED',
         $3, 'Synthetic CI actor', 'REGISTRAR', 'Forged sequence')`,
      [randomUUID(), mariaRequest.id, registrar.user.id],
    );
    await expectDatabaseRejection(
      db,
      'database rejects forged events that do not match the current workflow state',
      `INSERT INTO "StudentTransferEvent"
        (id, "transferId", sequence, "eventType", "fromStatus", "toStatus",
         "actorUserId", "actorName", "actorRole", note)
       VALUES ($1, $2, 6, 'SOURCE_RELEASED', 'REQUESTED', 'SOURCE_RELEASED',
         $3, 'Synthetic CI actor', 'REGISTRAR', 'Forged transition')`,
      [randomUUID(), mariaRequest.id, registrar.user.id],
    );
    await expectDatabaseRejection(
      db,
      'database preserves event rows against direct UPDATE',
      `UPDATE "StudentTransferEvent" SET note = 'forged event edit'
       WHERE "transferId" = $1 AND sequence = 1`,
      [mariaRequest.id],
    );

    // Rejected transfers are retained, but must not block a later attempt on
    // the same source enrollment. This verifies the non-unique sourceEnrollment
    // relation plus the separate one-open-per-student partial unique index.
    const juanFirstBody = {
      destinationCampusId: juan.destinationCampusId,
      studentId: juan.studentId,
      sourceEnrollmentId: juan.sourceEnrollmentId,
      reason: 'Family relocation: rejected attempt retry test.',
      effectiveDate: '2026-12-20',
      idempotencyKey: `ci-juan-first-${randomUUID()}`,
      requestNote: 'Synthetic rejected attempt.',
    };
    const juanFirst = requireStatus(
      'registrar can create a separate transfer request for Juan',
      await call(registrar.token, '/student-transfers', { method: 'POST', body: juanFirstBody }),
      [201],
    );
    check('unrelated parent cannot infer the status of an existing REQUESTED transfer',
      (await call(unrelatedParent.token, `/student-transfers/${juanFirst.id}/guardian-acknowledge`, {
        method: 'POST',
        body: { acknowledgementNote: 'Unrelated guardian status probe.' },
      })).status === 404);
    check('linked parent receives the normal workflow conflict before destination acceptance',
      (await call(parent.token, `/student-transfers/${juanFirst.id}/guardian-acknowledge`, {
        method: 'POST',
        body: {},
      })).status === 409);
    await requireStatus(
      'source registrar can release Juan first request',
      await call(registrar.token, `/student-transfers/${juanFirst.id}/source-release`, {
        method: 'POST', body: { decisionNote: 'Released for destination review.' },
      }),
      [201],
    );
    const rejected = requireStatus(
      'destination office can reject a released request with a reason',
      await call(northAdmin.token, `/student-transfers/${juanFirst.id}/reject`, {
        method: 'POST', body: { decisionNote: 'Destination placement unavailable for this attempt.' },
      }),
      [201],
    );
    check('rejection is terminal and preserved in the transfer ledger',
      rejected.status === 'REJECTED');

    const juanRetry = requireStatus(
      'registrar can start a new attempt using the same source enrollment after rejection',
      await call(registrar.token, '/student-transfers', {
        method: 'POST',
        body: { ...juanFirstBody, idempotencyKey: `ci-juan-retry-${randomUUID()}` },
      }),
      [201],
    );
    check('new attempt is a distinct REQUESTED ledger row and does not overwrite rejection history',
      juanRetry.id !== juanFirst.id && juanRetry.status === 'REQUESTED');

    const juanRetryRelease = requireStatus(
      'source campus can release the retried transfer request',
      await call(registrar.token, `/student-transfers/${juanRetry.id}/source-release`, {
        method: 'POST', body: { decisionNote: 'Second attempt source review completed.' },
      }),
      [201],
    );
    check('the second attempt reaches SOURCE_RELEASED independently',
      juanRetryRelease.status === 'SOURCE_RELEASED');

    const ledger = await db.query(`
      SELECT status, COUNT(*)::int AS count
      FROM "StudentTransfer"
      WHERE "studentId" = $1
      GROUP BY status
    `, [juan.studentId]);
    const statusCounts = Object.fromEntries(ledger.rows.map((row) => [row.status, row.count]));
    check('database retains both the rejected attempt and the new open attempt',
      statusCounts.REJECTED === 1 && statusCounts.SOURCE_RELEASED === 1);
  } finally {
    // The transfer ledger is intentionally append-only in the application.
    // This integration test is the only writer of transfer rows in this
    // disposable CI database. Remove its aggregate and dependent event/packet/
    // guardian-grant fixtures with TRUNCATE (row-level immutability triggers
    // remain enabled) before the next suite re-seeds source Enrollments.
    // TRUNCATE is run only through the postgres CI test connection; no runtime
    // API path or non-disposable database uses this cleanup.
    try {
      await db.query('TRUNCATE TABLE "StudentTransfer" CASCADE');
      console.log('  CLEAN  removed synthetic transfer ledger fixtures from disposable CI database');
    } finally {
      await db.end().catch(() => undefined);
    }
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(`  - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
