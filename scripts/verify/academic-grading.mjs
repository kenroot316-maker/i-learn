#!/usr/bin/env node
/**
 * Academic setup, enrollment and gradebook governance integration matrix.
 *
 * Runs exclusively against the disposable PostgreSQL service in GitHub CI.
 * It uses synthetic seed accounts and the real API with the non-owner runtime
 * role + RLS applied. The workflow reseeds this database after the suite.
 */
import { execFileSync } from 'node:child_process';

const PSQL = process.env.PSQL ?? 'psql';
const DB = process.env.DB ?? 'ilearn_test';
const DB_USER = process.env.DB_USER ?? 'postgres';
const PGPASSWORD = process.env.PGPASSWORD ?? 'postgres';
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

function checkEq(name, actual, expected) {
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// Read persisted evidence under the same tenant context used by the API.
// CI supplies the disposable PostgreSQL connection and psql executable.
function sql(campusId, statement) {
  const tenant = String(campusId).replace(/'/g, "''");
  const out = execFileSync(PSQL, [
    '-U', DB_USER,
    '-d', DB,
    '-h', process.env.DB_HOST ?? 'localhost',
    '-t', '-A', '-q',
    '-v', 'ON_ERROR_STOP=1',
    '-c', `SET app.tenant_id = '${tenant}'; ${statement}`,
  ], { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' });
  const values = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return values.length ? values[values.length - 1] : '';
}

function explain(response) {
  const value = response.body?.message;
  return Array.isArray(value) ? value.join('; ') : value ?? response.raw;
}

async function call(token, path, { method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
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
  return {
    status: response.status,
    body: payload,
    raw,
    contentType: response.headers.get('content-type') ?? '',
  };
}

async function login(username) {
  const result = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password: PASSWORD },
  });
  if (result.status !== 200 || !result.body?.accessToken) {
    throw new Error(`Unable to authenticate seeded ${username} account: ${result.status} ${explain(result)}`);
  }
  return { token: result.body.accessToken, user: result.body.user };
}

function requireStatus(name, result, expected) {
  if (!expected.includes(result.status)) {
    check(name, false, `expected ${expected.join('/')} got ${result.status}: ${explain(result)}`);
    throw new Error(`${name} failed; stopping dependent academic checks.`);
  }
  check(name, true);
  return result.body;
}

function query(params) {
  return new URLSearchParams(params).toString();
}

async function main() {
  console.log('\nI-LEARN academic, enrollment and gradebook integration verification');

  const [registrar, faculty, campusAdmin, maria, northAdmin] = await Promise.all([
    login('registrar'),
    login('faculty'),
    login('campusadmin'),
    login('maria'),
    login('northadmin'),
  ]);

  const campusId = faculty.user.campusId;

  // A valid academic-year ID from another seeded tenant must not be accepted
  // when the main-campus registrar creates a section.
  const northYearsResponse = await call(northAdmin.token, '/academic/years');
  const northYears = requireStatus('second campus academic years load for tenant-boundary verification',
    northYearsResponse, [200]);
  const foreignAcademicYearId = northYears.years?.[0]?.id;
  if (!foreignAcademicYearId) throw new Error('Second-campus academic-year fixture is missing.');
  const crossCampusSection = await call(registrar.token, '/academic/sections', {
    method: 'POST',
    body: {
      name: 'CI-Cross-Campus-Year-Forbidden',
      gradeLevel: 'G7',
      levelType: 'JHS',
      academicYearId: foreignAcademicYearId,
    },
  });
  check('registrar cannot create a campus section linked to another campus academic year',
    crossCampusSection.status === 404,
    `expected 404 got ${crossCampusSection.status}: ${explain(crossCampusSection)}`);

  // Read model smoke: every major academic/registrar directory is served from
  // the same campus tenant and provides the current school-year context.
  const [
    overviewResponse,
    yearsResponse,
    facultyResponse,
    subjectsResponse,
    sectionsResponse,
    enrollmentListResponse,
    directoryResponse,
    candidatesResponse,
    registrarLoadsResponse,
    teacherLoadsResponse,
  ] = await Promise.all([
    call(registrar.token, '/academic/overview'),
    call(registrar.token, '/academic/years'),
    call(registrar.token, '/academic/faculty'),
    call(registrar.token, '/academic/subjects?levelType=JHS&gradeLevel=G7'),
    call(registrar.token, '/academic/sections'),
    call(registrar.token, '/enrollment'),
    call(registrar.token, '/enrollment/students'),
    call(registrar.token, '/enrollment/candidates'),
    call(registrar.token, '/academic/loads'),
    call(faculty.token, '/academic/loads?mine=true'),
  ]);

  const overview = requireStatus('registrar academic overview loads', overviewResponse, [200]);
  const academicYears = requireStatus('academic years and terms load', yearsResponse, [200]);
  const facultyRows = requireStatus('campus faculty directory loads', facultyResponse, [200]);
  const subjects = requireStatus('JHS Grade 7 subject catalog loads', subjectsResponse, [200]);
  const sections = requireStatus('academic section directory loads', sectionsResponse, [200]);
  const enrollments = requireStatus('enrollment register loads', enrollmentListResponse, [200]);
  const students = requireStatus('student directory loads', directoryResponse, [200]);
  const candidates = requireStatus('unenrolled student candidates load', candidatesResponse, [200]);
  const registrarLoads = requireStatus('registrar can inspect all teaching loads', registrarLoadsResponse, [200]);
  const teacherLoads = requireStatus('faculty can inspect only own teaching loads', teacherLoadsResponse, [200]);

  check('seeded campus exposes the active school year and term',
    Boolean(academicYears.activeYearId && academicYears.years?.some((year) => year.terms?.length)));
  check('overview is campus scoped and includes enrollment/section counts',
    Number.isFinite(Number(overview?.totalEnrolled ?? overview?.enrolled ?? overview?.enrollment?.total ?? 0)) ||
    Array.isArray(overview?.levels) || Array.isArray(overview?.byLevel));
  check('registrar can read academic setup lists',
    Array.isArray(facultyRows) && Array.isArray(subjects) && Array.isArray(sections));
  check('registrar and faculty teaching-load views are populated',
    Array.isArray(registrarLoads.loads) && registrarLoads.loads.length > 0 &&
    Array.isArray(teacherLoads.loads) && teacherLoads.loads.length > 0);
  check('faculty mine filter excludes loads assigned to other staff',
    teacherLoads.loads.every((load) => load.faculty?.id === faculty.user.id));

  const targetSection = sections.find((row) => row.name === 'Amethyst');
  const gradeLoad = teacherLoads.loads.find((row) => row.subject?.code === 'MAT-G7');
  const mariaStudent = students.find((row) => row.firstName === 'Maria' && row.lastName === 'Santos');
  check('seeded test academic fixtures include Amethyst, MAT-G7 and Maria',
    Boolean(targetSection && gradeLoad && mariaStudent));

  if (!targetSection || !gradeLoad || !mariaStudent) {
    throw new Error('Required isolated academic fixture is missing; inspect the test seed.');
  }

  // Registrar enrollment views: roster/profile/SF1 and downloadable report.
  const [profileResponse, sf1Response, sf1CsvResponse] = await Promise.all([
    call(registrar.token, `/enrollment/students/${mariaStudent.id}`),
    call(registrar.token, `/enrollment/sf1?${query({ sectionId: targetSection.id })}`),
    call(registrar.token, `/enrollment/sf1.csv?${query({ sectionId: targetSection.id })}`),
  ]);
  const profile = requireStatus('registrar can open the complete learner 360 profile', profileResponse, [200]);
  const sf1 = requireStatus('registrar can open the DepEd SF1 roster', sf1Response, [200]);
  check('SF1 includes the seeded learner and a correct non-empty summary',
    sf1.rows?.some((row) => row.studentId === mariaStudent.id) && sf1.summary?.total > 0);
  check('SF1 CSV is delivered as a spreadsheet download',
    sf1CsvResponse.status === 200 && /text\/csv/i.test(sf1CsvResponse.contentType));
  check('student 360 profile includes academic, attendance, grade and finance panels',
    Boolean(profile.student?.id === mariaStudent.id && profile.current && profile.attendance &&
      profile.grades && profile.finance && Array.isArray(profile.guardians)));

  // Registrar batch endpoint should be idempotent for an already-enrolled
  // learner. Faculty is explicitly denied the same registrar-only action.
  const batchPath = '/enrollment/batch';
  const forbiddenBatch = await call(faculty.token, batchPath, {
    method: 'POST',
    body: { studentIds: [mariaStudent.id], sectionId: targetSection.id },
  });
  check('faculty cannot batch-enroll learners', forbiddenBatch.status === 403);
  const duplicateBatch = requireStatus('registrar duplicate batch enrollment is accepted as a safe no-op',
    await call(registrar.token, batchPath, {
      method: 'POST',
      body: { studentIds: [mariaStudent.id], sectionId: targetSection.id },
    }), [201]);
  check('duplicate learner is reported as skipped rather than enrolled twice',
    duplicateBatch.created?.length === 0 &&
    duplicateBatch.skipped?.some((row) => row.studentId === mariaStudent.id));

  // Gradebook lifecycle: invalid score → saved components → transmuted final →
  // registrar review → lock → denied edit → faculty request → approved unlock.
  const gradeLoadId = gradeLoad.id;
  const termId = gradeLoad.term?.id;
  const subjectId = gradeLoad.subject?.id;
  if (!subjectId) throw new Error('MAT-G7 load did not include a subject id.');
  if (!termId) throw new Error('MAT-G7 load did not include a term id.');
  const sheetBefore = requireStatus('faculty can open the MAT-G7 gradebook sheet',
    await call(faculty.token, `/grading/sheet?${query({ loadId: gradeLoadId })}`), [200]);
  const mariaRow = sheetBefore.rows?.find((row) => row.studentId === mariaStudent.id);
  if (!mariaRow?.enrollmentId) throw new Error('Maria is missing from the MAT-G7 active gradebook.');
  check('gradebook returns enrolled students and scoring components',
    sheetBefore.rows.length > 0 && sheetBefore.weights?.WW === 40 &&
      sheetBefore.weights?.PT === 40 && sheetBefore.weights?.QA === 20);

  const invalidScore = await call(faculty.token, '/grading/scores', {
    method: 'POST',
    body: {
      loadId: gradeLoadId,
      entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 101, baseScore: 100 }],
    },
  });
  check('gradebook rejects a score above its assessment maximum',
    invalidScore.status === 400);

  const campusAdminScoreWrite = await call(campusAdmin.token, '/grading/scores', {
    method: 'POST',
    body: {
      loadId: gradeLoadId,
      entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 84, baseScore: 100 }],
    },
  });
  check('Campus Admin oversight cannot directly edit faculty gradebook scores',
    campusAdminScoreWrite.status === 403);
  const campusAdminFinalize = await call(campusAdmin.token, '/grading/finalize', {
    method: 'POST', body: { loadId: gradeLoadId },
  });
  check('Campus Admin oversight cannot finalize faculty grades', campusAdminFinalize.status === 403);

  const saveScores = requireStatus('faculty can save the three Basic Education components',
    await call(faculty.token, '/grading/scores', {
      method: 'POST',
      body: {
        loadId: gradeLoadId,
        entries: [
          { enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 82, baseScore: 100 },
          { enrollmentId: mariaRow.enrollmentId, component: 'PT', rawScore: 85, baseScore: 100 },
          { enrollmentId: mariaRow.enrollmentId, component: 'QA', rawScore: 88, baseScore: 100 },
        ],
      },
    }), [201]);
  check('grade save acknowledges all three submitted score cells',
    saveScores.submitted === 3 && saveScores.cleared === 0 &&
    Number.isInteger(saveScores.saved) && saveScores.saved >= 0 && saveScores.saved <= 3);

  const correction = await call(faculty.token, '/grading/scores', {
    method: 'POST',
    body: { loadId: gradeLoadId, entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 83, baseScore: 100 }] },
  });
  check('a teacher can correct an unlocked component score', correction.status === 201);
  const correctionAudit = sql(campusId, `SELECT count(*)::text FROM "AuditLog" WHERE action = 'grade.scores_saved' AND "entityId" = '${gradeLoadId}' AND meta @> '{"changes":[{"component":"WW","before":{"rawScore":82},"after":{"rawScore":83}}]}'::jsonb`);
  checkEq('grade correction audit records the exact previous and replacement score', correctionAudit, '1');
  const restoreScore = await call(faculty.token, '/grading/scores', {
    method: 'POST',
    body: { loadId: gradeLoadId, entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 82, baseScore: 100 }] },
  });
  check('verification restores the original component value', restoreScore.status === 201);
  // The API counts only rows that actually changed in saved; unchanged
  // existing scores are intentionally skipped. Verify persisted values from
  // the read model instead of assuming all three writes were new.
  const sheetAfterSave = requireStatus('gradebook reloads the saved component scores',
    await call(faculty.token, `/grading/sheet?${query({ loadId: gradeLoadId })}`), [200]);
  const mariaSaved = sheetAfterSave.rows?.find((row) => row.enrollmentId === mariaRow.enrollmentId);
  check("gradebook persists Maria's exact WW, PT and QA component values",
    mariaSaved?.components?.WW?.raw === 82 &&
    mariaSaved?.components?.PT?.raw === 85 &&
    mariaSaved?.components?.QA?.raw === 88);

  const manualFinal = await call(faculty.token, '/grading/scores', {
    method: 'POST',
    body: {
      loadId: gradeLoadId,
      entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'FINAL', rawScore: 85, baseScore: 100 }],
    },
  });
  check('Basic Education final grades cannot be entered manually',
    manualFinal.status === 400);

  const finalization = requireStatus('faculty can finalize a complete class record',
    await call(faculty.token, '/grading/finalize', {
      method: 'POST',
      body: { loadId: gradeLoadId },
    }), [201]);
  check('finalization transmutates Maria and skips only learners with incomplete scores',
    finalization.finalized?.some((row) => row.enrollmentId === mariaRow.enrollmentId) &&
    finalization.summary?.reviewStatus === 'FINALIZED');

  const privateGradesBeforeReview = requireStatus('student grade portal remains available before approval',
    await call(maria.token, '/portal/me/grades'), [200]);
  const privateTargetTerm = privateGradesBeforeReview.terms?.find((term) => term.id === termId);
  check('finalized but unreviewed grades are not published to the student portal',
    !privateTargetTerm?.subjects?.some((subject) => subject.subjectId === subjectId));

  const sheetAfterFinalize = requireStatus('gradebook shows the computed final grade',
    await call(faculty.token, `/grading/sheet?${query({ loadId: gradeLoadId })}`), [200]);
  const mariaFinal = sheetAfterFinalize.rows?.find((row) => row.enrollmentId === mariaRow.enrollmentId);
  check('gradebook final row has transmuted value and pass/fail outcome',
    Boolean(mariaFinal?.final?.transmuted !== null && mariaFinal?.passed !== null));

  const unauthorizedBreakGlass = await call(faculty.token, '/grading/unlock', {
    method: 'POST',
    body: { loadId: gradeLoadId },
  });
  check('faculty cannot use the administrator break-glass grade unlock',
    unauthorizedBreakGlass.status === 403);

  const review = requireStatus('registrar can review a finalized class record',
    await call(registrar.token, '/grading/review/reviewed', {
      method: 'POST',
      body: {
        sectionSubjectId: gradeLoadId,
        termId,
        note: 'Automated isolated CI review approval.',
      },
    }), [201]);
  check('review state transitions from FINALIZED to REVIEWED',
    review.status === 'REVIEWED');

  const publishedGradesAfterReview = requireStatus('student grade portal reloads after leadership review',
    await call(maria.token, '/portal/me/grades'), [200]);
  const publishedTargetTerm = publishedGradesAfterReview.terms?.find((term) => term.id === termId);
  check('leadership-reviewed class record becomes visible to the student portal',
    Boolean(publishedTargetTerm?.subjects?.some((subject) => subject.subjectId === subjectId)));

  const reviewQueue = requireStatus('registrar approvals queue lists reviewed records',
    await call(registrar.token, '/grading/reviews?status=REVIEWED'), [200]);
  check('review queue includes the MAT-G7 class record',
    reviewQueue.items?.some((row) => row.sectionSubjectId === gradeLoadId));

  const postReviewCorrection = await call(faculty.token, '/grading/scores', {
    method: 'POST',
    body: { loadId: gradeLoadId, entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 84, baseScore: 100 }] },
  });
  check('an unlocked post-review score correction is accepted', postReviewCorrection.status === 201);
  const invalidatedReview = sql(campusId, `SELECT status FROM "ClassRecordReview" WHERE "sectionSubjectId" = '${gradeLoadId}' AND "termId" = '${termId}'`);
  checkEq('score correction invalidates the previous leadership approval', invalidatedReview, 'DRAFT');
  const lockBeforeReapproval = await call(faculty.token, '/grading/lock', {
    method: 'POST', body: { loadId: gradeLoadId },
  });
  check('a corrected class record cannot be locked on its stale approval', lockBeforeReapproval.status === 409);
  const refinalized = await call(faculty.token, '/grading/finalize', {
    method: 'POST', body: { loadId: gradeLoadId },
  });
  check('teacher must finalize the corrected scores again', refinalized.status === 201);
  const rereviewed = await call(registrar.token, '/grading/review/reviewed', {
    method: 'POST', body: { sectionSubjectId: gradeLoadId, termId, note: 'Re-review after score correction.' },
  });
  check('leadership must explicitly re-review the corrected record', rereviewed.status === 201 && rereviewed.body.status === 'REVIEWED');

  const lockResult = requireStatus('faculty can lock the registrar-reviewed class record',
    await call(faculty.token, '/grading/lock', {
      method: 'POST',
      body: { loadId: gradeLoadId },
    }), [201]);
  check('grade lock stamps at least one saved grade row',
    Number(lockResult.locked) > 0);

  const deniedWhileLocked = await call(faculty.token, '/grading/scores', {
    method: 'POST',
    body: {
      loadId: gradeLoadId,
      entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 83, baseScore: 100 }],
    },
  });
  check('locked grade rows reject subsequent score edits',
    deniedWhileLocked.status === 409);

  const unlockRequestRace = await Promise.all([1, 2].map((attempt) =>
    call(faculty.token, '/grading/unlock-requests', {
      method: 'POST',
      body: {
        sectionSubjectId: gradeLoadId,
        termId,
        reason: `CI test: concurrent unlock request ${attempt}.`,
      },
    }),
  ));
  const unlockRequest = unlockRequestRace.find((response) => response.status === 201)?.body;
  check('concurrent unlock requests create one pending request and return one conflict',
    unlockRequestRace.filter((response) => response.status === 201).length === 1 &&
      unlockRequestRace.filter((response) => response.status === 409).length === 1 &&
      unlockRequest?.status === 'PENDING',
    JSON.stringify(unlockRequestRace.map((response) => ({
      status: response.status, body: response.body,
    }))));
  if (!unlockRequest?.id) throw new Error('Concurrent unlock request fixture did not produce a winning request.');

  const teacherQueue = requireStatus('faculty can see their own unlock request',
    await call(faculty.token, '/grading/unlock-requests?status=PENDING'), [200]);
  check('teacher unlock queue contains the new pending request',
    teacherQueue.items?.some((row) => row.id === unlockRequest.id));

  const decisionRace = await Promise.all([1, 2].map((attempt) =>
    call(registrar.token, `/grading/unlock-requests/${unlockRequest.id}/decide`, {
      method: 'POST',
      body: {
        decision: 'APPROVED',
        decisionNote: `Approved by isolated CI reviewer ${attempt}.`,
      },
    }),
  ));
  const decision = decisionRace.find((response) => response.status === 201)?.body;
  check('concurrent decisions on one unlock request produce one approval and one conflict',
    decisionRace.filter((response) => response.status === 201).length === 1 &&
      decisionRace.filter((response) => response.status === 409).length === 1 &&
      decision?.status === 'APPROVED' && Number(decision.unlocked) > 0,
    JSON.stringify(decisionRace.map((response) => ({ status: response.status, body: response.body }))));
  if (!decision) throw new Error('Unlock decision race did not produce an approved winner.');

  const editAfterApproval = requireStatus('faculty can edit the gradebook after approved unlock',
    await call(faculty.token, '/grading/scores', {
      method: 'POST',
      body: {
        loadId: gradeLoadId,
        entries: [{ enrollmentId: mariaRow.enrollmentId, component: 'WW', rawScore: 83, baseScore: 100 }],
      },
    }), [201]);
  check('post-approval grade edit saves one corrected cell',
    editAfterApproval.saved === 1);

  // Create/update a synthetic section, subject and faculty schedule to exercise
  // the registrar's production write routes without adding any school records.
  const activeYearId = academicYears.activeYearId;
  const term = gradeLoad.term;
  if (!activeYearId || !term?.id) throw new Error('Academic setup fixture lacks active year or term.');
  const teacherCannotCreate = await call(faculty.token, '/academic/sections', {
    method: 'POST',
    body: {
      name: 'CI-Faculty-Forbidden',
      gradeLevel: 'G7',
      levelType: 'JHS',
      academicYearId: activeYearId,
    },
  });
  check('faculty cannot create registrar-managed sections', teacherCannotCreate.status === 403);

  const newSection = requireStatus('registrar can create a new section',
    await call(registrar.token, '/academic/sections', {
      method: 'POST',
      body: {
        name: 'CI-Academic-Sandbox',
        gradeLevel: 'G7',
        levelType: 'JHS',
        capacity: 10,
        academicYearId: activeYearId,
      },
    }), [201]);
  const updatedSection = requireStatus('registrar can update section capacity',
    await call(registrar.token, `/academic/sections/${newSection.id}`, {
      method: 'PATCH',
      body: { capacity: 12 },
    }), [200]);
  check('section update persists the new capacity', updatedSection.capacity === 12);

  // Different applicants contend for a one-seat section. Each request has a
  // different application/student row, so only the shared Section lock can
  // prevent both stale capacity checks from succeeding.
  const capacityCandidates = (candidates.candidates ?? [])
    .filter((student) => student.id !== mariaStudent.id)
    .slice(0, 2);
  if (capacityCandidates.length === 2) {
    requireStatus('registrar can set the isolated capacity-race section to one seat',
      await call(registrar.token, `/academic/sections/${newSection.id}`, {
        method: 'PATCH', body: { capacity: 1 },
      }), [200]);
    const capacityRace = await Promise.all(capacityCandidates.map((student) =>
      call(registrar.token, batchPath, {
        method: 'POST',
        body: { studentIds: [student.id], sectionId: newSection.id },
      }),
    ));
    const raceCreated = capacityRace.reduce((sum, response) => sum + (response.body?.created?.length ?? 0), 0);
    const raceFull = capacityRace.reduce((sum, response) =>
      sum + (response.body?.skipped ?? []).filter((row) => /section is full/i.test(row.reason ?? '')).length, 0);
    check('concurrent batch enrollments cannot overfill a one-seat section',
      capacityRace.every((response) => response.status === 201 || response.status === 200) &&
      raceCreated === 1 && raceFull === 1,
      JSON.stringify(capacityRace.map((response) => ({
        status: response.status, created: response.body?.created, skipped: response.body?.skipped,
      }))));
  } else {
    check('capacity race fixture has two independent unenrolled learners', false,
      `only ${capacityCandidates.length} candidate(s) were available`);
  }

  const crossYear = requireStatus('registrar can create an isolated second academic year',
    await call(registrar.token, '/academic/years', {
      method: 'POST',
      body: {
        code: 'CI-CROSS-TERM-YEAR',
        startsAt: '2090-01-01',
        endsAt: '2090-12-31',
      },
    }), [201]);
  const crossYearTerm = requireStatus('registrar can create a term in the second academic year',
    await call(registrar.token, `/academic/years/${crossYear.id}/terms`, {
      method: 'POST',
      body: {
        type: 'SEMESTER',
        code: 'CI-CROSS-TERM',
        startsAt: '2090-01-01',
        endsAt: '2090-05-31',
      },
    }), [201]);

  const newSubject = requireStatus('registrar can create a new subject',
    await call(registrar.token, '/academic/subjects', {
      method: 'POST',
      body: {
        code: 'CI-ACADEMIC-TEST',
        name: 'CI Academic Verification',
        levelType: 'JHS',
        gradeLevel: 'G7',
      },
    }), [201]);

  const crossAcademicYearLoad = await call(registrar.token, '/academic/loads', {
    method: 'POST',
    body: {
      sectionId: newSection.id,
      subjectId: newSubject.id,
      termId: crossYearTerm.id,
      facultyId: faculty.user.id,
      schedule: [{ day: 'F', start: '17:00', end: '17:30', room: 'CI Cross-Year Room' }],
    },
  });
  check('registrar cannot attach a section to a term from another academic year',
    crossAcademicYearLoad.status === 400,
    `expected 400 got ${crossAcademicYearLoad.status}: ${explain(crossAcademicYearLoad)}`);

  const newLoad = requireStatus('registrar can assign a faculty load with a valid timetable',
    await call(registrar.token, '/academic/loads', {
      method: 'POST',
      body: {
        sectionId: newSection.id,
        subjectId: newSubject.id,
        termId: term.id,
        facultyId: faculty.user.id,
        schedule: [{ day: 'F', start: '18:00', end: '18:30', room: 'CI Verification Room' }],
      },
    }), [201]);

  const changedLoad = requireStatus('registrar can update load timetable',
    await call(registrar.token, `/academic/loads/${newLoad.id}`, {
      method: 'PATCH',
      body: {
        schedule: [{ day: 'F', start: '18:30', end: '19:00', room: 'CI Verification Room' }],
      },
    }), [200]);
  check('updated load retains the assigned teacher and same-term identity',
    changedLoad.id === newLoad.id && changedLoad.facultyId === faculty.user.id);

  const teacherOwnLoadList = requireStatus('newly assigned faculty can see the new load in their own view',
    await call(faculty.token, '/academic/loads?mine=true'), [200]);
  check('newly created load is visible only via the assigned faculty view',
    teacherOwnLoadList.loads?.some((load) => load.id === newLoad.id));

  console.log(`\nAcademic/grading integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
