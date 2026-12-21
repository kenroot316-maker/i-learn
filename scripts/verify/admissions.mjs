#!/usr/bin/env node
/**
 * Admissions integration matrix for the current mounted API contract.
 *
 * Runs only against the disposable PostgreSQL database in GitHub Actions.
 * This suite creates and approves one synthetic applicant, then the workflow
 * reseeds the database in its always() cleanup step.
 */
const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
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

function message(result) {
  const value = result.body?.message;
  return Array.isArray(value) ? value.join('; ') : value ?? result.raw ?? '';
}

async function call(token, path, options = {}) {
  const {
    method = 'GET',
    body,
    draftToken,
    trackingCode,
  } = options;
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (draftToken) headers['x-draft-token'] = draftToken;
  if (trackingCode) headers['x-tracking-code'] = trackingCode;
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

function expectStatus(name, result, accepted) {
  const ok = accepted.includes(result.status);
  check(name, ok, `expected ${accepted.join('/')} but received ${result.status}: ${message(result)}`);
  if (!ok) {
    throw new Error(`${name} failed; stopping dependent admissions checks.`);
  }
  return result.body;
}

async function signIn(username) {
  const result = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password: PASSWORD },
  });
  if (![200, 201].includes(result.status) || !result.body?.accessToken) {
    throw new Error(`Unable to sign in seeded ${username}: ${result.status} ${message(result)}`);
  }
  return result.body;
}

async function main() {
  console.log('\nI-LEARN Admissions public intake and registrar integration matrix');

  const [registrar, northAdmin, faculty, superAdmin] = await Promise.all([
    signIn('registrar'),
    signIn('northadmin'),
    signIn('faculty'),
    signIn('superadmin'),
  ]);

  const [mainWindowsResult, northWindowsResult, facultyWindows] = await Promise.all([
    call(registrar.accessToken, '/admissions/windows'),
    call(northAdmin.accessToken, '/admissions/windows'),
    call(faculty.accessToken, '/admissions/windows'),
  ]);
  const mainWindows = expectStatus('registrar can read the campus admission-window desk', mainWindowsResult, [200]);
  const northWindows = expectStatus('second campus administrator can read their own admission windows', northWindowsResult, [200]);
  check('faculty cannot read registrar admission configuration', facultyWindows.status === 403,
    `received ${facultyWindows.status}: ${message(facultyWindows)}`);

  const mainWindow = Array.isArray(mainWindows) ? mainWindows[0] : null;
  const northWindow = Array.isArray(northWindows) ? northWindows[0] : null;
  if (!mainWindow?.campusCode || !mainWindow?.id) {
    throw new Error('The seeded Main Campus admission window/code is missing.');
  }
  const campusCode = mainWindow.campusCode;
  const wrongCampusCode = 'CI-NOT-A-REAL-CAMPUS-CODE';
  const publicBase = '/admissions/public';

  const campuses = expectStatus('network Super Admin can list campus settings for the operational-control test',
    await call(superAdmin.accessToken, '/tenancy/campuses'), [200]);
  const mainCampus = campuses.find((campus) => campus.admissionCode === campusCode);
  if (!mainCampus?.id) {
    throw new Error('The seeded Main Campus record could not be resolved from its admission code.');
  }
  const originalFeatureFlags = mainCampus.featureFlags ?? {};

  // Public campus landing: the correct endpoint is a GET to /campuses/:code.
  const resolved = expectStatus('anonymous applicants can resolve the public campus landing page',
    await call(null, `${publicBase}/campuses/${encodeURIComponent(campusCode)}`), [200]);
  check('resolved landing belongs to the registrar campus',
    resolved.campus?.code === campusCode && resolved.campus?.name);
  check('landing reports the live admission window and dynamic checklist',
    resolved.window?.id === mainWindow.id &&
    resolved.window?.state === 'OPEN' &&
    Array.isArray(resolved.requirements) && resolved.requirements.length > 0);

  const unknownCampus = await call(null, `${publicBase}/campuses/${encodeURIComponent(wrongCampusCode)}`);
  check('unknown campus codes do not expose a campus record',
    unknownCampus.status === 404 && !unknownCampus.body?.campus);

  // Two independent campus-scoped authenticated reads are required before the
  // foreign-detail check, so a role failure cannot masquerade as an RLS pass.
  const [mainQueue, northQueue] = await Promise.all([
    call(registrar.accessToken, '/admissions/applications'),
    call(northAdmin.accessToken, '/admissions/applications'),
  ]);
  expectStatus('Main Campus registrar can read its own application queue', mainQueue, [200]);
  expectStatus('North Campus administrator can read its own application queue', northQueue, [200]);

  // Create an anonymous draft. The draft reference is harmless by itself; the
  // high-entropy token is required on every follow-up request.
  const draft = expectStatus('anonymous family can start an application draft',
    await call(null, `${publicBase}/applications`, {
      method: 'POST',
      body: { campusCode },
    }), [201]);
  const { reference, draftToken } = draft;
  check('draft returns a reference and one-time secret, not a staff session',
    typeof reference === 'string' && reference.length > 0 &&
    typeof draftToken === 'string' && draftToken.length >= 32 &&
    draft.status === 'DRAFT');

  const noCredential = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`);
  const wrongCredential = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
    draftToken: 'wrong-draft-token',
  });
  check('draft cannot be read without its token',
    noCredential.status === 404);
  check('wrong draft token produces the same not-found response',
    wrongCredential.status === 404 &&
    JSON.stringify(wrongCredential.body) === JSON.stringify(noCredential.body));

  const levelType = 'JHS';
  check('seeded intake window accepts JHS applicants',
    Array.isArray(resolved.window?.levelTypes) && resolved.window.levelTypes.includes(levelType));
  if (!resolved.window?.levelTypes?.includes(levelType)) {
    throw new Error('The seeded Main Campus window must accept JHS for this isolated test.');
  }

  const applicantSuffix = Date.now().toString(36);
  const values = {
    applicantType: 'NEW_STUDENT',
    levelType,
    gradeLevel: 'G7',
    firstName: 'CI Admissions',
    lastName: `Applicant-${applicantSuffix}`,
    sex: 'F',
    birthDate: '2014-06-01',
    guardianName: 'CI Guardian',
    guardianRelation: 'Mother',
    guardianPhone: '09170000000',
    guardianEmail: `ci-admissions-${applicantSuffix}@example.test`,
    addressCity: 'Lapu-Lapu City',
    addressProvince: 'Cebu',
  };

  const saved = expectStatus('family can save the application values with its draft token',
    await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
      method: 'PATCH',
      draftToken,
      body: { values },
    }), [200]);
  check('saved draft returns the supplied learner and guardian information',
    saved.values?.firstName === values.firstName &&
    saved.values?.lastName === values.lastName &&
    saved.values?.guardianName === values.guardianName);

  const draftView = expectStatus('family can resume its draft from the same token',
    await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, { draftToken }), [200]);
  check('resumed draft includes the campus-driven document checklist',
    Array.isArray(draftView.documents) && draftView.documents.length > 0);

  const requiredUploads = (draftView.documents ?? [])
    .filter((item) => item.required && item.mode === 'UPLOAD');
  const declaration = (draftView.documents ?? [])
    .find((item) => item.mode === 'DECLARE');
  check('JHS intake exposes the required upload and declaration checklist',
    requiredUploads.length >= 1 && Boolean(declaration));

  // A syntactically valid field with an invalid level-specific combination must
  // never get through submit. JHS cannot carry an SHS track.
  expectStatus('draft can be updated for the level-shape rejection test',
    await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
      method: 'PATCH',
      draftToken,
      body: { values: { track: 'Academic' } },
    }), [200]);
  const invalidShape = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/submit`, {
    method: 'POST',
    draftToken,
    body: { consentName: values.guardianName },
  });
  check('server rejects a JHS application carrying an SHS track',
    invalidShape.status === 400 && /must not carry track/i.test(message(invalidShape)),
    message(invalidShape));

  // Null clears a previously set optional field; a blank string intentionally
  // means "not answered" and is ignored by the DTO transform.
  expectStatus('family can correct a level-specific field before submission',
    await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
      method: 'PATCH',
      draftToken,
      body: { values: { track: null } },
    }), [200]);

  const missingDocuments = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/submit`, {
    method: 'POST',
    draftToken,
    body: { consentName: values.guardianName },
  });
  check('server refuses submit while required uploads are still missing',
    missingDocuments.status === 400 && /Missing required documents/i.test(message(missingDocuments)),
    message(missingDocuments));

  for (const item of requiredUploads) {
    const deferred = expectStatus(`family may defer required document ${item.code}`,
      await call(null,
        `${publicBase}/applications/${encodeURIComponent(reference)}/documents/${encodeURIComponent(item.code)}/defer`,
        { method: 'POST', draftToken }), [200]);
    check(`document ${item.code} is recorded as deferred`,
      deferred.document?.status === 'DEFERRED' || deferred.status === 'DEFERRED',
      JSON.stringify(deferred));
  }

  if (declaration) {
    const declared = expectStatus('family can acknowledge a DECLARE-mode item without uploading a file',
      await call(null,
        `${publicBase}/applications/${encodeURIComponent(reference)}/documents/${encodeURIComponent(declaration.code)}/declare`,
        { method: 'POST', draftToken }), [200]);
    check('declaration is marked as completed',
      declared.document?.status === 'UPLOADED' || declared.status === 'UPLOADED',
      JSON.stringify(declared));
  }

  const submitted = expectStatus('family can submit after required documents are deferred',
    await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/submit`, {
      method: 'POST',
      draftToken,
      body: { consentName: values.guardianName, consentVersion: 'v1' },
    }), [201]);
  check('submit returns its reference, tracking secret and SUBMITTED state',
    submitted.reference === reference &&
    typeof submitted.trackingCode === 'string' &&
    submitted.trackingCode.length >= 32 &&
    submitted.status === 'SUBMITTED');

  const trackingCode = submitted.trackingCode;
  const noTracking = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/status`);
  check('submitted status cannot be read without the tracking-code header',
    noTracking.status === 404);

  const status = expectStatus('family can read status with its one-time tracking code header',
    await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/status`, {
      trackingCode,
    }), [200]);
  check('status page shows the submitted application and its deferred documents',
    status.status === 'SUBMITTED' &&
    Array.isArray(status.documents) &&
    status.documents.some((item) => item.status === 'DEFERRED'));

  const claim = expectStatus('family can claim its application using reference and tracking code',
    await call(null, `${publicBase}/lookup`, {
      method: 'POST',
      body: { reference, code: trackingCode },
    }), [200]);
  check('successful claim returns only the matching application reference',
    claim.reference === reference);

  const invalidClaim = await call(null, `${publicBase}/lookup`, {
    method: 'POST',
    body: { reference, code: 'wrong-tracking-code' },
  });
  check('wrong tracking codes do not disclose whether a reference exists',
    invalidClaim.status === 404);

  const retiredDraft = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
    draftToken,
  });
  check('submitting retires the draft token',
    retiredDraft.status === 404);

  // Registrar desk is tenant-bound and role-gated. The queue returns the
  // internal record id; the public reference is never used as a primary key.
  const queue = expectStatus('registrar queue lists the newly submitted application',
    await call(registrar.accessToken, '/admissions/applications?take=200'), [200]);
  const queueItems = queue.items ?? [];
  const application = queueItems.find((item) => item.applicationNo === reference);
  check('submitted applicant appears in the registrar queue',
    Boolean(application && application.id && application.status === 'SUBMITTED'));
  if (!application?.id) throw new Error('Submitted application is missing from the Main Campus queue.');

  const detail = expectStatus('registrar can open the application review desk',
    await call(registrar.accessToken, `/admissions/applications/${application.id}`), [200]);
  check('review desk includes learner, guardian, consent, checklist and event history',
    detail.applicationNo === reference &&
    detail.firstName === values.firstName &&
    detail.guardianName === values.guardianName &&
    Array.isArray(detail.documents) &&
    Array.isArray(detail.events));

  const foreignDetail = await call(northAdmin.accessToken, `/admissions/applications/${application.id}`);
  check('second campus cannot read another campus application by internal id',
    foreignDetail.status === 404);

  const facultyQueue = await call(faculty.accessToken, '/admissions/applications');
  check('faculty cannot open the registrar admissions queue',
    facultyQueue.status === 403);

  const studentsBefore = expectStatus('registrar can read the campus student register before admission',
    await call(registrar.accessToken, '/students'), [200]);
  const beforeRows = Array.isArray(studentsBefore) ? studentsBefore : studentsBefore.items ?? [];

  const rejectWithoutReason = await call(registrar.accessToken,
    `/admissions/applications/${application.id}/decision`, {
      method: 'POST',
      body: { action: 'REJECT' },
    });
  check('registrar cannot reject an application without a family-facing reason',
    rejectWithoutReason.status === 400 && /reason/i.test(message(rejectWithoutReason)),
    message(rejectWithoutReason));

  const waitlisted = expectStatus('registrar can place a submitted application on the waitlist',
    await call(registrar.accessToken, `/admissions/applications/${application.id}/decision`, {
      method: 'POST',
      body: { action: 'WAITLIST', reason: 'CI matrix: confirm the waitlist transition.' },
    }), [201]);
  check('waitlist decision writes WAITLISTED status',
    waitlisted.status === 'WAITLISTED');

  const reopened = expectStatus('registrar can reopen a decided application with an audit reason',
    await call(registrar.accessToken, `/admissions/applications/${application.id}/reopen`, {
      method: 'POST',
      body: { reason: 'CI matrix: move back into the active review queue.' },
    }), [201]);
  check('reopened application returns to UNDER_REVIEW',
    reopened.status === 'UNDER_REVIEW');

  const accepted = expectStatus('registrar can approve and provision the learner in one transaction',
    await call(registrar.accessToken, `/admissions/applications/${application.id}/decision`, {
      method: 'POST',
      body: { action: 'ACCEPT', note: 'Approved by the isolated admissions integration matrix.' },
    }), [201]);
  check('approval provisions exactly one learner record and marks the application APPROVED',
    accepted.status === 'APPROVED' &&
    typeof accepted.provisionedStudentId === 'string' &&
    accepted.provisionedStudentId.length > 0);

  const studentsAfter = expectStatus('registrar can read the student register after admission approval',
    await call(registrar.accessToken, '/students'), [200]);
  const afterRows = Array.isArray(studentsAfter) ? studentsAfter : studentsAfter.items ?? [];
  check('approval adds one learner and its provisioned id appears in the register',
    afterRows.length === beforeRows.length + 1 &&
    afterRows.some((student) => student.id === accepted.provisionedStudentId));

  const acceptAgain = await call(registrar.accessToken,
    `/admissions/applications/${application.id}/decision`, {
      method: 'POST',
      body: { action: 'ACCEPT', note: 'A duplicate request must not provision twice.' },
    });
  check('a second ACCEPT is rejected without creating a duplicate student',
    acceptAgain.status === 409);

  const afterDuplicate = expectStatus('student register remains readable after duplicate approval is refused',
    await call(registrar.accessToken, '/students'), [200]);
  const afterDuplicateRows = Array.isArray(afterDuplicate) ? afterDuplicate : afterDuplicate.items ?? [];
  check('duplicate ACCEPT leaves the student count unchanged',
    afterDuplicateRows.length === afterRows.length);

  const rotated = expectStatus('registrar can rotate the public campus code',
    await call(registrar.accessToken, '/admissions/campus-code/rotate', { method: 'POST' }), [200]);
  check('code rotation returns a fresh code different from the one printed before rotation',
    typeof rotated.admissionCode === 'string' &&
    rotated.admissionCode.length >= 4 &&
    rotated.admissionCode !== campusCode);

  const retiredCode = await call(null,
    `${publicBase}/campuses/${encodeURIComponent(campusCode)}`);
  check('rotated admission code can no longer resolve the campus',
    retiredCode.status === 404);

  const replacementCode = expectStatus('replacement admission code resolves to the same campus',
    await call(null,
      `${publicBase}/campuses/${encodeURIComponent(rotated.admissionCode)}`), [200]);
  check('replacement landing retains its original campus identity',
    replacementCode.campus?.name === resolved.campus?.name);

  // Exercise the campus operational control through the real public API.
  // Preserve the complete JSON object so this disposable fixture proves the
  // pause does not erase other campus feature flags. Always restore it.
  const pauseDraft = expectStatus('family can create a second draft before the pause test',
    await call(null, `${publicBase}/applications`, {
      method: 'POST',
      body: { campusCode: rotated.admissionCode },
    }), [201]);
  const pauseMessage = 'CI matrix: public admissions are paused for this campus.';
  const originalOperations =
    originalFeatureFlags.operations && typeof originalFeatureFlags.operations === 'object'
      ? originalFeatureFlags.operations
      : {};
  const originalAdmissions =
    originalOperations.admissions && typeof originalOperations.admissions === 'object'
      ? originalOperations.admissions
      : {};
  const pausedFeatureFlags = {
    ...originalFeatureFlags,
    operations: {
      ...originalOperations,
      admissions: {
        ...originalAdmissions,
        intakePaused: true,
        intakePauseMessage: pauseMessage,
      },
    },
  };

  try {
    const pauseUpdate = await call(superAdmin.accessToken, `/tenancy/campuses/${mainCampus.id}`, {
      method: 'PATCH',
      body: { featureFlags: pausedFeatureFlags },
    });
    check('SUPER_ADMIN can persist the campus admissions pause without replacing other flags',
      pauseUpdate.status === 200 &&
      pauseUpdate.body?.featureFlags?.operations?.admissions?.intakePaused === true &&
      JSON.stringify(pauseUpdate.body?.featureFlags?.elections ?? null) ===
        JSON.stringify(originalFeatureFlags.elections ?? null),
      `${pauseUpdate.status}: ${message(pauseUpdate)}`);

    const pausedLanding = await call(null,
      `${publicBase}/campuses/${encodeURIComponent(rotated.admissionCode)}`);
    check('public campus resolution exposes the pause state and configured applicant message',
      pausedLanding.status === 200 &&
      pausedLanding.body?.intakePaused === true &&
      pausedLanding.body?.intakePauseMessage === pauseMessage,
      `${pausedLanding.status}: ${message(pausedLanding)}`);

    const blockedDraft = await call(null, `${publicBase}/applications`, {
      method: 'POST',
      body: { campusCode: rotated.admissionCode },
    });
    check('server rejects new public draft creation with HTTP 409 while paused',
      blockedDraft.status === 409 && message(blockedDraft).includes(pauseMessage),
      `${blockedDraft.status}: ${message(blockedDraft)}`);

    const blockedSubmit = await call(null,
      `${publicBase}/applications/${encodeURIComponent(pauseDraft.reference)}/submit`, {
        method: 'POST',
        draftToken: pauseDraft.draftToken,
        body: { consentName: 'CI Guardian' },
      });
    check('server rejects final submission of an existing draft with HTTP 409 while paused',
      blockedSubmit.status === 409 && message(blockedSubmit).includes(pauseMessage),
      `${blockedSubmit.status}: ${message(blockedSubmit)}`);

    const resumableDraft = await call(null,
      `${publicBase}/applications/${encodeURIComponent(pauseDraft.reference)}`, {
        draftToken: pauseDraft.draftToken,
      });
    check('an existing applicant can still resume a draft while intake is paused',
      resumableDraft.status === 200 && resumableDraft.body?.status === 'DRAFT',
      `${resumableDraft.status}: ${message(resumableDraft)}`);

    const statusDuringPause = await call(null,
      `${publicBase}/applications/${encodeURIComponent(reference)}/status`, { trackingCode });
    check('existing submitted applicant status remains available while intake is paused',
      statusDuringPause.status === 200 && statusDuringPause.body?.status === accepted.status,
      `${statusDuringPause.status}: ${message(statusDuringPause)}`);

    const reviewDuringPause = await call(registrar.accessToken,
      `/admissions/applications/${application.id}`);
    check('registrar review of an existing application remains available while intake is paused',
      reviewDuringPause.status === 200 && reviewDuringPause.body?.applicationNo === reference,
      `${reviewDuringPause.status}: ${message(reviewDuringPause)}`);
  } finally {
    const restored = await call(superAdmin.accessToken, `/tenancy/campuses/${mainCampus.id}`, {
      method: 'PATCH',
      body: { featureFlags: originalFeatureFlags },
    });
    check('campus operational settings are restored to their original CI fixture after the pause test',
      restored.status === 200 &&
      JSON.stringify(restored.body?.featureFlags ?? {}) === JSON.stringify(originalFeatureFlags),
      `${restored.status}: ${message(restored)}`);
  }

  console.log(`\nAdmissions integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
