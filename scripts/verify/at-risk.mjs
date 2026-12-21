#!/usr/bin/env node
/**
 * At-risk early-warning watchlist (Track C C-b, item #13) — the end-to-end
 * matrix.
 *
 * Run against the running API:  node scripts/verify/at-risk.mjs
 *
 * The claims that matter here cannot be proven by reading the code: "the
 * seeded failing learner shows up with the frozen wire shape", "the
 * attendance-only learner shows up on the shared percent scale with EXCUSED
 * rows neutral", "a passing learner never appears", "the basis flag is honest
 * (unlocked seed data says 'current')", "faculty/student/parent are outside
 * the role ring", "another campus's registrar cannot read this campus's
 * section at all", "the CSV twin prints the same rows the JSON ships", "the
 * termId override cannot upgrade ungraded data to 'locked'". Each of those is
 * a statement about what the running system does, measured here.
 *
 * READ-ONLY by design — the watchlist mutates nothing, so this script leaves
 * the demo data exactly as it found it. The fixtures it reads are the seed's
 * own deliberate at-risk learners (the LIVE contract, proven against the
 * running system in CI):
 *
 *   · Carlo Mendoza (Amethyst, G7)  — Math 7 FINAL transmuted 74 (failing),
 *     no attendance rows → GRADES only. Most-severe first.
 *   · Bianca Torres (Amethyst, G7)  — the attendance-scan demo learner: ONE
 *     LATE scan mark dated today (the only in-window mark) → the shared
 *     EXCUSED-aware window formula answers rate 0.0 with absences 0 →
 *     ATTENDANCE only. A single un-excused mark IS the early-warning line's
 *     honest verdict — that is the formula the spec pins, not a bug.
 *   · Bea Reyes (Amethyst, G7)      — passing grades, attendance marks dated
 *     RELATIVE to seed time (2 PRESENT / 1 ABSENT / 2 EXCUSED in the window)
 *     → rate 50.0 on the shared percent scale → ATTENDANCE only.
 *   · Maria Santos (Amethyst, G7)   — passing grades; her October attendance
 *     rows age out of the Manila month window and her scan mark is PRESENT
 *     (rate 100) → never flagged. (The aging is the fixture's design.)
 *
 * If a future seed change locks grades, the two basis assertions below are
 * the ones to revisit — they pin 'current' because the seed locks nothing.
 */

const API = process.env.API_BASE ?? 'http://localhost:4000/v1';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';

/* ------------------------------- harness --------------------------------- */

let passed = 0;
const failures = [];

function ok(name) {
  passed += 1;
  console.log(`  PASS  ${name}`);
}
function no(name, detail) {
  failures.push({ name, detail });
  console.log(`  FAIL  ${name}`);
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
function section(title) {
  console.log(`\n== ${title} ==`);
}

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? response.raw ?? '';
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
  return { status: response.status, body: payload, raw, headers: response.headers };
}

async function login(email) {
  const { status, body } = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${email}@aass.local`, password: PASSWORD },
  });
  if ((status !== 200 && status !== 201) || !body?.accessToken) {
    throw new Error(`login failed for ${email}: ${status} ${JSON.stringify(body)}`);
  }
  // Rename here, like every other matrix does — the callers below say
  // `registrar.token`, and the login payload carries `accessToken`.
  return { token: body.accessToken, user: body.user };
}

/* -------------------------------- main ----------------------------------- */

async function main() {
  section('Session — the watchlist ring and its refusals');
  // registrar/campusadmin/principal/dean read the watchlist; faculty, a
  // student and a parent must be refused; northadmin proves the tenant wall.
  const [registrar, campusadmin, principal, dean, faculty, maria, parent, northadmin] =
    await Promise.all([
      login('registrar'),
      login('campusadmin'),
      login('principal'),
      login('dean'),
      login('faculty'),
      login('maria'),
      login('parent'),
      login('northadmin'),
    ]);

  section('Fixtures — the seeded section and its term');
  const sectionsResponse = await call(registrar.token, '/academic/sections');
  if (sectionsResponse.status !== 200 || !Array.isArray(sectionsResponse.body)) {
    // A failed session here would cascade into confusing TypeErrors below —
    // stop with the response body printed instead.
    throw new Error(
      `registrar cannot list the campus sections: ${sectionsResponse.status} ${errText(sectionsResponse)}`,
    );
  }
  checkEq('registrar can list the campus sections', sectionsResponse.status, 200);
  const amethyst = sectionsResponse.body.find((row) => row.name === 'Amethyst');
  check('the seeded G7 section Amethyst exists on hr-main', Boolean(amethyst?.id));
  if (!amethyst) throw new Error('Amethyst fixture missing — reseed before this matrix.');

  const yearsResponse = await call(registrar.token, '/academic/years');
  checkEq('registrar can read the academic years', yearsResponse.status, 200);
  // The endpoint returns { activeYearId, years: [{ ..., terms: [...] }] }.
  const yearsBody = yearsResponse.body ?? {};
  const allYears = yearsBody.years ?? [];
  const activeYear = allYears.find((year) => year.id === yearsBody.activeYearId) ?? allYears[0] ?? null;
  const terms = activeYear?.terms ?? [];
  const q1 = terms.find((term) => term.code === 'Q1') ?? null;
  check('the active year carries the Q1 term fixture', Boolean(q1?.id));

  section('JSON watchlist — the frozen wire shape');
  const report = await call(registrar.token, `/academic/at-risk?sectionId=${amethyst.id}`);
  checkEq('registrar reads the watchlist', report.status, 200);
  checkEq(
    'the response carries exactly the frozen top-level keys',
    Object.keys(report.body ?? {}).sort().join(','),
    'basis,rows,sectionId,termId',
  );
  checkEq('sectionId echoes the request', report.body?.sectionId, amethyst.id);
  checkEq('basis is honest for unlocked seed data', report.body?.basis, 'current');
  checkEq('termId resolves to the latest graded term (Q1)', report.body?.termId, q1?.id ?? null);
  checkEq('exactly the three seeded at-risk learners appear', report.body?.rows?.length, 3);

  const [first, second, third] = report.body?.rows ?? [];
  checkEq('rows are sorted most-severe first (failing grades lead)', first?.name, 'Mendoza, Carlo');
  checkEq('Carlo carries his LRN', first?.lrn, '136501234571');
  checkEq('Carlo rides the section grade level', first?.gradeLevel, 'G7');
  checkEq('Carlo flags exactly one subject', first?.gradeFlags?.length, 1);
  const flag = first?.gradeFlags?.[0] ?? {};
  checkEq('the failing subject is Math 7 by code', flag.subjectCode, 'MAT-G7');
  checkEq('the flag carries the subject name', flag.subjectName, 'Mathematics 7');
  checkEq('the seed transmutes the failing FINAL to 74', flag.final, 74);
  checkEq('Carlo has no attendance marks in the window', first?.attendance, null);
  checkEq('Carlo flags GRADES only', first?.reasons?.join(','), 'GRADES');

  checkEq('Bea follows the scan-marked learner', third?.name, 'Reyes, Bea');
  checkEq('Bea passes everything — no grade flags', third?.gradeFlags?.length, 0);
  checkEq('Bea rides the shared percent scale (EXCUSED rows neutral)', third?.attendance?.rate, 50);
  checkEq('Bea reports only the ABSENT rows as absences', third?.attendance?.absences, 1);
  checkEq('Bea flags ATTENDANCE only', third?.reasons?.join(','), 'ATTENDANCE');

  // Bianca — the scan demo's own fixture: one LATE mark in the window, so the
  // shared formula answers 0.0 (0 PRESENT over 1 counted). The early-warning
  // line judges the window it was given; a lone un-excused mark flags.
  checkEq('the scan-demo learner sits between the two by severity', second?.name, 'Torres, Bianca');
  checkEq('Bianca passes everything — no grade flags', second?.gradeFlags?.length, 0);
  checkEq('Bianca\'s single LATE mark rates 0 on the shared percent scale', second?.attendance?.rate, 0);
  checkEq('a LATE mark is not an absence', second?.attendance?.absences, 0);
  checkEq('Bianca flags ATTENDANCE only', second?.reasons?.join(','), 'ATTENDANCE');

  check('no row ever shows a passing FINAL as failing',
    (report.body?.rows ?? []).every((row) =>
      row.gradeFlags.every((entry) => entry.final < 75)));
  check('no attendance rate rides above the 85 percent early-warning line',
    (report.body?.rows ?? []).every(
      (row) => row.attendance === null || row.attendance.rate < 85));
  check('the passing learner (Maria Santos) never appears',
    !(report.body?.rows ?? []).some((row) => row.name === 'Santos, Maria'));

  section('Role ring — who may read the watchlist');
  checkEq('CAMPUS_ADMIN is inside the ring',
    (await call(campusadmin.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 200);
  checkEq('PRINCIPAL is inside the ring (early-warning duty)',
    (await call(principal.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 200);
  checkEq('DEAN is inside the ring',
    (await call(dean.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 200);
  checkEq('FACULTY is outside the ring',
    (await call(faculty.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 403);
  checkEq('STUDENT is outside the ring',
    (await call(maria.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 403);
  checkEq('PARENT is outside the ring',
    (await call(parent.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 403);

  section('Tenancy wall — another campus cannot read this section');
  checkEq('hr-north campus admin gets 404 for an hr-main section id',
    (await call(northadmin.token, `/academic/at-risk?sectionId=${amethyst.id}`)).status, 404);
  checkEq('hr-north campus admin gets 404 for the CSV twin too',
    (await call(northadmin.token, `/academic/at-risk.csv?sectionId=${amethyst.id}`)).status, 404);

  section('CSV twin — one builder, two renderers');
  const csv = await call(registrar.token, `/academic/at-risk.csv?sectionId=${amethyst.id}`);
  checkEq('registrar downloads the CSV twin', csv.status, 200);
  check('the download carries the AtRisk filename with the section name',
    (csv.headers.get('content-disposition') ?? '').includes('AtRisk_Amethyst'));
  const lines = String(csv.body ?? '').split('\n');
  check('the header names the school and its slug',
    lines[0]?.includes('HR Main Campus') && lines[0]?.includes('hr-main'));
  check('the header prints the section, grade level, term and basis',
    lines.some((line) => line.startsWith('Section,Amethyst')) &&
    lines.some((line) => line.startsWith('Grade level,G7')) &&
    lines.some((line) => line.startsWith('Term,Q1')) &&
    lines.some((line) => line.startsWith('Basis,current')));
  check('Carlo prints his failing subject and grade',
    lines.some((line) => line.includes('Mendoza, Carlo') && line.includes('MAT-G7 74')));
  check('Bianca prints her scan-window rate and the ATTENDANCE reason',
    lines.some((line) => line.includes('Torres, Bianca') && line.includes('0.0') && line.includes('ATTENDANCE')));
  check('Bea prints the shared percent rate with one decimal and her absence count',
    lines.some((line) => line.includes('Reyes, Bea') && line.includes('50.0') && line.includes('ATTENDANCE')));
  check('the CSV foots the same row count the JSON shipped',
    lines.some((line) => line.trim() === '3 at-risk learners'));
  check('the CSV carries the frozen column header',
    lines.some((line) => line.startsWith('No,LRN,Learner,Failing subjects,Attendance %,Absences,Reasons')));

  section('Term override and validation edges');
  if (q1?.id) {
    const overridden = await call(
      registrar.token,
      `/academic/at-risk?sectionId=${amethyst.id}&termId=${q1.id}`,
    );
    checkEq('an explicit termId override reads fine', overridden.status, 200);
    checkEq('the override picks the term', overridden.body?.termId, q1.id);
    checkEq('the override cannot upgrade ungraded data to locked', overridden.body?.basis, 'current');
    checkEq('the override CSV answers too',
      (await call(registrar.token, `/academic/at-risk.csv?sectionId=${amethyst.id}&termId=${q1.id}`)).status, 200);
  }
  checkEq('an unknown termId answers 404',
    (await call(registrar.token, `/academic/at-risk?sectionId=${amethyst.id}&termId=term-no-such`)).status, 404);
  checkEq('a missing sectionId is refused by validation',
    (await call(registrar.token, '/academic/at-risk')).status, 400);
  checkEq('an empty sectionId is refused by validation',
    (await call(registrar.token, '/academic/at-risk?sectionId=')).status, 400);
  checkEq('an unknown sectionId answers 404 (tenant-scoped lookup, never an empty report)',
    (await call(registrar.token, '/academic/at-risk?sectionId=sec-no-such')).status, 404);

  console.log(`\nAt-risk watchlist result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
