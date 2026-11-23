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

  const [registrar, northAdmin, faculty] = await Promise.all([
    signIn('registrar'),
    signIn('northadmin'),
    signIn('faculty'),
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

  // Registrar window CRUD is exercised only in this disposable seeded CI
  // database. The synthetic window is intentionally retained until workflow
  // reseed cleanup; no production or persistent QA data is touched.
  const windowStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const windowEnd = new Date(Date.now() + 37 * 24 * 60 * 60 * 1000);
  const createdWindowResult = await call(registrar.accessToken, '/admissions/windows', {
    method: 'POST',
    body: {
      name: `CI Window ${Date.now()}`,
      opensAt: windowStart.toISOString(),
      closesAt: windowEnd.toISOString(),
      levelTypes: ['JHS'],
      academicYearId: mainWindow.academicYearId ?? undefined,
      submissionCap: 25,
      status: 'DRAFT',
      privacyNoticeVersion: 'ci-v1',
    },
  });
  const createdWindow = expectStatus('registrar can create a campus-scoped draft intake window', createdWindowResult, [201]);
  check('created window preserves its schedule, level, cap and draft state',
    createdWindow.status === 'DRAFT' &&
    createdWindow.levelTypes?.includes('JHS') &&
    createdWindow.submissionCap === 25 &&
    new Date(createdWindow.closesAt) > new Date(createdWindow.opensAt));
  const windowUpdate = expectStatus('registrar can update window lifecycle, dates and intake settings',
    await call(registrar.accessToken, `/admissions/windows/${encodeURIComponent(createdWindow.id)}`, {
      method: 'PATCH',
      body: {
        name: 'CI Window Updated',
        status: 'OPEN',
        submissionCap: 30,
        privacyNoticeVersion: 'ci-v2',
      },
    }), [200]);
  check('window update returns the persisted OPEN state and updated cap',
    windowUpdate.name === 'CI Window Updated' &&
    windowUpdate.status === 'OPEN' &&
    windowUpdate.submissionCap === 30 &&
    windowUpdate.privacyNoticeVersion === 'ci-v2');
  const invalidWindowDates = await call(registrar.accessToken, `/admissions/windows/${encodeURIComponent(createdWindow.id)}`, {
    method: 'PATCH',
    body: { opensAt: windowEnd.toISOString(), closesAt: windowStart.toISOString() },
  });
  check('window updates reject a closing date before the opening date',
    invalidWindowDates.status === 400,
    `received ${invalidWindowDates.status}: ${message(invalidWindowDates)}`);

  if (northWindow?.id) {
    const foreignWindowUpdate = await call(northAdmin.accessToken,
      `/admissions/windows/${encodeURIComponent(createdWindow.id)}`, {
        method: 'PATCH',
        body: { name: 'Cross-campus mutation must fail' },
      });
    check('a different campus cannot update a foreign admission window',
      foreignWindowUpdate.status === 404,
      `received ${foreignWindowUpdate.status}: ${message(foreignWindowUpdate)}`);
  } else {
    check('cross-campus admission-window update test has a seeded North Campus window',
      false, 'North Campus fixture did not provide an admission window id');
  }

  const clearedWindow = expectStatus('registrar can clear optional window links and capacity',
    await call(registrar.accessToken, `/admissions/windows/${encodeURIComponent(createdWindow.id)}`, {
      method: 'PATCH',
      body: { academicYearId: null, submissionCap: null, bannerAssetId: null },
    }), [200]);
  check('clearing optional window fields persists null values',
    clearedWindow.academicYearId === null &&
    clearedWindow.submissionCap === null &&
    clearedWindow.bannerAssetId === null);
  expectStatus('registrar can return the synthetic future window to draft after its CRUD checks',
    await call(registrar.accessToken, `/admissions/windows/${encodeURIComponent(createdWindow.id)}`, {
      method: 'PATCH',
      body: { status: 'DRAFT' },
    }), [200]);

  const facultyWindowCreate = await call(faculty.accessToken, '/admissions/windows', {
    method: 'POST',
    body: {
      name: 'Forbidden CI Window',
      opensAt: windowStart.toISOString(),
      closesAt: windowEnd.toISOString(),
      levelTypes: ['JHS'],
      status: 'DRAFT',
    },
  });
  check('faculty cannot create or mutate registrar intake windows',
    facultyWindowCreate.status === 403,
    `received ${facultyWindowCreate.status}: ${message(facultyWindowCreate)}`);
  const wrongCampusCode = 'CI-NOT-A-REAL-CAMPUS-CODE';
  const publicBase = '/admissions/public';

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

  const submitBody = { consentName: values.guardianName, consentVersion: 'v1' };
  const submitRace = await Promise.all([
    call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/submit`, {
      method: 'POST', draftToken, body: submitBody,
    }),
    call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/submit`, {
      method: 'POST', draftToken, body: submitBody,
    }),
  ]);
  const submitWinners = submitRace.filter((response) => response.status === 201);
  const submitLosers = submitRace.filter((response) => response.status === 409);
  check('two simultaneous submissions of one draft create exactly one application submission',
    submitWinners.length === 1 && submitLosers.length === 1,
    submitRace.map((response) => `${response.status}: ${message(response)}`).join(' | '));
  if (submitWinners.length !== 1) {
    throw new Error('Concurrent application-submit race did not produce exactly one winner.');
  }
  const submitted = submitWinners[0].body;
  check('submit returns its reference, tracking secret and SUBMITTED state',
    submitted.reference === reference &&
    typeof submitted.trackingCode === 'string' &&
    submitted.trackingCode.length >= 32 &&
    submitted.status === 'SUBMITTED');

  // Prepare two separate applicants before the final slot is available.
  // This exercises the shared-window lock, not merely the per-application lock.
  const capacityApplicants = [];
  for (const suffix of ['capacity-a', 'capacity-b']) {
    const created = expectStatus(`family ${suffix} can start a draft before the intake cap is reached`,
      await call(null, `${publicBase}/applications`, {
        method: 'POST',
        body: { campusCode },
      }), [201]);
    const applicantValues = {
      ...values,
      firstName: `CI ${suffix}`,
      lastName: `Applicant-${applicantSuffix}-${suffix}`,
      guardianEmail: `ci-${suffix}-${applicantSuffix}@example.test`,
    };
    expectStatus(`family ${suffix} can save its applicant details`,
      await call(null, `${publicBase}/applications/${encodeURIComponent(created.reference)}`, {
        method: 'PATCH', draftToken: created.draftToken, body: { values: applicantValues },
      }), [200]);
    const view = expectStatus(`family ${suffix} can load its document checklist`,
      await call(null, `${publicBase}/applications/${encodeURIComponent(created.reference)}`, {
        draftToken: created.draftToken,
      }), [200]);
    for (const item of (view.documents ?? []).filter((doc) => doc.required && doc.mode === 'UPLOAD')) {
      expectStatus(`family ${suffix} can defer required document ${item.code}`,
        await call(null,
          `${publicBase}/applications/${encodeURIComponent(created.reference)}/documents/${encodeURIComponent(item.code)}/defer`,
          { method: 'POST', draftToken: created.draftToken }), [200]);
    }
    const declarationItem = (view.documents ?? []).find((doc) => doc.mode === 'DECLARE');
    if (declarationItem) {
      expectStatus(`family ${suffix} can complete declaration ${declarationItem.code}`,
        await call(null,
          `${publicBase}/applications/${encodeURIComponent(created.reference)}/documents/${encodeURIComponent(declarationItem.code)}/declare`,
          { method: 'POST', draftToken: created.draftToken }), [200]);
    }
    capacityApplicants.push(created);
  }

  // Keep a third, untouched draft to prove existing drafts remain usable at
  // capacity regardless of which competing applicant wins.
  const inProgressCapacityDraft = expectStatus('a separate family can start a draft before the intake cap is reached',
    await call(null, `${publicBase}/applications`, {
      method: 'POST',
      body: { campusCode },
    }), [201]);

  // The same-draft race above consumed one slot. Leave exactly one slot for
  // these two independent applications to compete for.
  const capacityAfterSubmit = mainWindow.submissions + 2;
  expectStatus('registrar can set the CI window cap to its submitted count',
    await call(registrar.accessToken, `/admissions/windows/${encodeURIComponent(mainWindow.id)}`, {
      method: 'PATCH',
      body: { submissionCap: capacityAfterSubmit },
    }), [200]);

  const crossApplicantSubmitRace = await Promise.all(capacityApplicants.map((applicant) =>
    call(null, `${publicBase}/applications/${encodeURIComponent(applicant.reference)}/submit`, {
      method: 'POST',
      draftToken: applicant.draftToken,
      body: { consentName: 'CI Guardian' },
    }),
  ));
  const crossApplicantWinners = crossApplicantSubmitRace.filter((response) => response.status === 201);
  const crossApplicantLosers = crossApplicantSubmitRace.filter((response) => response.status === 409);
  check('two different applicants competing for the final slot produce exactly one submission',
    crossApplicantWinners.length === 1 && crossApplicantLosers.length === 1,
    crossApplicantSubmitRace.map((response) => `${response.status}: ${message(response)}`).join(' | '));
  if (crossApplicantWinners.length !== 1) {
    throw new Error('Cross-applicant admission-capacity race did not produce exactly one winner.');
  }
  const fullWindowLanding = expectStatus('public campus landing remains available when intake is full',
    await call(null, `${publicBase}/campuses/${encodeURIComponent(campusCode)}`), [200]);
  check('public landing marks a capacity-exhausted OPEN window as CLOSED',
    fullWindowLanding.window?.id === mainWindow.id &&
    fullWindowLanding.window?.state === 'CLOSED',
    JSON.stringify(fullWindowLanding.window));

  const editableAtCapacity = await call(null,
    `${publicBase}/applications/${encodeURIComponent(inProgressCapacityDraft.reference)}`, {
      method: 'PATCH',
      draftToken: inProgressCapacityDraft.draftToken,
      body: { values: { firstName: 'Capacity-safe draft edit' } },
    });
  check('an existing draft remains editable after the window reaches its submission cap',
    editableAtCapacity.status === 200 &&
    editableAtCapacity.body?.values?.firstName === 'Capacity-safe draft edit',
    `received ${editableAtCapacity.status}: ${message(editableAtCapacity)}`);

  const resumedAtCapacity = await call(null,
    `${publicBase}/applications/${encodeURIComponent(inProgressCapacityDraft.reference)}`,
    { draftToken: inProgressCapacityDraft.draftToken });
  check('an existing draft can still resume with its checklist when the window is full',
    resumedAtCapacity.status === 200 && Array.isArray(resumedAtCapacity.body?.documents),
    `received ${resumedAtCapacity.status}: ${message(resumedAtCapacity)}`);

  const fullWindowDraft = await call(null, `${publicBase}/applications`, {
    method: 'POST',
    body: { campusCode },
  });
  check('full admission window refuses creation of new public drafts',
    fullWindowDraft.status === 404,
    `received ${fullWindowDraft.status}: ${message(fullWindowDraft)}`);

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

  if (declaration) {
    const postSubmitDeclaration = await call(null,
      `${publicBase}/applications/${encodeURIComponent(reference)}/documents/${encodeURIComponent(declaration.code)}/declare`,
      { method: 'POST', trackingCode });
    check('a submitted application cannot be changed using its read-only tracking code',
      postSubmitDeclaration.status === 409,
      `received ${postSubmitDeclaration.status}: ${message(postSubmitDeclaration)}`);
  }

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
