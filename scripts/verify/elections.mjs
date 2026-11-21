#!/usr/bin/env node
/**
 * Elections (M16) — the live anti-cheat matrix.
 *
 * Run against the running API:  node scripts/verify/elections.mjs
 *
 * This exists because the election guarantees are the kind that cannot be proven
 * by reading code: "one person, one ballot", "the window is server-enforced",
 * "a tampered ballot is detectable". Each of those is a claim about what the
 * running system does under concurrency and after direct database surgery, so
 * each is measured here rather than asserted in a comment.
 *
 * It is destructive by design — it opens, closes, publishes and cancels
 * elections, and it tampers with a stored ballot. Use it against the seeded dev
 * database and reseed afterwards:
 *
 *   npm run db:seed && npm run db:rls
 *
 * Order inside the script matters and mirrors the service: the last section
 * deliberately leaves the database mutated, so nothing below it may rely on
 * earlier state.
 */

import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://localhost:4000/v1';
const PSQL = process.env.PSQL ?? 'C:/pgsql/pgsql/bin/psql.exe';
const DB = process.env.DB ?? 'aass';
const DB_USER = process.env.DB_USER ?? 'aass_owner';
const PASSWORD = 'ChangeMe_123';

/* ------------------------------- harness -------------------------------- */

let passed = 0;
const failures = [];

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
function section(title) {
  console.log(`\n\x1b[1m== ${title} ==\x1b[0m`);
}

async function call(token, path, { method = 'GET', body, campusId } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (campusId) headers['X-Campus-Id'] = campusId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { status: response.status, body: payload };
}

async function login(email) {
  const { status, body } = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${email}@aass.local`, password: PASSWORD },
  });
  if (status !== 200 && status !== 201) {
    throw new Error(`login failed for ${email}: ${status} ${JSON.stringify(body)}`);
  }
  return body;
}

/**
 * SQL as the tenant, so the RLS policies apply exactly as they do to the app.
 *
 * `-q` matters: without it psql prints the `SET` command tag alongside the
 * result, and a captured hash comes back as "SET\n<hex>" — which silently
 * corrupts the row it is written back to. Quiet output, and the last line is
 * taken defensively on top of that.
 */
function sql(campusId, statement) {
  const out = execFileSync(
    PSQL,
    [
      '-U', DB_USER,
      '-d', DB,
      '-h', 'localhost',
      '-t', '-A', '-q',
      '-v', 'ON_ERROR_STOP=1',
      '-c', `SET app.tenant_id = '${campusId}'; ${statement}`,
    ],
    { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' },
  );
  const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? JSON.stringify(response.body);
}

const ISO = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

/* --------------------------------- main --------------------------------- */

const campus = {}; // role -> { token, campusId }

async function signIn() {
  for (const email of [
    'superadmin', 'campusadmin', 'registrar', 'faculty', 'faculty2',
    'maria', 'juan', 'angel', 'parent', 'parent2', 'northadmin',
  ]) {
    const session = await login(email);
    campus[email] = { token: session.accessToken, user: session.user };
  }
}

/** An election body the API will accept, with everything overridable. */
function electionBody(overrides = {}) {
  return {
    title: `Verification election ${new Date().toISOString()}`,
    description: 'Created by scripts/verify/elections.mjs.',
    kind: 'OTHER',
    startsAt: ISO(-60_000),
    endsAt: ISO(3_600_000),
    resultsVisibility: 'AFTER_CLOSE',
    eligibleRoles: ['STUDENT'],
    ...overrides,
  };
}

async function createElection(admin, overrides, positions = []) {
  const created = await call(admin.token, '/elections', {
    method: 'POST',
    body: electionBody(overrides),
  });
  if (created.status !== 201) {
    throw new Error(`could not create a verification election: ${errText(created)}`);
  }
  const election = created.body;
  for (const position of positions) {
    const added = await call(admin.token, `/elections/${election.id}/positions`, {
      method: 'POST',
      body: position,
    });
    if (added.status !== 201) {
      throw new Error(`could not add position: ${errText(added)}`);
    }
    for (const candidate of position.candidates ?? []) {
      const response = await call(admin.token, `/elections/${election.id}/candidates`, {
        method: 'POST',
        body: { positionId: added.body.id, ...candidate },
      });
      if (response.status !== 201) {
        throw new Error(`could not add candidate: ${errText(response)}`);
      }
    }
  }
  return election;
}

async function main() {
  await signIn();
  const admin = campus.campusadmin;
  const hrMain = admin.user.campusId;

  /* ------------------------------ setup ------------------------------ */

  const adminList = await call(admin.token, '/elections/admin');
  if (adminList.status !== 200) throw new Error(`/elections/admin failed: ${errText(adminList)}`);
  const seededOpen = adminList.body.find((row) => row.status === 'OPEN');
  const seededPublished = adminList.body.find((row) => row.status === 'PUBLISHED');
  check('the seed left one OPEN election to run the matrix against', !!seededOpen,
    JSON.stringify(adminList.body.map((r) => [r.status, r.title])));

  const students = await call(admin.token, '/students');
  const personIds = (students.body ?? []).map((s) => s.personId);
  check('student records are readable for candidate identity', personIds.length > 0);

  const target = seededOpen;

  /* -------------------- candidate eligibility guards ------------------ */

  section('0. Candidate eligibility and usable ballot positions');
  const inactiveCandidateElection = await createElection(
    admin,
    { title: 'Verification election — inactive candidate guard' },
    [{
      title: 'President',
      scope: 'CAMPUS',
      candidates: [{ personId: personIds[0], displayName: 'Withdrawn Candidate' }],
    }],
  );
  const inactiveCandidateDetail = await call(
    admin.token,
    `/elections/${inactiveCandidateElection.id}/admin`,
  );
  const inactiveCandidateId = inactiveCandidateDetail.body?.positions?.[0]?.candidates?.[0]?.id;
  const withdrawn = await call(
    admin.token,
    `/elections/${inactiveCandidateElection.id}/candidates/${inactiveCandidateId}`,
    { method: 'PATCH', body: { status: 'WITHDRAWN' } },
  );
  check('candidate can be withdrawn before opening', withdrawn.status === 200,
    `got ${withdrawn.status}: ${errText(withdrawn)}`);
  const noActiveCandidateOpen = await call(
    admin.token,
    `/elections/${inactiveCandidateElection.id}/open`,
    { method: 'POST' },
  );
  check('an election cannot open when a position has no active candidate',
    noActiveCandidateOpen.status === 400,
    `got ${noActiveCandidateOpen.status}: ${errText(noActiveCandidateOpen)}`);

  const invalidBanner = await call(admin.token, '/elections', {
    method: 'POST',
    body: electionBody({
      title: 'Verification election — invalid banner asset',
      bannerAssetId: '00000000-0000-4000-8000-000000000001',
    }),
  });
  check('an election cannot attach a nonexistent or wrong-kind banner asset',
    invalidBanner.status === 404,
    `got ${invalidBanner.status}: ${errText(invalidBanner)}`);

  const wrongRoleElection = await createElection(
    admin,
    { title: 'Verification election — faculty candidate role guard' },
    [{ title: 'President', scope: 'CAMPUS' }],
  );
  const wrongRolePosition = await call(
    admin.token,
    `/elections/${wrongRoleElection.id}/admin`,
  );
  const positionId = wrongRolePosition.body?.positions?.[0]?.id;
  const nonFacultyCandidate = await call(
    admin.token,
    `/elections/${wrongRoleElection.id}/candidates`,
    {
      method: 'POST',
      body: {
        positionId,
        userId: admin.user.id,
        displayName: 'Administrator must not be a faculty candidate',
      },
    },
  );
  check('an administrator account cannot be registered as a faculty candidate',
    nonFacultyCandidate.status === 404,
    `got ${nonFacultyCandidate.status}: ${errText(nonFacultyCandidate)}`);

  const invalidCandidatePhoto = await call(
    admin.token,
    `/elections/${wrongRoleElection.id}/candidates`,
    {
      method: 'POST',
      body: {
        positionId,
        personId: personIds[0],
        displayName: 'Candidate with invalid photo asset',
        photoAssetId: '00000000-0000-4000-8000-000000000002',
      },
    },
  );
  check('a candidate cannot attach a nonexistent or wrong-kind photo asset',
    invalidCandidatePhoto.status === 404,
    `got ${invalidCandidatePhoto.status}: ${errText(invalidCandidatePhoto)}`);

  /* ------------------------- 1. cross-tenant -------------------------- */

  section('1. Cross-tenant isolation');
  const north = campus.northadmin;
  const crossRead = await call(north.token, `/elections/${target.id}`);
  check('another campus cannot read this election',
    crossRead.status === 403 || crossRead.status === 404,
    `got ${crossRead.status}: ${errText(crossRead)}`);

  const crossVote = await call(north.token, `/elections/${target.id}/vote`, {
    method: 'POST',
    body: { selections: [] },
  });
  check('another campus cannot vote in it',
    crossVote.status === 403 || crossVote.status === 404,
    `got ${crossVote.status}: ${errText(crossVote)}`);

  /* --------------------------- 2. the roll ---------------------------- */

  section('2. The roll decides who may vote');
  const voters = [];
  for (const email of ['maria', 'juan', 'angel', 'faculty', 'faculty2', 'parent', 'parent2']) {
    const ballot = await call(campus[email].token, `/elections/${target.id}/ballot`);
    if (ballot.status === 200) {
      voters.push({ email, ...ballot.body });
    }
  }
  check('the sealed roll admits more than one seeded voter', voters.length >= 2,
    `on the roll: ${voters.map((v) => v.email).join(', ')}`);

  const offRoll = ['faculty', 'faculty2', 'parent', 'parent2'].find(
    (email) => !voters.some((v) => v.email === email),
  );
  if (offRoll) {
    const denied = await call(campus[offRoll].token, `/elections/${target.id}/vote`, {
      method: 'POST',
      body: { selections: [] },
    });
    check(`an account not on the roll (${offRoll}) is refused`,
      denied.status === 403 || denied.status === 404,
      `got ${denied.status}: ${errText(denied)}`);
  } else {
    console.log('  \x1b[33mSKIP\x1b[0m  no off-roll account was available to test');
  }

  /* ------------------------ 3. an honest cast ------------------------- */

  section('3. One ballot, one receipt');
  const first = voters[0];
  const positions = first.positions;
  const givenSelections = positions.map((position) => ({
    positionId: position.id,
    candidateIds: position.candidates.slice(0, position.maxSelections).map((c) => c.id),
  }));

  const cast = await call(campus[first.email].token, `/elections/${target.id}/vote`, {
    method: 'POST',
    body: { selections: givenSelections },
  });
  check('a roll member can cast', cast.status === 201, `got ${cast.status}: ${errText(cast)}`);
  check('a receipt is issued', typeof cast.body?.receipt === 'string' && cast.body.receipt.length >= 16,
    `receipt=${JSON.stringify(cast.body?.receipt)}`);
  check('the cast reports a sequence number', Number.isInteger(cast.body?.seq),
    `seq=${JSON.stringify(cast.body?.seq)}`);

  const castJson = JSON.stringify(cast.body ?? {});
  check('the cast response carries no voter identity',
    !/voterId|personId|studentId|email/i.test(castJson),
    castJson);

  /* ----------------------- 4. the double vote ------------------------- */

  section('4. Nobody votes twice');
  const again = await call(campus[first.email].token, `/elections/${target.id}/vote`, {
    method: 'POST',
    body: { selections: givenSelections },
  });
  check('the same account voting again is a 409',
    again.status === 409,
    `got ${again.status}: ${errText(again)}`);

  /* --------------------- 5. invalid selections ------------------------ */

  section('5. A ballot cannot contain what the ballot does not offer');
  const unvoted = voters.filter((v) => v.email !== first.email);
  const probe = unvoted[0];
  if (probe) {
    const bogusPosition = await call(campus[probe.email].token, `/elections/${target.id}/vote`, {
      method: 'POST',
      body: { selections: [{ positionId: 'not-a-position', candidateIds: [] }] },
    });
    check('an unknown position is refused as a 400',
      bogusPosition.status === 400,
      `got ${bogusPosition.status}: ${errText(bogusPosition)}`);

    const bogusCandidate = await call(campus[probe.email].token, `/elections/${target.id}/vote`, {
      method: 'POST',
      body: {
        selections: [
          { positionId: positions[0].id, candidateIds: ['not-a-candidate'] },
        ],
      },
    });
    check('an unknown candidate is refused as a 400',
      bogusCandidate.status === 400,
      `got ${bogusCandidate.status}: ${errText(bogusCandidate)}`);

    const tooMany = await call(campus[probe.email].token, `/elections/${target.id}/vote`, {
      method: 'POST',
      body: {
        selections: [{
          positionId: positions[0].id,
          candidateIds: positions[0].candidates.map((c) => c.id).concat(['x', 'y', 'z', 'w']),
        }],
      },
    });
    check('more picks than the position allows is refused',
      tooMany.status === 400,
      `got ${tooMany.status}: ${errText(tooMany)}`);
  }

  /* ------------------------- 6. concurrency --------------------------- */

  section('6. Concurrent casters serialise on the chain');
  const ready = voters.filter((v) => v.email !== first.email);
  const concurrent = await Promise.all(
    ready.map((v) =>
      call(campus[v.email].token, `/elections/${target.id}/vote`, {
        method: 'POST',
        body: {
          selections: v.positions.map((position) => ({
            positionId: position.id,
            candidateIds: position.candidates.slice(0, position.maxSelections).map((c) => c.id),
          })),
        },
      }),
    ),
  );
  const accepted = concurrent.filter((r) => r.status === 201).length;
  const rejected = concurrent.filter((r) => r.status !== 201);
  check(`${ready.length} simultaneous casts all succeed`,
    rejected.length === 0,
    rejected.map((r) => `${r.status}: ${errText(r)}`).join('\n'));

  const chainAfter = await call(admin.token, `/elections/${target.id}/chain`);
  const seqs = (chainAfter.body?.ballots ?? []).map((b) => b.seq).sort((a, b) => a - b);
  const expected = 1 + accepted;
  check('every ballot landed with a contiguous sequence',
    seqs.length === expected && seqs.every((seq, index) => seq === index + 1),
    `expected 1..${expected}, got ${seqs.join(',')}`);
  check('the chain verifies clean at rest', chainAfter.body?.valid === true,
    JSON.stringify(chainAfter.body?.head));

  /* ---------------------- 7. the voter receipt ------------------------ */

  section('7. A receipt proves inclusion, and only to its holder');
  const verified = await call(campus[first.email].token, `/elections/${target.id}/verify`, {
    method: 'POST',
    body: { receipt: cast.body.receipt },
  });
  check('a real receipt finds the ballot',
    verified.status === 201 || verified.status === 200,
    `got ${verified.status}: ${errText(verified)}`);
  check('it reports the same sequence number the cast did',
    verified.body?.seq === cast.body?.seq,
    `cast seq=${cast.body?.seq}, verify seq=${verified.body?.seq}`);

  const returnedSelections = (verified.body?.selections ?? []).map((s) => ({
    positionId: s.positionId,
    candidateIds: s.candidates.map((c) => c.id).sort(),
  }));
  const expectedSelections = givenSelections
    .map((s) => ({ positionId: s.positionId, candidateIds: [...s.candidateIds].sort() }))
    .sort((a, b) => a.positionId.localeCompare(b.positionId));
  check('the receipt returns the voter\'s own selections',
    JSON.stringify(returnedSelections.sort((a, b) => a.positionId.localeCompare(b.positionId))) ===
      JSON.stringify(expectedSelections),
    JSON.stringify(returnedSelections));

  const forged = await call(campus[first.email].token, `/elections/${target.id}/verify`, {
    method: 'POST',
    body: { receipt: 'deadbeef'.repeat(4) },
  });
  check('a forged receipt finds nothing',
    forged.status === 404,
    `got ${forged.status}: ${errText(forged)}`);

  /* --------------------- 8. close and the seal ------------------------ */

  section('8. Closing seals the head of the chain');
  const closed = await call(admin.token, `/elections/${target.id}/close`, { method: 'POST' });
  check('closing succeeds', closed.status === 201 || closed.status === 200,
    `got ${closed.status}: ${errText(closed)}`);
  check('the election records a sealed tally hash',
    typeof closed.body?.lifecycle?.tallyHash === 'string' && closed.body.lifecycle.tallyHash.length === 64,
    JSON.stringify(closed.body?.lifecycle?.tallyHash));

  const sealedChain = await call(admin.token, `/elections/${target.id}/chain`);
  check('the recomputed chain matches the seal',
    sealedChain.body?.valid === true && sealedChain.body?.matchesSealedHead === true,
    JSON.stringify({ valid: sealedChain.body?.valid, matches: sealedChain.body?.matchesSealedHead }));

  const closedBallot = await call(campus[first.email].token, `/elections/${target.id}/vote`, {
    method: 'POST',
    body: { selections: givenSelections },
  });
  check('a closed election refuses further votes',
    closedBallot.status === 409 || closedBallot.status === 403,
    `got ${closedBallot.status}: ${errText(closedBallot)}`);

  /* ------------------- 9. tamper evidence, not just a lock ------------ */

  section('9. A tampered ballot is detectable');
  const original = sql(hrMain,
    `SELECT "hash" FROM "ElectionBallot" WHERE "electionId"='${target.id}' AND "seq"=2`);

  sql(hrMain,
    `UPDATE "ElectionBallot" SET "hash"='${'0'.repeat(64)}' WHERE "electionId"='${target.id}' AND "seq"=2`);

  const tampered = await call(admin.token, `/elections/${target.id}/chain`);
  check('editing a stored ballot breaks chain verification',
    tampered.body?.valid === false,
    `valid=${tampered.body?.valid} (a tamper that still verified would be the real failure)`);
  check('and it stops matching the sealed head',
    tampered.body?.matchesSealedHead === false,
    `matchesSealedHead=${tampered.body?.matchesSealedHead}`);

  sql(hrMain,
    `UPDATE "ElectionBallot" SET "hash"='${original}' WHERE "electionId"='${target.id}' AND "seq"=2`);

  const restored = await call(admin.token, `/elections/${target.id}/chain`);
  check('restoring the ballot restores the verification',
    restored.body?.valid === true && restored.body?.matchesSealedHead === true,
    JSON.stringify({ valid: restored.body?.valid, matches: restored.body?.matchesSealedHead }));

  /* ------------------- 10. lifecycle transition race ------------------ */

  section('10. Publish and cancel cannot both win');
  const lifecycleRace = await Promise.all([
    call(admin.token, `/elections/${target.id}/publish`, { method: 'POST' }),
    call(admin.token, `/elections/${target.id}/cancel`, { method: 'POST' }),
  ]);
  const lifecycleWinners = lifecycleRace.filter((response) => response.status === 200 || response.status === 201);
  const lifecycleConflicts = lifecycleRace.filter((response) => response.status === 409);
  check('simultaneous publish/cancel yields exactly one transition and one conflict',
    lifecycleWinners.length === 1 && lifecycleConflicts.length === 1,
    lifecycleRace.map((response) => `${response.status}: ${errText(response)}`).join(' | '));

  const lifecycleFinal = await call(admin.token, `/elections/${target.id}/admin`);
  check('the persisted election lifecycle is exactly the winning terminal state',
    lifecycleFinal.status === 200 &&
      ['PUBLISHED', 'CANCELLED'].includes(lifecycleFinal.body?.status) &&
      lifecycleFinal.body.status === lifecycleWinners[0]?.body?.status,
    `status=${lifecycleFinal.body?.status}; winner=${lifecycleWinners[0]?.body?.status}`);

  /* --------------------------- 10. publish ---------------------------- */

  section('10. Publishing, and what it refuses');
  const publishFromOpen = await call(admin.token, `/elections/${seededPublished.id}/publish`, {
    method: 'POST',
  });
  check('an already-published election cannot be re-published',
    publishFromOpen.status === 409,
    `got ${publishFromOpen.status}: ${errText(publishFromOpen)}`);

  // The preceding publish/cancel race intentionally leaves `target` in
  // whichever terminal state won. Use a separate election for the ordinary
  // CLOSED -> PUBLISHED path so these independent assertions cannot interfere.
  const publishTarget = await createElection(
    admin,
    { title: 'Verification election — publish after close' },
    [{
      title: 'President',
      scope: 'CAMPUS',
      candidates: [{ personId: personIds[0], displayName: 'Publish Candidate' }],
    }],
  );
  const publishOpen = await call(admin.token, `/elections/${publishTarget.id}/open`, { method: 'POST' });
  check('the dedicated publish fixture opens', publishOpen.status === 201 || publishOpen.status === 200,
    `got ${publishOpen.status}: ${errText(publishOpen)}`);
  const publishClose = await call(admin.token, `/elections/${publishTarget.id}/close`, { method: 'POST' });
  check('the dedicated publish fixture closes', publishClose.status === 201 || publishClose.status === 200,
    `got ${publishClose.status}: ${errText(publishClose)}`);

  const publish = await call(admin.token, `/elections/${publishTarget.id}/publish`, { method: 'POST' });
  check('a closed election publishes', publish.status === 201 || publish.status === 200,
    `got ${publish.status}: ${errText(publish)}`);

  const cancelPublished = await call(admin.token, `/elections/${publishTarget.id}/cancel`, {
    method: 'POST',
  });
  check('a published election cannot be cancelled',
    cancelPublished.status === 409,
    `got ${cancelPublished.status}: ${errText(cancelPublished)}`);

  const publishedResults = await call(campus[first.email].token, `/elections/${publishTarget.id}/results`);
  check('results are visible to a voter once published',
    publishedResults.status === 200 || publishedResults.status === 201,
    `got ${publishedResults.status}: ${errText(publishedResults)}`);

  /* ------------- 11. the console's own write paths, end to end -------- */

  section('11. The admin console path: build, staff, seal, close, publish');
  const managed = await createElection(admin, { title: 'Console path — managed' }, [
    { title: 'President', scope: 'CAMPUS', maxSelections: 1 },
  ]);
  const managedPositions = (await call(admin.token, `/elections/${managed.id}/admin`))
    .body.positions;

  const candidate = await call(admin.token, `/elections/${managed.id}/candidates`, {
    method: 'POST',
    body: {
      positionId: managedPositions[0].id,
      personId: personIds[0],
      displayName: 'Verification Candidate',
      party: 'Test',
    },
  });
  check('a candidate can be added from a student record', candidate.status === 201,
    `got ${candidate.status}: ${errText(candidate)}`);

  const renameElection = await call(admin.token, `/elections/${managed.id}`, {
    method: 'PATCH',
    body: { title: 'Console path — renamed' },
  });
  check('the details can be edited while it is a draft',
    renameElection.status === 200 && renameElection.body?.title === 'Console path — renamed',
    `got ${renameElection.status}: ${errText(renameElection)}`);

  const officer = await call(admin.token, `/elections/${managed.id}/officers`, {
    method: 'POST',
    body: { userId: campus.faculty.user.id, role: 'CHAIR' },
  });
  check('a campus administrator can appoint an officer', officer.status === 201,
    `got ${officer.status}: ${errText(officer)}`);

  const parentOfficer = await call(admin.token, `/elections/${managed.id}/officers`, {
    method: 'POST',
    body: { userId: campus.parent.user.id, role: 'MEMBER' },
  });
  check('a parent account cannot be appointed as an election officer',
    parentOfficer.status === 404,
    `got ${parentOfficer.status}: ${errText(parentOfficer)}`);

  const officerCanManage = await call(campus.faculty.token, `/elections/${managed.id}/admin`);
  check('the officer can now administer that one election',
    officerCanManage.status === 200,
    `got ${officerCanManage.status}: ${errText(officerCanManage)}`);

  const facultyCreates = await call(campus.faculty.token, '/elections', {
    method: 'POST',
    body: electionBody({ title: 'Console path — should be refused' }),
  });
  check('but the officer cannot create elections on the campus',
    facultyCreates.status === 403,
    `got ${facultyCreates.status}: ${errText(facultyCreates)}`);

  const candidateOpenRace = await Promise.all([
    call(admin.token, `/elections/${managed.id}/candidates`, {
      method: 'POST',
      body: {
        positionId: managedPositions[0].id,
        personId: personIds[1],
        displayName: 'Concurrent Candidate',
        party: 'Race',
      },
    }),
    call(admin.token, `/elections/${managed.id}/open`, { method: 'POST' }),
  ]);
  const racedCandidate = candidateOpenRace[0];
  const opened = candidateOpenRace[1];
  check('candidate addition racing election opening is serialized without a partial transition',
    (racedCandidate.status === 201 || racedCandidate.status === 409) &&
      (opened.status === 201 || opened.status === 200) &&
      !!opened.body?.lifecycle?.rollSealedAt,
    `candidate=${racedCandidate.status}: ${errText(racedCandidate)}; open=${opened.status}: ${errText(opened)}`);
  const sealedAdmin = await call(admin.token, `/elections/${managed.id}/admin`);
  const sealedPosition = sealedAdmin.body?.positions?.find((position) => position.id === managedPositions[0].id);
  check('sealed roll and candidate roster agree with whichever operation acquired the election lock first',
    sealedAdmin.status === 200 && sealedAdmin.body?.status === 'OPEN' &&
      (racedCandidate.status === 201
        ? sealedPosition?.candidates?.length === 2
        : racedCandidate.status === 409 && sealedPosition?.candidates?.length === 1),
    `candidate status=${racedCandidate.status}; candidates=${sealedPosition?.candidates?.length}`);

  const rollAfterOpen = await call(admin.token, `/elections/${managed.id}/roll`);
  check('the roll is sealed with people on it',
    rollAfterOpen.body?.sealed === true && rollAfterOpen.body?.total > 0,
    JSON.stringify(rollAfterOpen.body));

  const editAfterSeal = await call(admin.token, `/elections/${managed.id}`, {
    method: 'PATCH',
    body: { eligibleRoles: ['STUDENT', 'FACULTY'] },
  });
  check('eligibility is frozen once the roll is sealed',
    editAfterSeal.status === 409,
    `got ${editAfterSeal.status}: ${errText(editAfterSeal)}`);

  const titleAfterSeal = await call(admin.token, `/elections/${managed.id}`, {
    method: 'PATCH',
    body: { title: 'Console path — renamed while open' },
  });
  check('but a non-eligibility edit is still allowed',
    titleAfterSeal.status === 200,
    `got ${titleAfterSeal.status}: ${errText(titleAfterSeal)}`);

  const visibilityAfterSeal = await call(admin.token, `/elections/${managed.id}`, {
    method: 'PATCH',
    body: { resultsVisibility: 'LIVE' },
  });
  check('results visibility cannot be switched to LIVE after the voter roll is sealed',
    visibilityAfterSeal.status === 409,
    `got ${visibilityAfterSeal.status}: ${errText(visibilityAfterSeal)}`);

  const reopen = await call(admin.token, `/elections/${managed.id}/open`, { method: 'POST' });
  check('an open election cannot be re-opened',
    reopen.status === 409,
    `got ${reopen.status}: ${errText(reopen)}`);

  const editBallotWhileOpen = await call(admin.token, `/elections/${managed.id}/positions`, {
    method: 'POST',
    body: { title: 'Vice President', scope: 'CAMPUS' },
  });
  check('the ballot is fixed once voting is open',
    editBallotWhileOpen.status === 409,
    `got ${editBallotWhileOpen.status}: ${errText(editBallotWhileOpen)}`);

  const withdrawCandidateWhileOpen = await call(admin.token, `/elections/${managed.id}/candidates/${candidate.body.id}`, {
    method: 'PATCH',
    body: { status: 'WITHDRAWN' },
  });
  check('candidate status cannot be changed after voting opens',
    withdrawCandidateWhileOpen.status === 409,
    `got ${withdrawCandidateWhileOpen.status}: ${errText(withdrawCandidateWhileOpen)}`);

  const removeOfficer = await call(
    admin.token,
    `/elections/${managed.id}/officers/${officer.body.id}`,
    { method: 'DELETE' },
  );
  check('an officer can be removed', removeOfficer.status === 200 || removeOfficer.status === 204,
    `got ${removeOfficer.status}: ${errText(removeOfficer)}`);

  const officerAfterRemoval = await call(campus.faculty.token, `/elections/${managed.id}/admin`);
  check('and loses the access again',
    officerAfterRemoval.status === 403 || officerAfterRemoval.status === 404,
    `got ${officerAfterRemoval.status}: ${errText(officerAfterRemoval)}`);

  const closeManaged = await call(admin.token, `/elections/${managed.id}/close`, { method: 'POST' });
  check('the opened election closes', closeManaged.status === 201 || closeManaged.status === 200,
    `got ${closeManaged.status}: ${errText(closeManaged)}`);

  const podium = await call(admin.token, `/elections/${managed.id}/publish`, { method: 'POST' });
  check('and publishes', podium.status === 201 || podium.status === 200,
    `got ${podium.status}: ${errText(podium)}`);

  /* ---------------- 12. refusals the console must pre-empt ------------- */

  section('12. Opening refuses an unfinished ballot');
  const noPositions = await createElection(admin, { title: 'Console path — no positions' });
  const openEmpty = await call(admin.token, `/elections/${noPositions.id}/open`, { method: 'POST' });
  check('an election with no positions will not open',
    openEmpty.status === 400,
    `got ${openEmpty.status}: ${errText(openEmpty)}`);

  const emptyPosition = await createElection(
    admin,
    { title: 'Console path — empty position' },
    [{ title: 'President', scope: 'CAMPUS' }],
  );
  const openEmptyPosition = await call(admin.token, `/elections/${emptyPosition.id}/open`, {
    method: 'POST',
  });
  check('an election with a candidate-less position will not open',
    openEmptyPosition.status === 400,
    `got ${openEmptyPosition.status}: ${errText(openEmptyPosition)}`);

  const unfilled = await createElection(
    admin,
    { title: 'Console path — nobody eligible', eligibleRoles: ['STUDENT'], eligibleGradeLevels: ['G99'] },
    [{ title: 'President', scope: 'CAMPUS', candidates: [{ personId: personIds[0], displayName: 'X' }] }],
  );
  const openNobody = await call(admin.token, `/elections/${unfilled.id}/open`, { method: 'POST' });
  check('an election whose criteria match nobody will not open',
    openNobody.status === 400,
    `got ${openNobody.status}: ${errText(openNobody)}`);

  const cancellable = await createElection(admin, { title: 'Console path — cancelled' });
  const cancelled = await call(admin.token, `/elections/${cancellable.id}/cancel`, { method: 'POST' });
  check('a draft can be cancelled',
    cancelled.status === 201 || cancelled.status === 200,
    `got ${cancelled.status}: ${errText(cancelled)}`);

  /* ------------------ 13. the window is server-enforced --------------- */

  section('13. The voting window is enforced by the server');
  const future = await createElection(
    admin,
    { title: 'Console path — opens tomorrow', startsAt: ISO(86_400_000), endsAt: ISO(172_800_000) },
    [{ title: 'President', scope: 'CAMPUS', candidates: [{ personId: personIds[0], displayName: 'Y' }] }],
  );
  const openFuture = await call(admin.token, `/elections/${future.id}/open`, { method: 'POST' });
  check('it can be opened ahead of its window', openFuture.status === 201 || openFuture.status === 200,
    `got ${openFuture.status}: ${errText(openFuture)}`);

  const earlyBallot = await call(campus.maria.token, `/elections/${future.id}/ballot`);
  check('the ballot says it is not open yet',
    earlyBallot.status === 200 && earlyBallot.body?.open === false,
    `got ${earlyBallot.status}, open=${earlyBallot.body?.open}`);

  const earlyVote = await call(campus.maria.token, `/elections/${future.id}/vote`, {
    method: 'POST',
    body: { selections: [] },
  });
  check('and an early cast is refused by the server, not hidden by the interface',
    earlyVote.status === 403,
    `got ${earlyVote.status}: ${errText(earlyVote)}`);

  /* ---------------- 14. results never leak before they exist ---------- */

  section('14. Results are not sent before they are public');
  // `future` is the right probe: it is OPEN, its results are AFTER_CLOSE and not
  // yet published, and a student is on its roll — so a 200 here is the API
  // answering a real voter, not a 404 standing in for the same conclusion.
  const publicPage = await call(campus.maria.token, `/elections/${future.id}`);
  check('the public page payload carries no tally at all',
    publicPage.status === 200 &&
      !('results' in publicPage.body) &&
      !JSON.stringify(publicPage.body).includes('receiptHash'),
    `status=${publicPage.status}, keys=${Object.keys(publicPage.body ?? {}).join(',')}`);

  const livePayload = await call(campus.maria.token, `/elections/${target.id}/live`);
  const liveJson = JSON.stringify(livePayload.body ?? {});
  check('the live payload exposes no ballot-level data',
    !liveJson.includes('receiptHash') && !liveJson.includes('prevHash') &&
      !/voterId|personId|studentId/i.test(liveJson),
    liveJson.slice(0, 300));

  if (offRoll) {
    const hiddenLive = await call(campus[offRoll].token, `/elections/${future.id}/live`);
    check('an off-roll account cannot inspect turnout for an unpublished election',
      hiddenLive.status === 404,
      `got ${hiddenLive.status}: ${errText(hiddenLive)}`);
  } else {
    console.log('  \\x1b[33mSKIP\\x1b[0m  no off-roll account was available to test live visibility');
  }

  const audit = await call(campus.registrar.token, `/elections/${target.id}/audit`);
  check('the audit reports the consistency figures and the residual risk',
    audit.status === 200 &&
      typeof audit.body?.consistency?.agrees === 'boolean' &&
      typeof audit.body?.privacy?.residualRisk === 'string',
    `got ${audit.status}: ${errText(audit)}`);

  /* ------------------------------ report ------------------------------ */

  console.log(`\n\x1b[1m${passed} passed, ${failures.length} failed\x1b[0m`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const failure of failures) console.log(`  - ${failure.name}`);
    console.log('\nReseed before the next run:  npm run db:seed && npm run db:rls');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('\nThe matrix could not run to completion:');
  console.error(error);
  process.exitCode = 1;
});
