#!/usr/bin/env node
/**
 * Finance & billing integration matrix.
 *
 * Runs only against the disposable PostgreSQL database created by the
 * full-stack GitHub Actions job. It exercises the real API, tenant context,
 * ledger transactions, receipt lifecycle, FIFO allocations and family access.
 * The workflow reseeds the disposable database after this script.
 */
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
  return { status: response.status, body: payload, raw, contentType: response.headers.get('content-type') };
}

async function login(user) {
  const response = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${user}@aass.local`, password: PASSWORD },
  });
  if (response.status !== 200) {
    throw new Error(`login failed for ${user}: ${response.status} ${message(response)}`);
  }
  return response.body.accessToken;
}

function requireStatus(name, response, statuses) {
  check(name, statuses.includes(response.status),
    `expected ${statuses.join('/')} got ${response.status}: ${message(response)}`);
  if (!statuses.includes(response.status)) {
    throw new Error(`${name} failed; stopping dependent finance checks.`);
  }
  return response.body;
}

function personFirstName(record) {
  return record?.student?.person?.firstName ?? record?.person?.firstName ?? '';
}

function paymentAllocationTotal(payment) {
  return Math.round((payment.allocations ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0) * 100) / 100;
}

function outstanding(statement) {
  return Math.round((statement.items ?? []).reduce((sum, row) => sum + Number(row.outstanding ?? 0), 0) * 100) / 100;
}

async function main() {
  console.log('\nI-LEARN finance integration verification (disposable PostgreSQL only)');

  // One login for each role keeps the test comfortably within the shared
  // unauthenticated login limiter while still proving distinct role paths.
  const [accounting, faculty, maria, parent, parent2] = await Promise.all([
    login('accounting'),
    login('faculty'),
    login('maria'),
    login('parent'),
    login('parent2'),
  ]);

  const [
    overviewResponse,
    feeItemsResponse,
    yearsResponse,
    sectionsResponse,
    assessmentsResponse,
    paymentsResponse,
    agingResponse,
    csvResponse,
  ] = await Promise.all([
    call(accounting, '/finance/overview'),
    call(accounting, '/finance/fee-items'),
    call(accounting, '/finance/academic-years'),
    call(accounting, '/finance/sections'),
    call(accounting, '/finance/assessments'),
    call(accounting, '/finance/payments'),
    call(accounting, '/finance/reports/aging'),
    call(accounting, '/finance/reports/aging.csv'),
  ]);

  requireStatus('accounting can read the finance overview', overviewResponse, [200]);
  const feeItems = requireStatus('accounting can list fee items', feeItemsResponse, [200]);
  const years = requireStatus('finance academic-year picker loads', yearsResponse, [200]);
  const sections = requireStatus('finance section picker loads', sectionsResponse, [200]);
  const assessments = requireStatus('finance assessments load', assessmentsResponse, [200]);
  const payments = requireStatus('finance payment ledger loads', paymentsResponse, [200]);
  requireStatus('receivables aging report loads', agingResponse, [200]);
  check('receivables aging CSV downloads', csvResponse.status === 200 &&
    /text\/csv/i.test(csvResponse.contentType ?? ''),
    `status ${csvResponse.status}, body ${String(csvResponse.raw).slice(0, 100)}`);

  check('seeded finance fixtures are visible to accounting',
    Array.isArray(feeItems) && feeItems.length >= 5 &&
    Array.isArray(assessments) && assessments.length >= 5 &&
    Array.isArray(payments) && payments.length >= 4);

  const findStudentAssessment = (firstName) =>
    assessments.find((row) => personFirstName(row) === firstName);
  const mariaAssessment = findStudentAssessment('Maria');
  const juanAssessment = findStudentAssessment('Juan');
  const angelAssessment = findStudentAssessment('Angel');
  const carloAssessment = findStudentAssessment('Carlo');
  const beaAssessment = findStudentAssessment('Bea');
  if (![mariaAssessment, juanAssessment, angelAssessment, carloAssessment, beaAssessment].every(Boolean)) {
    throw new Error('Finance seed is missing one of Maria, Juan, Angel, Carlo or Bea assessment fixtures.');
  }

  const mariaId = mariaAssessment.student.id;
  const juanId = juanAssessment.student.id;
  const angelId = angelAssessment.student.id;
  const carloId = carloAssessment.student.id;
  const beaId = beaAssessment.student.id;

  // Family statement authorization is deliberately checked through the same
  // finance statement route used by the portal; unrelated guardians must not
  // infer a learner's balances.
  requireStatus('a learner can read their own fee statement',
    await call(maria, `/finance/students/${mariaId}/statement`), [200]);
  requireStatus('a linked parent can read their child fee statement',
    await call(parent, `/finance/students/${mariaId}/statement`), [200]);
  requireStatus('a parent can read the second linked child statement',
    await call(parent2, `/finance/students/${angelId}/statement`), [200]);
  check('a learner cannot read another learner fee statement',
    (await call(maria, `/finance/students/${juanId}/statement`)).status === 403);
  check('an unrelated parent cannot read another family fee statement',
    (await call(parent2, `/finance/students/${mariaId}/statement`)).status === 403);
  check('faculty cannot open accounting overview',
    (await call(faculty, '/finance/overview')).status === 403);

  check('payment reference rejects oversized input before persistence',
    (await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: mariaId,
        assessmentId: mariaAssessment.id,
        amount: 1,
        method: 'CASH',
        reference: 'R'.repeat(121),
      },
    })).status === 400);

  // Fee item CRUD and validation.
  const feeItem = requireStatus('accounting can create a fee item',
    await call(accounting, '/finance/fee-items', {
      method: 'POST',
      body: { name: 'CI Finance Matrix Fee', amount: 700, category: 'MISC', active: true },
    }), [201]);
  const patchedFee = requireStatus('accounting can update a fee item',
    await call(accounting, `/finance/fee-items/${feeItem.id}`, {
      method: 'PATCH',
      body: { amount: 777.25 },
    }), [200]);
  check('fee item update persists exact peso-centavo amount',
    Number(patchedFee.amount) === 777.25);
  check('negative fee amounts are rejected',
    (await call(accounting, '/finance/fee-items', {
      method: 'POST',
      body: { name: 'Invalid CI Fee', amount: -1, category: 'MISC' },
    })).status === 400);

  // A student must not acquire two assessments in the same academic year.
  check('duplicate student/year assessment is rejected',
    (await call(accounting, '/finance/assessments', {
      method: 'POST',
      body: { studentId: mariaId, feeItemIds: [feeItem.id] },
    })).status === 409);

  // Bulk assessment is previewed before writes and is safe to retry. These are
  // synthetic enrolments in the disposable CI database, never school records.
  const activeYearId = years.activeYearId;
  const targetSection = sections.find((row) => row.name === 'Amethyst');
  check('academic year and Grade 7 section are available for bulk preview',
    Boolean(activeYearId && targetSection));
  // Unknown/foreign academic-year IDs must be rejected before either
  // previewing candidates or starting a bulk assessment write.
  const invalidYearQuery = '?scope=SECTION&sectionId=unknown-section&academicYearId=foreign-or-unknown-year';
  check('bulk assessment preview rejects an unknown academic year',
    (await call(accounting, `/finance/assessments/bulk-preview${invalidYearQuery}`)).status === 404);
  check('bulk assessment creation rejects an unknown academic year',
    (await call(accounting, '/finance/assessments/bulk', {
      method: 'POST',
      body: {
        scope: 'SECTION',
        sectionId: 'unknown-section',
        academicYearId: 'foreign-or-unknown-year',
        feeItemIds: [feeItem.id],
      },
    })).status === 404);

  if (activeYearId && targetSection) {
    const query = `?scope=SECTION&sectionId=${encodeURIComponent(targetSection.id)}&academicYearId=${encodeURIComponent(activeYearId)}`;
    const preview = requireStatus('bulk assessment preview returns target/skip counts',
      await call(accounting, `/finance/assessments/bulk-preview${query}`), [200]);
    const bulkPayload = {
      scope: 'SECTION',
      sectionId: targetSection.id,
      academicYearId: activeYearId,
      feeItemIds: [feeItem.id],
    };
    const concurrentBulk = await Promise.all([
      call(accounting, '/finance/assessments/bulk', { method: 'POST', body: bulkPayload }),
      call(accounting, '/finance/assessments/bulk', { method: 'POST', body: bulkPayload }),
    ]);
    check('overlapping bulk assessment runs both finish without unique-key errors',
      concurrentBulk.every((response) => response.status === 201),
      concurrentBulk.map((response) => `${response.status}: ${message(response)}`).join(' | '));
    if (!concurrentBulk.every((response) => response.status === 201)) {
      throw new Error('Concurrent bulk assessment requests did not both complete.');
    }
    const [firstBulk, secondBulk] = concurrentBulk.map((response) => response.body);
    check('overlapping bulk runs create each assessment exactly once',
      firstBulk.created + secondBulk.created === preview.targets &&
      firstBulk.skipped + secondBulk.skipped === preview.skipped + preview.targets,
      JSON.stringify({ preview, firstBulk, secondBulk }));
    const retryBulk = requireStatus('bulk assessment can be retried safely',
      await call(accounting, '/finance/assessments/bulk', {
        method: 'POST',
        body: {
          scope: 'SECTION',
          sectionId: targetSection.id,
          academicYearId: activeYearId,
          feeItemIds: [feeItem.id],
        },
      }), [201]);
    check('repeat bulk run creates no duplicate student/year assessments',
      retryBulk.created === 0);
  }

  // Confirm a real pending synthetic bank transfer. The endpoint must stamp the
  // confirmation and produce the FIFO allocation inside its ledger transaction.
  const pendingAngel = payments.find((row) =>
    row.status === 'PENDING' && personFirstName(row) === 'Angel');
  check('seed includes a pending Angel payment for confirmation', Boolean(pendingAngel));
  if (pendingAngel) {
    const confirmations = await Promise.all([
      call(accounting, `/finance/payments/${pendingAngel.id}/confirm`, { method: 'POST' }),
      call(accounting, `/finance/payments/${pendingAngel.id}/confirm`, { method: 'POST' }),
    ]);
    const winners = confirmations.filter((response) => response.status === 201);
    const losers = confirmations.filter((response) => response.status === 404);
    check('two simultaneous confirmations produce exactly one winner',
      winners.length === 1 && losers.length === 1,
      confirmations.map((response) => `${response.status}: ${message(response)}`).join(' | '));
    const confirmed = winners[0]?.body;
    check('the winning confirmation changes status and allocates the received amount once',
      confirmed?.status === 'CONFIRMED' &&
      Math.abs(paymentAllocationTotal(confirmed) - Number(confirmed.amount)) < 0.01,
      JSON.stringify({ status: confirmed?.status, amount: confirmed?.amount, allocated: paymentAllocationTotal(confirmed ?? {}) }));
    const afterRace = await call(accounting, `/finance/payments/${pendingAngel.id}/confirm`, { method: 'POST' });
    check('a payment remains non-confirmable after the concurrent race',
      afterRace.status === 404,
      `${afterRace.status}: ${message(afterRace)}`);
  }

  // Real recorded payments are immediately confirmed, carry an OR number and
  // apply FIFO allocations. Carlo's clean seeded ledger is used for this test.
  const carloBefore = requireStatus('accounting can read Carlo statement before payment',
    await call(accounting, `/finance/students/${carloId}/statement`), [200]);
  const carloBeforeOutstanding = outstanding(carloBefore);
  const firstPayment = requireStatus('accounting can record a normal cash payment',
    await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: carloId,
        assessmentId: carloAssessment.id,
        amount: 1000,
        method: 'CASH',
        note: 'CI finance allocation test',
      },
    }), [201]);
  check('recorded payment receives an OR and full FIFO allocation',
    firstPayment.status === 'CONFIRMED' &&
    Boolean(firstPayment.orNumber) &&
    Math.abs(paymentAllocationTotal(firstPayment) - 1000) < 0.01 &&
    Number(firstPayment.unallocated) === 0);
  const carloAfterFirst = requireStatus('statement updates after the receipt posts',
    await call(accounting, `/finance/students/${carloId}/statement`), [200]);
  check('statement balance decreases by the confirmed payment',
    Math.abs(carloBeforeOutstanding - outstanding(carloAfterFirst) - 1000) < 0.01);

  check('overpayment is blocked unless explicitly marked as advance',
    (await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: carloId,
        assessmentId: carloAssessment.id,
        amount: 1000000,
        method: 'CASH',
      },
    })).status === 400);

  const advance = requireStatus('accounting can deliberately record an advance',
    await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: carloId,
        assessmentId: carloAssessment.id,
        amount: 30000,
        method: 'CASH',
        allowOverpayment: true,
        note: 'CI explicit advance test',
      },
    }), [201]);
  check('advance allocates outstanding fees and preserves unallocated credit',
    Number(advance.unallocated) > 0 &&
    Math.abs(paymentAllocationTotal(advance) + Number(advance.unallocated) - 30000) < 0.01);

  const carloAfterAdvance = requireStatus('statement reports account credit after an advance',
    await call(accounting, `/finance/students/${carloId}/statement`), [200]);
  check('statement credit equals the deliberately unallocated advance',
    Math.abs(Number(carloAfterAdvance.totals.creditAdvance) - Number(advance.unallocated)) < 0.01);

  // The OR correction workflow preserves the cancelled receipt and mints a
  // fresh number for its replacement; allocation records remain as audit data.
  const juanVoidTarget = requireStatus('accounting can read Juan statement before OR correction',
    await call(accounting, `/finance/students/${juanId}/statement`), [200]);
  const voidCandidate = requireStatus('accounting can record the OR to be corrected',
    await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: juanId,
        assessmentId: juanAssessment.id,
        amount: 500,
        method: 'CASH',
        note: 'CI void/reissue lifecycle test',
      },
    }), [201]);
  const voided = requireStatus('accounting can void a confirmed receipt with a reason',
    await call(accounting, `/finance/payments/${voidCandidate.id}/void`, {
      method: 'POST',
      body: { reason: 'CI test: verify incorrect OR can be voided safely.' },
    }), [201]);
  check('void keeps the original OR number and marks receipt VOIDED',
    voided.status === 'VOIDED' && voided.orNumber === voidCandidate.orNumber);
  const reissued = requireStatus('accounting can reissue a voided payment',
    await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: juanId,
        assessmentId: juanAssessment.id,
        amount: 500,
        method: 'CASH',
        reissueOfId: voidCandidate.id,
        note: 'CI replacement receipt',
      },
    }), [201]);
  check('reissued receipt references voided original and gets a new OR',
    reissued.reissueOfId === voidCandidate.id &&
    Boolean(reissued.orNumber) &&
    reissued.orNumber !== voidCandidate.orNumber &&
    Math.abs(paymentAllocationTotal(reissued) - 500) < 0.01);
  check('reissue history remains visible in the student ledger',
    (await call(accounting, `/finance/payments?status=VOIDED`)).body
      .some((row) => row.id === voidCandidate.id));

  const duplicateReissue = await call(accounting, '/finance/payments', {
    method: 'POST',
    body: {
      studentId: juanId,
      assessmentId: juanAssessment.id,
      amount: 500,
      method: 'CASH',
      reissueOfId: voidCandidate.id,
      note: 'CI duplicate replacement must be rejected',
    },
  });
  check('a voided receipt cannot be reissued more than once',
    duplicateReissue.status === 409,
    `status ${duplicateReissue.status}: ${message(duplicateReissue)}`);

  // Refund is a separate reversal path: allocations stay for audit, but the
  // statement must immediately stop counting them as paid/covered.
  const juanBeforeRefund = requireStatus('read Juan statement before refund',
    await call(accounting, `/finance/students/${juanId}/statement`), [200]);
  const refundable = requireStatus('record a separate payment for refund testing',
    await call(accounting, '/finance/payments', {
      method: 'POST',
      body: {
        studentId: juanId,
        assessmentId: juanAssessment.id,
        amount: 750,
        method: 'CASH',
        note: 'CI refund lifecycle test',
      },
    }), [201]);
  const refund = requireStatus('accounting can refund a confirmed receipt with a note',
    await call(accounting, `/finance/payments/${refundable.id}/refund`, {
      method: 'POST',
      body: { note: 'CI test: refund the synthetic receipt.' },
    }), [201]);
  check('refund preserves the receipt as REFUNDED',
    refund.status === 'REFUNDED');
  const juanAfterRefund = requireStatus('statement reloads after refund',
    await call(accounting, `/finance/students/${juanId}/statement`), [200]);
  check('refunded money is excluded from the confirmed paid total',
    Math.abs(Number(juanBeforeRefund.totals.totalPaidConfirmed) -
      Number(juanAfterRefund.totals.totalPaidConfirmed)) < 0.01);
  check('refunded receipt remains visible in the statement history',
    juanAfterRefund.payments.some((row) => row.id === refundable.id && row.status === 'REFUNDED'));
  check('refund response includes an immutable dated refund event',
    Boolean(refund.refund?.id) &&
    refund.refund?.paymentId === refundable.id &&
    Number(refund.refund?.amount) === Number(refundable.amount) &&
    Number(refund.refund?.amount) === 750 &&
    Boolean(refund.refund?.refundedAt) &&
    Boolean(refund.refund?.actorId) &&
    Boolean(refund.refund?.reason));
  const duplicateRefund = await call(accounting, `/finance/payments/${refundable.id}/refund`, {
    method: 'POST',
    body: { note: 'CI duplicate refund must be rejected.' },
  });
  check('a second refund attempt cannot create a duplicate refund event',
    duplicateRefund.status === 404,
    `status ${duplicateRefund.status}: ${message(duplicateRefund)}`);

  // Reconcile the actual refund business day. This exercises the persisted
  // PaymentRefund row through the tenant-scoped collections endpoint, not
  // merely the pure cash-summary helper.
  const refundBusinessDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(refund.refund.refundedAt));
  const refundDayReport = requireStatus('collections report loads the refund business day',
    await call(accounting,
      `/finance/reports/collections?day=${refundBusinessDay}&orFrom=${encodeURIComponent(refundable.orNumber)}&orTo=${encodeURIComponent(refundable.orNumber)}`),
    [200]);
  check('refund business day shows the refund as a separate cash outflow',
    refundDayReport.refundRows?.some((row) =>
      row.id === refund.refund.id &&
      row.paymentId === refundable.id &&
      row.orNumber === refundable.orNumber &&
      Number(row.amount) === 750 &&
      row.refundedAt === refund.refund.refundedAt),
    JSON.stringify({ day: refundBusinessDay, refundRows: refundDayReport.refundRows }));
  check('refund business day totals expose gross, refund and net amounts',
    Number(refundDayReport.totals?.refundedAmount) === 750 &&
    Number(refundDayReport.totals?.refundCount) === 1 &&
    Number(refundDayReport.totals?.netAmount) ===
      Number(refundDayReport.totals?.amount) - 750,
    JSON.stringify(refundDayReport.totals));

  // The receipt remains gross on its original paidAt business day even after
  // its status becomes REFUNDED; the refund event is never substituted for it.
  const receiptBusinessDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(refundable.paidAt));
  const receiptDayReport = requireStatus('collections report loads the original receipt business day',
    await call(accounting,
      `/finance/reports/collections?day=${receiptBusinessDay}&orFrom=${encodeURIComponent(refundable.orNumber)}&orTo=${encodeURIComponent(refundable.orNumber)}`),
    [200]);
  check('original receipt remains in gross collections after refund',
    receiptDayReport.rows?.some((row) =>
      row.id === refundable.id &&
      row.status === 'REFUNDED' &&
      Number(row.amount) === 750),
    JSON.stringify({ day: receiptBusinessDay, rows: receiptDayReport.rows }));

  // A dated, OR-filtered collections report is a reconciliation cross-check
  // against the fixture's known August 15 cash receipt.
  const collections = requireStatus('collections report supports a day and OR range filter',
    await call(accounting,
      '/finance/reports/collections?day=2026-08-15&orFrom=2026-0001&orTo=2026-0001'), [200]);
  check('collections report contains only the requested confirmed OR',
    collections.rows?.length === 1 &&
    collections.rows[0].orNumber === '2026-0001' &&
    Math.abs(Number(collections.totals?.amount) - 10000) < 0.01);

  // Finally deactivate the temporary fee item so the list filter is exercised.
  requireStatus('accounting can deactivate a fee item',
    await call(accounting, `/finance/fee-items/${feeItem.id}`, {
      method: 'PATCH',
      body: { active: false },
    }), [200]);
  const inactive = requireStatus('inactive fee-item filter works',
    await call(accounting, '/finance/fee-items?active=false'), [200]);
  check('deactivated fee item is returned by active=false filter',
    inactive.some((row) => row.id === feeItem.id));

  console.log(`\nFinance integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
