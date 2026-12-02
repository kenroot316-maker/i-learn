#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * Parent/child portal, excuse-letter review and notification privacy matrix.
 *
 * This script runs only against the disposable PostgreSQL database in GitHub
 * Actions. It uses seeded synthetic families, never live school records.
 */
const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = 'ChangeMe_123';
const EXCUSE_DATE = '2026-10-08'; // Maria has two seeded attendance marks on this day.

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
    throw new Error(`${name} failed; stopping dependent family-communications checks.`);
  }
  check(name, true);
  return response.body;
}

function childByName(children, firstName, lastName) {
  return children.find((child) => child.firstName === firstName && child.lastName === lastName);
}

async function main() {
  console.log('\nI-LEARN family portal, excuses and notifications integration matrix');

  // Each role gets one login. This suite runs after the CI login-limit reset.
  const [parent, parent2, maria, faculty, registrar] = await Promise.all([
    login('parent'),
    login('parent2'),
    login('maria'),
    login('faculty'),
    login('registrar'),
  ]);

  /* ----------------------- Multi-campus parent tenant access ---------------- */

  const homeCampuses = requireStatus(
    'Luz can request her own authorized campus list',
    await call(parent.token, '/portal/campuses'),
    [200],
  );
  check('a parent without a transfer membership sees only their home campus',
    homeCampuses.length === 1 &&
    homeCampuses[0].id === parent.user.campusId &&
    homeCampuses[0].status === 'ACTIVE');

  const db = new pg.Client({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    database: process.env.PGDATABASE ?? process.env.DB ?? 'ilearn_test',
    user: process.env.DB_USER ?? process.env.PGUSER ?? 'postgres',
    password: process.env.PGPASSWORD ?? 'postgres',
    application_name: 'ilearn-parent-campus-switch-ci',
  });
  let campusAccessId = null;
  let destinationCampusId = null;
  try {
    await db.connect();
    const identity = await db.query(`
      SELECT g.id AS "guardianId", c.id AS "destinationCampusId"
      FROM "Guardian" g
      JOIN "Campus" c ON c.slug = 'hr-north' AND c.status = 'ACTIVE'
      WHERE g."userId" = $1
      LIMIT 1
    `, [parent.user.id]);
    if (!identity.rows.length) {
      throw new Error('Seed must contain the Luz guardian and active hr-north campus for the parent-campus switch probe.');
    }
    const guardianId = identity.rows[0].guardianId;
    destinationCampusId = identity.rows[0].destinationCampusId;
    campusAccessId = `ci_parent_access_${randomUUID().replaceAll('-', '')}`;

    await db.query(`
      INSERT INTO "GuardianCampusAccess"
        (id, "guardianId", "userId", "campusId", "createdAt")
      VALUES ($1,$2,$3,$4,now())
    `, [campusAccessId, guardianId, parent.user.id, destinationCampusId]);

    const authorizedCampuses = requireStatus(
      'Luz campus picker receives home and membership-authorized campuses',
      await call(parent.token, '/portal/campuses'),
      [200],
    );
    check('the authorized campus list includes hr-main and hr-north only',
      authorizedCampuses.some((campus) => campus.id === parent.user.campusId) &&
      authorizedCampuses.some((campus) => campus.id === destinationCampusId) &&
      authorizedCampuses.length === 2);

    const switchedMe = requireStatus(
      'Luz can authenticate in the explicitly granted destination campus',
      await call(parent.token, '/auth/me', { tenantId: destinationCampusId }),
      [200],
    );
    check('tenant switching preserves the parent account home-campus identity',
      switchedMe.campusId === parent.user.campusId && switchedMe.role === 'PARENT');

    const destinationChildren = requireStatus(
      'Luz can load the parent portal in the granted campus context',
      await call(parent.token, '/portal/children', { tenantId: destinationCampusId }),
      [200],
    );
    check('the destination portal does not leak children who remain enrolled at the source campus',
      Array.isArray(destinationChildren.children) && destinationChildren.children.length === 0);

    check('Luz cannot select a campus without an active membership',
      (await call(parent.token, '/auth/me', { tenantId: 'ci-no-membership-campus' })).status === 403);
  } finally {
    if (campusAccessId) {
      await db.query('DELETE FROM "GuardianCampusAccess" WHERE id = $1', [campusAccessId]).catch(() => undefined);
    }
    await db.end().catch(() => undefined);
  }

  /* --------------------------- Parent/child portal --------------------------- */


  const parentChildrenResponse = await call(parent.token, '/portal/children');
  const parentChildren = requireStatus('Luz can load her linked children', parentChildrenResponse, [200]);
  const parent2ChildrenResponse = await call(parent2.token, '/portal/children');
  const parent2Children = requireStatus('Nenita can load her linked children', parent2ChildrenResponse, [200]);

  const mariaChild = childByName(parentChildren.children ?? [], 'Maria', 'Santos');
  const juanChild = childByName(parentChildren.children ?? [], 'Juan', 'Dela Cruz');
  const angelChild = childByName(parent2Children.children ?? [], 'Angel', 'Reyes');
  const beaChild = childByName(parent2Children.children ?? [], 'Bea', 'Reyes');

  check('Luz sees Maria and Juan, but not another family’s children',
    Boolean(mariaChild && juanChild) &&
    !(parentChildren.children ?? []).some((child) => child.firstName === 'Angel' || child.firstName === 'Bea'));
  check('Nenita sees Angel and Bea, but not Luz’s children',
    Boolean(angelChild && beaChild) &&
    !(parent2Children.children ?? []).some((child) => child.firstName === 'Maria' || child.firstName === 'Juan'));

  if (!mariaChild || !juanChild || !angelChild || !beaChild) {
    throw new Error('Seeded parent/child links are incomplete; inspect the disposable seed fixture.');
  }

  const mariaId = mariaChild.id;
  const juanId = juanChild.id;
  const angelId = angelChild.id;
  const beaId = beaChild.id;

  const mariaDetail = requireStatus(
    'Luz can open Maria’s child detail with grades, attendance and finance',
    await call(parent.token, `/portal/children/${encodeURIComponent(mariaId)}`),
    [200],
  );
  check('child detail is Maria’s profile and includes her academic/family summaries',
    mariaDetail.student?.firstName === 'Maria' &&
    Array.isArray(mariaDetail.grades?.terms) &&
    Boolean(mariaDetail.attendance?.summary) &&
    Boolean(mariaDetail.finance));

  check('Luz cannot open Nenita’s child by guessing the student id',
    (await call(parent.token, `/portal/children/${encodeURIComponent(angelId)}`)).status === 404);
  check('Nenita cannot open Luz’s child by guessing the student id',
    (await call(parent2.token, `/portal/children/${encodeURIComponent(mariaId)}`)).status === 404);

  const mariaProfile = requireStatus(
    'Maria can load her own student portal profile',
    await call(maria.token, '/portal/me'),
    [200],
  );
  check('student self-service resolves only Maria’s own profile',
    mariaProfile.student?.id === mariaId &&
    mariaProfile.student?.firstName === 'Maria');

  /* ------------------------------- Excuse filing ----------------------------- */

  const newExcuse = requireStatus(
    'Luz can submit a retroactive excuse for her own child',
    await call(parent.token, '/excuses', {
      method: 'POST',
      body: {
        studentId: mariaId,
        date: EXCUSE_DATE,
        reason: 'CI family communications regression: medical absence.',
      },
    }),
    [201],
  );

  check('new letter is pending, identifies Maria and is flagged as backfilled',
    newExcuse.studentId === mariaId &&
    newExcuse.studentName === 'Maria Santos' &&
    newExcuse.status === 'PENDING' &&
    newExcuse.backfilled === true &&
    newExcuse.date === EXCUSE_DATE);

  check('the same family cannot create a duplicate pending excuse for that child/date',
    (await call(parent.token, '/excuses', {
      method: 'POST',
      body: {
        studentId: mariaId,
        date: EXCUSE_DATE,
        reason: 'Duplicate CI excuse.',
      },
    })).status === 409);

  check('a different parent cannot file an excuse for Maria',
    (await call(parent2.token, '/excuses', {
      method: 'POST',
      body: {
        studentId: mariaId,
        date: EXCUSE_DATE,
        reason: 'Unauthorized cross-family filing attempt.',
      },
    })).status === 403);

  check('a student account cannot submit a parent excuse letter',
    (await call(maria.token, '/excuses', {
      method: 'POST',
      body: {
        studentId: mariaId,
        date: EXCUSE_DATE,
        reason: 'Student must not impersonate a guardian.',
      },
    })).status === 403);

  const parentExcuses = requireStatus(
    'Luz’s excuse list includes only her linked children',
    await call(parent.token, '/excuses'),
    [200],
  );
  check('Luz’s queue contains her Maria/Juan letters and excludes Angel/Bea',
    parentExcuses.items?.some((item) => item.id === newExcuse.id) &&
    parentExcuses.items.every((item) => [mariaId, juanId].includes(item.studentId)));

  const parent2Filtered = requireStatus(
    'Nenita’s student filter remains clamped to her own family',
    await call(parent2.token, `/excuses?studentId=${encodeURIComponent(mariaId)}`),
    [200],
  );
  check('Nenita receives no Maria excuse rows even when she supplies Maria’s id',
    parent2Filtered.total === 0 && parent2Filtered.items?.length === 0);

  const parentMine = requireStatus(
    'Luz can read her own filed-excuse history',
    await call(parent.token, '/excuses/mine'),
    [200],
  );
  check('the newly submitted letter appears in the submitter-only history',
    parentMine.items?.some((item) => item.id === newExcuse.id));

  const parentSummary = requireStatus(
    'Luz can read excuse queue summary counts for her own children',
    await call(parent.token, '/excuses/summary'),
    [200],
  );
  check('Luz’s counts include her two pending letters and one rejected letter',
    parentSummary.pending === 2 && parentSummary.rejected === 1);

  const parent2Summary = requireStatus(
    'Nenita can read her own family excuse summary',
    await call(parent2.token, '/excuses/summary'),
    [200],
  );
  check('Nenita’s summary excludes Luz’s pending/rejected letters',
    parent2Summary.approved === 1 &&
    parent2Summary.pending === 0 &&
    parent2Summary.rejected === 0);

  check('a parent cannot decide an excuse letter',
    (await call(parent.token, `/excuses/${encodeURIComponent(newExcuse.id)}/decide`, {
      method: 'POST',
      body: { status: 'APPROVED', decisionNote: 'Should be forbidden.' },
    })).status === 403);

  /* ------------------------------ Staff decision ----------------------------- */

  const facultyQueue = requireStatus(
    'faculty can read the campus excuse review queue',
    await call(faculty.token, '/excuses'),
    [200],
  );
  check('staff review queue includes the newly filed family letter',
    facultyQueue.items?.some((item) => item.id === newExcuse.id));

  const facultySummary = requireStatus(
    'faculty can read campus-wide excuse counts',
    await call(faculty.token, '/excuses/summary'),
    [200],
  );
  check('campus summary sees at least the seeded and newly submitted pending letters',
    facultySummary.pending >= 2);

  const decision = requireStatus(
    'faculty can approve the pending letter',
    await call(faculty.token, `/excuses/${encodeURIComponent(newExcuse.id)}/decide`, {
      method: 'POST',
      body: { status: 'APPROVED', decisionNote: 'CI verification: medical documentation reviewed.' },
    }),
    [201],
  );

  check('approval changes status and reports at least the previously absent attendance row',
    decision.status === 'APPROVED' &&
    decision.attendanceUpdated >= 1 &&
    decision.attendanceUpdated <= 2 &&
    decision.studentId === mariaId,
    JSON.stringify({ status: decision.status, attendanceUpdated: decision.attendanceUpdated, studentId: decision.studentId }));

  // The seed contains one ABSENT Math mark and one already-EXCUSED Science
  // mark for Maria on EXCUSE_DATE. The approval must leave BOTH class
  // registers in the EXCUSED state; do not assume PostgreSQL reports rows
  // whose value was already EXCUSED as newly changed rows.
  const academicLoads = requireStatus('registrar can resolve campus teaching loads for the attendance follow-up',
    await call(registrar.token, '/academic/loads'), [200]);
  const mariaMathLoad = academicLoads.loads?.find((load) =>
    load.subject?.code === 'MAT-G7' && load.section?.name === mariaChild.section);
  const mariaScienceLoad = academicLoads.loads?.find((load) =>
    load.subject?.code === 'SCI-G7' && load.section?.name === mariaChild.section);
  check('seeded Maria class has both Math and Science teaching loads',
    Boolean(mariaMathLoad?.id && mariaScienceLoad?.id));

  if (!mariaMathLoad?.id || !mariaScienceLoad?.id) {
    throw new Error('The seeded Maria Math/Science teaching loads were not found.');
  }

  const [mathRoster, scienceRoster] = await Promise.all([
    call(registrar.token, `/attendance/roster?loadId=${encodeURIComponent(mariaMathLoad.id)}&date=${EXCUSE_DATE}`),
    call(registrar.token, `/attendance/roster?loadId=${encodeURIComponent(mariaScienceLoad.id)}&date=${EXCUSE_DATE}`),
  ]);
  requireStatus('Math attendance roster reloads after excuse approval', mathRoster, [200]);
  requireStatus('Science attendance roster reloads after excuse approval', scienceRoster, [200]);
  const mariaMathMark = mathRoster.body.rows?.find((row) => row.studentId === mariaId);
  const mariaScienceMark = scienceRoster.body.rows?.find((row) => row.studentId === mariaId);
  check('approval leaves Maria EXCUSED in both Math and Science registers',
    mariaMathMark?.status === 'EXCUSED' && mariaScienceMark?.status === 'EXCUSED',
    JSON.stringify({ math: mariaMathMark?.status, science: mariaScienceMark?.status }));

  check('a decided excuse cannot be approved a second time',
    (await call(faculty.token, `/excuses/${encodeURIComponent(newExcuse.id)}/decide`, {
      method: 'POST',
      body: { status: 'APPROVED', decisionNote: 'Duplicate decision attempt.' },
    })).status === 409);

  const parentMineAfter = requireStatus(
    'Luz sees the final decision in her own submission history',
    await call(parent.token, '/excuses/mine'),
    [200],
  );
  check('the family submission history now shows the approved outcome',
    parentMineAfter.items?.some((item) => item.id === newExcuse.id && item.status === 'APPROVED'));

  /* ------------------------- Per-user notification privacy ------------------ */

  const parentInbox = requireStatus(
    'Luz can load her own notification inbox',
    await call(parent.token, '/notifications'),
    [200],
  );
  const mariaInbox = requireStatus(
    'Maria can load her own notification inbox',
    await call(maria.token, '/notifications'),
    [200],
  );
  const parent2Inbox = requireStatus(
    'Nenita can load her own notification inbox',
    await call(parent2.token, '/notifications'),
    [200],
  );

  const decisionTitle = 'Excuse letter approved — Maria Santos';
  const parentDecisionNotice = parentInbox.items?.find(
    (item) => item.type === 'EXCUSE_DECISION' && item.title === decisionTitle && item.body?.includes(EXCUSE_DATE),
  );
  const mariaDecisionNotice = mariaInbox.items?.find(
    (item) => item.type === 'EXCUSE_DECISION' && item.title === decisionTitle && item.body?.includes(EXCUSE_DATE),
  );

  check('the approved excuse notifies Maria and her linked parent',
    Boolean(parentDecisionNotice && mariaDecisionNotice));
  check('an unrelated parent cannot see the other family’s excuse decision',
    !parent2Inbox.items?.some((item) => item.type === 'EXCUSE_DECISION' && item.title === decisionTitle));

  if (!parentDecisionNotice?.id) {
    throw new Error('The family excuse decision did not emit the expected parent notification.');
  }

  const unrelatedMark = requireStatus(
    'a different parent can safely attempt to mark a foreign notification read',
    await call(parent2.token, `/notifications/${encodeURIComponent(parentDecisionNotice.id)}/read`, {
      method: 'POST',
    }),
    [201],
  );
  check('marking a foreign notification is a quiet no-op',
    unrelatedMark.marked === 0);

  const parentUnreadBefore = requireStatus(
    'Luz can read her own unread notification count',
    await call(parent.token, '/notifications/unread-count'),
    [200],
  );
  const marked = requireStatus(
    'Luz can mark her own excuse decision notification as read',
    await call(parent.token, `/notifications/${encodeURIComponent(parentDecisionNotice.id)}/read`, {
      method: 'POST',
    }),
    [201],
  );
  check('only the intended family inbox row is marked read', marked.marked === 1);

  const parentUnreadAfter = requireStatus(
    'Luz unread count refreshes after marking the decision read',
    await call(parent.token, '/notifications/unread-count'),
    [200],
  );
  check('Luz unread count decreases by exactly one',
    Number.isFinite(Number(parentUnreadBefore)) &&
    Number(parentUnreadAfter) === Number(parentUnreadBefore) - 1);

  const mariaUnreadInbox = requireStatus(
    'Maria can request only unread notifications',
    await call(maria.token, '/notifications?unreadOnly=true'),
    [200],
  );
  check('reading the parent copy does not mark the student copy read',
    mariaUnreadInbox.items?.some((item) => item.id === mariaDecisionNotice.id));

  /* -------------------------- Campus announcement fan-out ------------------- */

  check('parents cannot broadcast campus announcements into other inboxes',
    (await call(parent.token, '/notifications/announce', {
      method: 'POST',
      body: { title: 'Unauthorized family broadcast', body: 'Must not be delivered.' },
    })).status === 403);

  const announcementTitle = 'CI family communications campus notice';
  const announced = requireStatus(
    'registrar can broadcast a campus notification',
    await call(registrar.token, '/notifications/announce', {
      method: 'POST',
      body: {
        title: announcementTitle,
        body: 'Synthetic CI message confirming campus-wide family inbox delivery.',
        link: '/notifications',
      },
    }),
    [201],
  );
  check('campus broadcast reports non-zero recipient delivery',
    Number(announced.delivered) >= 3);

  const [parentInboxAfterAnnouncement, parent2InboxAfterAnnouncement, mariaInboxAfterAnnouncement] =
    await Promise.all([
      call(parent.token, '/notifications'),
      call(parent2.token, '/notifications'),
      call(maria.token, '/notifications'),
    ]);
  requireStatus('Luz inbox reloads after the campus broadcast', parentInboxAfterAnnouncement, [200]);
  requireStatus('Nenita inbox reloads after the campus broadcast', parent2InboxAfterAnnouncement, [200]);
  requireStatus('Maria inbox reloads after the campus broadcast', mariaInboxAfterAnnouncement, [200]);

  check('campus announcement reaches both families and the student portal',
    [parentInboxAfterAnnouncement.body, parent2InboxAfterAnnouncement.body, mariaInboxAfterAnnouncement.body]
      .every((inbox) => inbox.items?.some((item) => item.type === 'ANNOUNCEMENT' && item.title === announcementTitle)));

  console.log(`\nFamily communications integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
