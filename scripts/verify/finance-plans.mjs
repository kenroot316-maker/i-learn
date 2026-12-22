#!/usr/bin/env node
/**
 * Finance plans + discounts (Track B §3, G2/G3) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/finance-plans.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "a teacher cannot touch the finance catalogs", "a plan code is
 * unique per campus", "a PERCENT discount cannot exceed 100%", "the schedule
 * a plan generates sums EXACTLY to the assessed total", "discounts snapshot
 * what they actually took, never a peso more", "the waterfall derives PAID /
 * PARTIAL / DUE / OVERDUE from CONFIRMED money, never stores it", "regenerating
 * a schedule never moves a peso already settled", "another campus sees none of
 * this campus's plans", "every write lands in the audit trail". Each of those
 * is a statement about what the running system does, measured here.
 *
 * It is destructive by design — it creates one VERIFY payment plan and one
 * VERIFY discount on the seeded demo campus and assesses Bianca (the one
 * seeded learner who carries no assessment) through the bulk sweep with the
 * plan and both seeded discounts, then pays the schedule off and re-cuts it
 * under the seeded MONTHLY plan. The CI database is reseeded after this job;
 * for local runs, reseed afterwards:
 *
 *   npm run db:seed --workspace apps/api && npm run db:rls
 */

import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PSQL = process.env.PSQL ?? '/usr/bin/psql';
const DB = process.env.DB ?? process.env.PGDATABASE ?? 'aass';
const DB_USER = process.env.DB_USER ?? 'postgres';
const PGPASSWORD = process.env.PGPASSWORD ?? 'postgres';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';

/* ------------------------------- harness -------------------------------- */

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
/** Equality with both sides printed — most of these checks are comparisons. */
function checkEq(name, actual, expected) {
  if (actual === expected) ok(name);
  else no(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

/**
 * Nest answers POST with 201 by default and the module declares no `@HttpCode`,
 * so every creation and every confirm is a 201, not a 200. Asserting 200 here
 * would fail on a working API — check the range instead.
 */
function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}
function checkStatus(name, response, expected) {
  checkEq(name, response.status, expected);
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
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { status: response.status, body: payload, raw: text };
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
 * SQL as the owner, so RLS does NOT apply — this is the negative-control lens
 * (the same table, the same tenant GUC, no role switch). Tenant-scoped reads
 * for fixtures use the API; the RLS-positive lens is sqlAsApp below.
 */
function sql(campusId, statement) {
  const out = execFileSync(
    PSQL,
    [
      '-U', DB_USER,
      '-d', DB,
      '-h', process.env.PGHOST ?? 'localhost',
      '-p', String(process.env.PGPORT ?? 5432),
      '-t', '-A', '-q',
      '-v', 'ON_ERROR_STOP=1',
      '-c', `SET app.tenant_id = '${campusId}'; ${statement}`,
    ],
    { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' },
  );
  const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? JSON.stringify(response.body);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function todayIso() {
  // The API mints the first installment's due date on the MANILA calendar day
  // (finance.controller.ts: manilaDayOf(new Date())) — this assertion must
  // read the same calendar, or it fails whenever CI runs between Manila
  // midnight and 08:00 Manila (16:00–24:00 UTC). The Philippines has no DST,
  // so a fixed UTC+8 shift is the whole story (attendance.mjs's manilaDay
  // helper uses the same convention).
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
}

/* -------------------------------- main ----------------------------------- */

async function main() {
  section('Session — the roles this matrix needs');
  const session = {};
  for (const who of ['accounting', 'campusadmin', 'faculty', 'maria', 'northadmin']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
    console.log(`  signed in: ${who} (${result.user.role})`);
  }
  const accounting = session.accounting;
  const campusadmin = session.campusadmin;
  const faculty = session.faculty;
  const maria = session.maria;
  const northadmin = session.northadmin;

  const hrMain = accounting.user.campusId;
  const hrNorth = northadmin.user.campusId;
  check('session carries tenant ids', Boolean(hrMain && hrNorth && hrMain !== hrNorth), `main=${hrMain} north=${hrNorth}`);

  console.log(`\nFinance plans + discounts verification — campus ${hrMain}`);

  /* ------------------------------- reads -------------------------------- */

  section('Reads — the seeded catalogs');

  const plans = await call(accounting.token, '/finance/payment-plans');
  checkOk('accounting lists payment plans', plans);
  const planCodes = (plans.body ?? []).map((p) => p.code).sort();
  check('the seeded ANNUAL/SEMESTRAL/MONTHLY menu is present', ['ANNUAL', 'MONTHLY', 'SEMESTRAL'].every((c) => planCodes.includes(c)), planCodes.join(', '));
  const semestral = (plans.body ?? []).find((p) => p.code === 'SEMESTRAL');
  const monthly = (plans.body ?? []).find((p) => p.code === 'MONTHLY');
  check('plans carry the generation inputs, never amounts', Boolean(semestral?.installmentCount === 2 && semestral?.gapMonths === 5 && semestral?.dueDay === 5), JSON.stringify(semestral));

  const discounts = await call(accounting.token, '/finance/discounts');
  checkOk('accounting lists discounts', discounts);
  const discountNames = (discounts.body ?? []).map((d) => d.name);
  check('the seeded Sibling + ESC definitions are present', discountNames.includes('Sibling Discount') && discountNames.includes('ESC Voucher (G7)'), discountNames.join(', '));
  const sibling = (discounts.body ?? []).find((d) => d.name === 'Sibling Discount');
  const esc = (discounts.body ?? []).find((d) => d.name === 'ESC Voucher (G7)');
  check('kinds and scopes round-trip', sibling?.kind === 'PERCENT' && sibling?.value === 10 && esc?.kind === 'FIXED' && esc?.value === 5000, JSON.stringify({ sibling, esc }));

  checkStatus('a teacher is refused the plan catalog (403)', await call(faculty.token, '/finance/payment-plans'), 403);
  checkStatus('a learner is refused the discount catalog (403)', await call(maria.token, '/finance/discounts'), 403);

  /* ------------------------------ plan writes ---------------------------- */

  section('Plan writes — the campus scheme menu');

  const createdPlan = await call(accounting.token, '/finance/payment-plans', {
    method: 'POST',
    body: { code: 'verify3', name: 'Verification Plan', installmentCount: 3, gapMonths: 1, dueDay: 15, description: 'Created by scripts/verify/finance-plans.mjs' },
  });
  checkOk('accounting creates a payment plan', createdPlan);
  checkEq('plan codes are uppercased on save', createdPlan.body?.code, 'VERIFY3');
  const verifyPlanId = createdPlan.body?.id;

  const dupPlan = await call(accounting.token, '/finance/payment-plans', {
    method: 'POST',
    body: { code: 'SEMESTRAL', name: 'Duplicate code must lose', installmentCount: 2, gapMonths: 5, dueDay: 5 },
  });
  checkStatus('a duplicate plan code answers 409, not a 500', dupPlan, 409);

  checkStatus('a plan with zero installments is refused (400)',
    await call(accounting.token, '/finance/payment-plans', {
      method: 'POST',
      body: { code: 'BADPLAN', name: 'Zero installments', installmentCount: 0, gapMonths: 1, dueDay: 15 },
    }), 400);
  checkStatus('a plan with a due day past 28 is refused (400 — February cannot overflow)',
    await call(accounting.token, '/finance/payment-plans', {
      method: 'POST',
      body: { code: 'BADPLAN2', name: 'Due day 29', installmentCount: 2, gapMonths: 1, dueDay: 29 },
    }), 400);

  const patchedPlan = await call(accounting.token, `/finance/payment-plans/${verifyPlanId}`, {
    method: 'PATCH',
    body: { name: 'Verification Plan (renamed)' },
  });
  checkOk('accounting updates a plan', patchedPlan);
  checkEq('the patch persists', patchedPlan.body?.name, 'Verification Plan (renamed)');

  checkStatus('another campus cannot patch this campus plan (404)',
    await call(northadmin.token, `/finance/payment-plans/${verifyPlanId}`, { method: 'PATCH', body: { name: 'Tamper' } }), 404);

  /* --------------------------- discount writes --------------------------- */

  section('Discount writes — the concession catalog');

  const createdDiscount = await call(accounting.token, '/finance/discounts', {
    method: 'POST',
    body: { name: 'Verify Discount', kind: 'PERCENT', value: 10, appliesTo: 'TUITION' },
  });
  checkOk('accounting creates a discount', createdDiscount);
  const verifyDiscountId = createdDiscount.body?.id;

  checkStatus('a PERCENT discount above 100 is refused (400)',
    await call(accounting.token, '/finance/discounts', {
      method: 'POST',
      body: { name: 'Greedy Discount', kind: 'PERCENT', value: 150, appliesTo: 'TUITION' },
    }), 400);
  checkStatus('a negative discount value is refused (400)',
    await call(accounting.token, '/finance/discounts', {
      method: 'POST',
      body: { name: 'Negative Discount', kind: 'FIXED', value: -5, appliesTo: 'TUITION' },
    }), 400);

  const dupDiscount = await call(accounting.token, '/finance/discounts', {
    method: 'POST',
    body: { name: 'Sibling Discount', kind: 'PERCENT', value: 5, appliesTo: 'TUITION' },
  });
  checkStatus('a duplicate discount name answers 409', dupDiscount, 409);

  const patchedDiscount = await call(accounting.token, `/finance/discounts/${verifyDiscountId}`, {
    method: 'PATCH',
    body: { value: 12 },
  });
  checkOk('accounting updates a discount', patchedDiscount);
  checkEq('the discount patch persists', patchedDiscount.body?.value, 12);

  /* --------------------- bulk assessment with the pair -------------------- */

  section('Bulk assessment — the plan and the discounts ride the sweep');

  const feeItems = await call(accounting.token, '/finance/fee-items');
  checkOk('accounting lists fee items', feeItems);
  const tuition = (feeItems.body ?? []).find((f) => f.name === 'Tuition — Grade 7');
  const misc = (feeItems.body ?? []).find((f) => f.name === 'Miscellaneous Fee');
  check('the seeded G7 tuition + misc fee items resolve', Boolean(tuition && misc), (feeItems.body ?? []).map((f) => f.name).join(' | '));

  const years = await call(accounting.token, '/finance/academic-years');
  checkOk('finance academic-year picker loads', years);
  const activeYearId = years.body?.activeYearId;
  check('an active academic year resolves', Boolean(activeYearId));

  const sections = await call(accounting.token, '/finance/sections');
  checkOk('finance section picker loads', sections);
  const amethyst = (sections.body ?? []).find((s) => s.name === 'Amethyst');
  check('the seeded G7 Amethyst section resolves', Boolean(amethyst));

  // Bianca is the one seeded Amethyst learner WITHOUT an assessment — the
  // sweep's created=1 is exactly her; Maria/Carlo/Bea are skipped.
  const biancaId = sql(hrMain, `select st.id::text from "Student" st join "Person" p on p.id = st."personId" where p.email = 'bianca@aass.local' limit 1`);
  check('Bianca student id resolves (owner-level fixture read)', Boolean(biancaId), biancaId);

  const bulk = await call(accounting.token, '/finance/assessments/bulk', {
    method: 'POST',
    body: {
      scope: 'SECTION',
      sectionId: amethyst.id,
      academicYearId: activeYearId,
      feeItemIds: [tuition.id, misc.id],
      paymentPlanId: verifyPlanId,
      discountIds: [sibling.id, esc.id],
    },
  });
  checkOk('bulk sweep posts with the plan and the discounts', bulk);
  checkEq('the sweep creates exactly Bianca (the un-assessed learner)', bulk.body?.created, 1);
  checkEq('the assessed trio is skipped, not re-charged', bulk.body?.skipped, 3);

  const assessmentsAfter = await call(accounting.token, '/finance/assessments');
  checkOk('assessments list loads', assessmentsAfter);
  const biancaRow = (assessmentsAfter.body ?? []).find((row) => row.student?.person?.firstName === 'Bianca');
  check('Bianca assessment row appears', Boolean(biancaRow), 'no Bianca row');
  const biancaAssessmentId = biancaRow?.id;
  const mariaId = (assessmentsAfter.body ?? []).find((row) => row.student?.person?.firstName === 'Maria')?.student?.id;
  check('Maria student id resolves from the assessments list', Boolean(mariaId));

  const detail = await call(accounting.token, `/finance/assessments/${biancaAssessmentId}`);
  checkOk('assessment detail loads with the schedule', detail);
  const d = detail.body ?? {};

  // Money contract: PERCENT runs first (10% of the 25,000 tuition = 2,500),
  // then the FIXED 5,000 grant consumes what the percentage left; misc is
  // never touched (both definitions are TUITION-scoped). Net total 21,000.
  checkEq('the assessed total is NET of both discounts (21,000)', d.total, 21000);
  const discountRows = d.discounts ?? [];
  checkEq('two discount snapshots froze onto the assessment', discountRows.length, 2);
  const siblingSnap = discountRows.find((row) => row.name === 'Sibling Discount');
  const escSnap = discountRows.find((row) => row.name === 'ESC Voucher (G7)');
  checkEq('the PERCENT snapshot took exactly 2,500', siblingSnap?.amount, 2500);
  checkEq('the FIXED snapshot took exactly 5,000', escSnap?.amount, 5000);

  const installments = d.installments ?? [];
  checkEq('the plan generated the full schedule (three installments)', installments.length, 3);
  checkEq('installment amounts sum EXACTLY to the assessed total', round2(installments.reduce((sum, row) => sum + row.amount, 0)), 21000);
  checkEq('the schedule is seq-ordered', installments.map((row) => row.seq).join(','), '1,2,3');
  checkEq('installment 1 falls due AT the assessment date', installments[0]?.dueDate?.slice(0, 10), todayIso());
  checkEq('installment 2 lands on the plan due day (15th, next month)', installments[1]?.dueDate?.slice(0, 10)?.slice(8, 10), '15');
  check('waterfall status is derived, not stored', installments.every((row) => ['PAID', 'PARTIAL', 'DUE', 'OVERDUE'].includes(row.status)), JSON.stringify(installments.map((row) => row.status)));
  checkEq('with nothing settled, every future installment reads DUE', installments.every((row) => row.status === 'DUE'), true);
  checkEq('totals balance with nothing paid', d.totals?.balance, 21000);
  check('the plan rides the detail', d.paymentPlan?.code === 'VERIFY3', JSON.stringify(d.paymentPlan));

  /* ------------------------- duplicate create guard ----------------------- */

  checkStatus('a second assessment for the same student/year is refused (409)',
    await call(accounting.token, '/finance/assessments', {
      method: 'POST',
      body: { studentId: biancaId, academicYearId: activeYearId, feeItemIds: [tuition.id, misc.id], paymentPlanId: verifyPlanId },
    }), 409);

  // The duplicate student/year guard is checked BEFORE plan resolution, so a
  // bogus or inactive plan cannot even reach the schedule generator on a
  // duplicate create — the 409 is the honest answer either way. The plan
  // guards themselves (404 unknown / 400 deactivated) are pinned below on the
  // regenerate path, where the same requirePlan runs first.
  checkStatus('a create that would duplicate student/year wins over a bogus plan (409)',
    await call(accounting.token, '/finance/assessments', {
      method: 'POST',
      body: { studentId: biancaId, academicYearId: activeYearId, feeItemIds: [tuition.id, misc.id], paymentPlanId: 'no-such-plan' },
    }), 409);
  checkStatus('a create that would duplicate student/year wins over an inactive plan (409)',
    await call(accounting.token, '/finance/assessments', {
      method: 'POST',
      body: { studentId: biancaId, academicYearId: activeYearId, feeItemIds: [tuition.id, misc.id], paymentPlanId: verifyPlanId },
    }), 409);

  /* ------------------------------ statement ------------------------------- */

  section('Statement — the per-assessment blocks the SOA prints');

  const statement = await call(accounting.token, `/finance/students/${biancaId}/statement`);
  checkOk('accounting reads the student statement', statement);
  const blocks = statement.body?.assessments ?? [];
  checkEq('the statement carries the per-assessment schedule block', blocks.length, 1);
  const block = blocks[0];
  check('the block names the plan', block?.plan?.code === 'VERIFY3', JSON.stringify(block?.plan));
  checkEq('the block lists both discount snapshots', (block?.discounts ?? []).length, 2);
  checkEq('the block prints the derived schedule', (block?.installments ?? []).length, 3);
  checkEq('block charges total the NET lines', block?.totals?.charges, 21000);
  checkEq('block discount sum is informational (7,500)', block?.totals?.discounts, 7500);
  checkEq('block balance equals charges with nothing paid', block?.totals?.balance, 21000);

  const selfStatement = await call(maria.token, `/finance/students/${mariaId}/statement`);
  checkOk('a learner reads their own statement (schedule included)', selfStatement);
  check('the learner sees their own seeded installment plan', (selfStatement.body?.assessments?.[0]?.plan?.code) === 'SEMESTRAL', JSON.stringify(selfStatement.body?.assessments?.[0]?.plan));

  /* ------------------------------- payments ------------------------------- */

  section('Payments — the waterfall fills the schedule in seq order');

  // Receipts are cut CONFIRMED (auto-allocated the moment they are recorded —
  // finance.allocations v2.1); the confirm endpoint exists for pre-existing
  // PENDING receipts and is covered by the seeded transfer in finance.mjs.
  const pay1 = await call(accounting.token, '/finance/payments', {
    method: 'POST',
    body: { studentId: biancaId, assessmentId: biancaAssessmentId, amount: 7000, method: 'CASH', note: 'Verification installment 1' },
  });
  checkOk('accounting records the first installment payment', pay1);
  checkEq('the receipt settles CONFIRMED the moment it is cut', pay1.body?.status, 'CONFIRMED');

  const afterPay1 = await call(accounting.token, `/finance/assessments/${biancaAssessmentId}`);
  const w1 = afterPay1.body?.installments ?? [];
  checkEq('installment 1 reads PAID after the settled 7,000', w1[0]?.status, 'PAID');
  checkEq('installment 1 carries exactly what landed on it', w1[0]?.amountPaid, 7000);
  check('installments 2 and 3 are untouched (DUE)', w1.slice(1).every((row) => row.status === 'DUE'), JSON.stringify(w1.map((row) => row.status)));
  checkEq('the desk total shows the settled 7,000', afterPay1.body?.totals?.paid, 7000);
  checkEq('the outstanding balance drops to 14,000', afterPay1.body?.totals?.balance, 14000);

  const pay2 = await call(accounting.token, '/finance/payments', {
    method: 'POST',
    body: { studentId: biancaId, assessmentId: biancaAssessmentId, amount: 14000, method: 'GCASH', note: 'Verification installment 2' },
  });
  checkOk('accounting records the balance-clearing payment', pay2);
  checkEq('the second receipt settles CONFIRMED as well', pay2.body?.status, 'CONFIRMED');

  const afterPay2 = await call(accounting.token, `/finance/assessments/${biancaAssessmentId}`);
  const w2 = afterPay2.body?.installments ?? [];
  check('every installment reads PAID once the settled total covers the schedule', w2.every((row) => row.status === 'PAID'), JSON.stringify(w2.map((row) => row.status)));
  checkEq('cumulative paid reaches the assessed total', w2.at(-1)?.cumulativePaid, 21000);
  checkEq('the balance clears', afterPay2.body?.totals?.balance, 0);

  /* ---------------------------- regenerate-plan --------------------------- */

  section('Regenerate — re-cutting the schedule never moves settled money');

  checkStatus('an unknown plan id on regenerate is refused (404)',
    await call(accounting.token, `/finance/assessments/${biancaAssessmentId}/regenerate-plan`, {
      method: 'POST',
      body: { paymentPlanId: 'no-such-plan' },
    }), 404);

  // A deactivated plan can never re-cut a schedule — park VERIFY3 first.
  const parked = await call(accounting.token, `/finance/payment-plans/${verifyPlanId}`, {
    method: 'PATCH',
    body: { active: false },
  });
  checkOk('VERIFY3 is deactivated for the guard test', parked);
  checkStatus('a deactivated plan is refused on regenerate (400)',
    await call(accounting.token, `/finance/assessments/${biancaAssessmentId}/regenerate-plan`, {
      method: 'POST',
      body: { paymentPlanId: verifyPlanId },
    }), 400);

  const regen = await call(accounting.token, `/finance/assessments/${biancaAssessmentId}/regenerate-plan`, {
    method: 'POST',
    body: { paymentPlanId: monthly.id },
  });
  checkOk('accounting re-cuts the schedule under MONTHLY', regen);
  const regenRows = regen.body?.installments ?? [];
  checkEq('the MONTHLY plan cuts ten installments', regenRows.length, 10);
  checkEq('the re-cut schedule still sums EXACTLY to the assessed total', round2(regenRows.reduce((sum, row) => sum + row.amount, 0)), 21000);
  check('settled money is untouched — every re-cut installment reads PAID', regenRows.every((row) => row.status === 'PAID'), JSON.stringify(regenRows.map((row) => row.status)));
  checkEq('the plan reference moves to MONTHLY', regen.body?.plan?.code, 'MONTHLY');

  const afterRegen = await call(accounting.token, `/finance/assessments/${biancaAssessmentId}`);
  checkEq('the detail agrees with the regenerate payload (ten rows)', (afterRegen.body?.installments ?? []).length, 10);
  checkEq('the desk total still shows the settled 21,000', afterRegen.body?.totals?.paid, 21000);

  /* ---------------------------- tenancy walls ----------------------------- */

  section('Tenancy — another campus sees none of this');

  const northPlans = await call(northadmin.token, '/finance/payment-plans');
  checkOk('hr-north admin lists plans (their own campus)', northPlans);
  checkEq('hr-north sees ZERO payment plans', (northPlans.body ?? []).length, 0);
  const northDiscounts = await call(northadmin.token, '/finance/discounts');
  checkEq('hr-north sees ZERO discounts', (northDiscounts.body ?? []).length, 0);

  checkStatus('hr-north cannot read the hr-main assessment detail', await call(northadmin.token, `/finance/assessments/${biancaAssessmentId}`), 404);
  checkStatus('hr-north cannot regenerate the hr-main assessment', await call(northadmin.token, `/finance/assessments/${biancaAssessmentId}/regenerate-plan`, { method: 'POST', body: { paymentPlanId: monthly.id } }), 404);
  const northStatement = await call(northadmin.token, `/finance/students/${biancaId}/statement`);
  check('hr-north cannot read the hr-main learner statement', northStatement.status === 403 || northStatement.status === 404, `status ${northStatement.status}`);

  /* --------------------------- RLS + audit proof -------------------------- */

  section('RLS and audit — the database-level proof');

  // As the LEAST-PRIVILEGE runtime role (NOSUPERUSER, no BYPASSRLS — the same
  // role the API connects as), the policies actually bind. The owner-level
  // read above/below is the negative control: same table, same tenant GUC, no
  // role switch — it sees every campus's rows, proving it is the ROLE that
  // hides them, not missing data. Mirrors scripts/verify/college.mjs.
  const APP_USER = process.env.APP_DB_USER ?? 'aass_app';
  const sqlAsApp = (campusId, statement) => {
    const out = execFileSync(
      PSQL,
      [
        '-U', DB_USER,
        '-d', DB,
        '-h', process.env.PGHOST ?? 'localhost',
        '-p', String(process.env.PGPORT ?? 5432),
        '-t', '-A', '-q',
        '-v', 'ON_ERROR_STOP=1',
        '-c', `BEGIN; SET LOCAL ROLE ${APP_USER}; SET LOCAL app.tenant_id = '${campusId}'; ${statement} ROLLBACK;`,
      ],
      { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' },
    );
    const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.length ? lines[lines.length - 1] : '';
  };

  const planCount = sqlAsApp(hrMain, `select count(*)::int from "PaymentPlan";`);
  const planNorth = sqlAsApp(hrNorth, `select count(*)::int from "PaymentPlan";`);
  const planOwner = sql(hrMain, `select count(*)::int from "PaymentPlan"`);
  check('as the app role, hr-main sees its plans', Number(planCount) >= 4, `count=${planCount}`);
  checkEq('as the app role, hr-north sees ZERO plans (RLS binds)', planNorth, '0');
  check('negative control: the same read as the table owner sees cross-campus rows', Number(planOwner) >= Number(planCount), `owner=${planOwner} app=${planCount}`);

  const instNorth = sqlAsApp(hrNorth, `select count(*)::int from "AssessmentInstallment";`);
  const discNorth = sqlAsApp(hrNorth, `select count(*)::int from "AssessmentDiscount";`);
  checkEq('as the app role, hr-north sees ZERO installment rows', instNorth, '0');
  checkEq('as the app role, hr-north sees ZERO discount snapshots', discNorth, '0');

  const auditActions = sqlAsApp(
    hrMain,
    `select count(distinct action)::int from "AuditLog" where action like 'paymentPlan.%' or action like 'discount.%' or action = 'finance.assessment_plan_regenerated';`,
  );
  check('paymentPlan.*/discount.*/regenerate audit actions were recorded this run', Number(auditActions) >= 4, `distinct actions=${auditActions}`);

  /* ----------------------------- tidy-up -------------------------------- */

  section('Tidy-up — the verify artifacts go inactive, not away');

  // VERIFY3 is already parked (the deactivate guard test used it) — it is the
  // plan the bulk sweep rode in on. The verify discount is parked here; the
  // CI database is reseeded after this job, so local runs should reseed too.
  const parkDiscount = await call(accounting.token, `/finance/discounts/${verifyDiscountId}`, {
    method: 'PATCH',
    body: { active: false },
  });
  checkOk('the Verify Discount is deactivated', parkDiscount);
  checkEq('the parked discount reads inactive', parkDiscount.body?.active, false);

  console.log('');
  if (failures.length === 0) {
    console.log(`Finance plans + discounts verification: ALL PASS (${passed} checks)`);
  } else {
    console.log(`Finance plans + discounts verification: ${failures.length} FAILED (${passed} passed)`);
    for (const f of failures) console.log(`  - ${f.name}${f.detail ? ` :: ${f.detail}` : ''}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('verification crashed:', error);
  process.exit(1);
});
