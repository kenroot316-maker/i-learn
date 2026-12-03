/**
 * Headless browser pass for the AASS web app.
 *
 * Drives a real Chrome/Edge over the DevTools Protocol against the servers
 * already running on :3000 (web) and :4000 (api). For each route it captures a
 * full-page screenshot AND asserts the things a person reviewing the page would
 * actually notice:
 *
 *   - uncaught exceptions and console errors
 *   - an error boundary / blank document
 *   - images that failed to decode
 *   - horizontal overflow at desktop width and at 400px (phone)
 *   - the document HTTP status
 *
 * No dependency: Node 18+ ships a global `WebSocket`, which is all CDP needs.
 *
 * Usage:  node scripts/verify/browser-pass/shots.mjs [outDir]
 *         (default outDir: .browser-pass/, which is gitignored)
 * Env:    AASS_API, AASS_WEB, AASS_PASSWORD, AASS_CDP_PORT, AASS_BROWSER
 *
 * TWO THINGS THIS HARNESS GOT WRONG FIRST, and must not regress:
 *
 *  1. Horizontal overflow is measured by ACTUALLY SCROLLING and reading
 *     `window.scrollX` back — never by `documentElement.scrollWidth -
 *     clientWidth`. A wide <table> inside `TableWrap` (overflow-x-auto) is a
 *     descendant scroll container: scrollWidth reports its content width, so the
 *     naive metric invented 703px of phantom overflow on a page whose
 *     `body.scrollWidth` is exactly the viewport and which does not scroll at all.
 *  2. A 200 is not a render. Every route here returned HTTP 200 while 15 of 16
 *     were dead behind an uncaught TypeError, so `docStatus` is recorded for
 *     information and never treated as evidence the page works.
 *
 * Before running: the web server must have been (re)started AFTER the last
 * `apps/web` build. A `next start` left running across a rebuild serves a chunk
 * set that does not match its manifest and kills every route — see
 * docs/agents/SESSION-STATE.md.
 */

import { spawn } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Chrome will not reliably accept a relative --user-data-dir; make it absolute.
const OUT = resolve(process.argv[2] ?? '.browser-pass');

const API = process.env.AASS_API ?? 'http://localhost:4000/v1';
const WEB = process.env.AASS_WEB ?? 'http://localhost:3000';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
const PORT = Number(process.env.AASS_CDP_PORT ?? 9222);

// AASS_BROWSER overrides discovery, for a Chrome/Edge installed elsewhere.
const BROWSERS = [
  process.env.AASS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- api helpers

async function login(email) {
  const r = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`login ${email} -> ${r.status}`);
  return r.json();
}

async function api(path, token, tenantId) {
  const r = await fetch(`${API}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
    },
  });
  return { status: r.status, body: r.ok ? await r.json().catch(() => null) : null };
}

/** The API is inconsistent about envelopes: some routes return a bare array,
 *  others wrap it ({tasks:[...]}, {elections:[...]}). Accept either. */
function pickList(body) {
  if (Array.isArray(body)) return body;
  if (body && typeof body === 'object') {
    for (const v of Object.values(body)) if (Array.isArray(v)) return v;
  }
  return [];
}

// ------------------------------------------------------------------ cdp glue

class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', () => rej(new Error('ws error')), { once: true });
    });
    this.ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id != null && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(new Error(`${m.error.message} (${m.error.code})`)) : res(m.result);
        return;
      }
      if (m.method) {
        const key = `${m.sessionId ?? ''}:${m.method}`;
        for (const h of this.handlers.get(key) ?? []) h(m.params);
      }
    });
    return this;
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => {
        if (this.pending.delete(id)) rej(new Error(`timeout: ${method}`));
      }, 30000);
    });
  }

  on(sessionId, method, fn) {
    const key = `${sessionId ?? ''}:${method}`;
    if (!this.handlers.has(key)) this.handlers.set(key, []);
    this.handlers.get(key).push(fn);
  }
}

// ---------------------------------------------------------------------- main

async function main() {
  await mkdir(OUT, { recursive: true });

  // 1. sessions ------------------------------------------------------------
  const roles = {};
  for (const [name, email] of [
    ['admin', 'campusadmin@aass.local'],
    ['superadmin', 'superadmin@aass.local'],
    ['registrar', 'registrar@aass.local'],
    ['principal', 'principal@aass.local'],
    ['dean', 'dean@aass.local'],
    ['faculty', 'faculty@aass.local'],
    ['student', 'juan@aass.local'],
    ['parent', 'parent@aass.local'],
    ['accounting', 'accounting@aass.local'],
    ['ffc', 'ffc@aass.local'],
    ['hr', 'hr@aass.local'],
  ]) {
    const r = await login(email);
    roles[name] = { token: r.accessToken, tenant: r.user.campusId ?? 'hr-main', user: r.user };
    console.log(`login ok: ${name} (${r.user.role})`);
  }

  // 2. resolve a few real ids so detail pages are exercised, not just indexes
  const ids = {};
  {
    const a = roles.admin;
    const list = pickList((await api('/elections/admin', a.token, a.tenant)).body);
    // prefer something LIVE/OPEN so the page has content, not an empty shell
    const pick =
      list.find((e) => e.status === 'OPEN') ??
      list.find((e) => e.status === 'PUBLISHED') ??
      list[0];
    ids.election = pick?.id ?? null;
    console.log(
      `elections visible to admin: ${list.length} [${list.map((e) => e.status).join(',')}] picking ${pick?.status} ${ids.election}`,
    );
  }
  {
    const r = roles.registrar;
    const list = pickList((await api('/enrollment/students', r.token, r.tenant)).body);
    const pick = list.find((student) => student.firstName === 'Maria' && student.lastName === 'Santos') ?? list[0];
    ids.studentProfile = pick?.id ?? null;
    console.log(`student directory visible to registrar: ${list.length} — picking ${pick?.id ?? 'none'}`);
    if (!ids.studentProfile) console.log('  !! no student resolved — the 360 profile browser routes will be SKIPPED');
  }
  {
    const f = roles.faculty;
    const list = pickList((await api('/tasks', f.token, f.tenant)).body);
    // Prefer a live PUBLISHED task with a board. NOTE: this comment used to claim
    // "verification residue is ARCHIVED" — it is not. Against a database the tasks
    // matrix has already run on, 4 residue tasks are PUBLISHED and therefore
    // parent-visible (measured 2026-10-13: 8 PUBLISHED, of which 4 are titled
    // "Verification …"). Reseed before demoing; see docs/agents/SESSION-STATE.md.
    const pick =
      list.find((t) => t.status === 'PUBLISHED' && t.kind === 'ASSIGNMENT') ??
      list.find((t) => t.status === 'PUBLISHED') ??
      list[0];
    ids.task = pick?.id ?? null;
    console.log(
      `tasks visible to faculty: ${list.length} [${list.map((t) => t.status).join(',')}] picking ${pick?.status} ${pick?.kind} ${ids.task}`,
    );
  }
  {
    const s = roles.student;
    const list = pickList((await api('/student/tasks', s.token, s.tenant)).body);
    const pick = list.find((t) => t.status === 'PUBLISHED') ?? list[0];
    if (!pick?.id || typeof pick.title !== 'string') {
      throw new Error('the seeded student has no visible task to use for the task-detail browser route');
    }
    ids.studentTask = pick.id;
    ids.studentTaskTitle = pick.title;
    console.log(`tasks visible to student: ${list.length} — picking ${pick.title} ${ids.studentTask}`);
  }
  {
    const s = roles.student;
    const list = pickList((await api('/elections/mine', s.token, s.tenant)).body);
    const pick = list.find((e) => e.status === 'OPEN') ?? list[0];
    ids.myElection = pick?.id ?? ids.election;
    console.log(`elections visible to student: ${list.length} [${list.map((e) => e.status).join(',')}]`);
  }
  {
    // A parent sees only their own children, so the id has to come from their
    // own /portal/children — the admin-visible student list is not the same set.
    const p = roles.parent;
    const list = pickList((await api('/portal/children', p.token, p.tenant)).body);
    let best = null;
    for (const child of list) {
      const id = child.id ?? child.studentId;
      if (!id) continue;
      const n = pickList((await api(`/tasks/learner/${id}`, p.token, p.tenant)).body).length;
      if (!best || n > best.n) best = { id, n };
    }
    ids.child = best?.id ?? null;
    console.log(
      `children visible to parent: ${list.length} — picking ${ids.child} with ${best?.n ?? 0} task(s)`,
    );
    if (!ids.child) console.log('  !! no child resolved — the parent route will be SKIPPED');
  }

  // 3. route plan ----------------------------------------------------------
  const plan = [
    {
      role: 'superadmin',
      path: '/admin',
      label: 'superadmin-module-directory',
      expect: /All platform modules[\s\S]*Election management[\s\S]*Voting portal/,
    },
    {
      role: 'superadmin',
      path: '/registrar',
      label: 'superadmin-registrar-portal',
      expect: /Registrar/,
    },
    {
      role: 'superadmin',
      path: '/faculty',
      label: 'superadmin-faculty-oversight',
      expect: /Academic oversight/,
    },
    {
      role: 'superadmin',
      path: '/finance',
      label: 'superadmin-finance-portal',
      expect: /Overview/,
    },
    {
      role: 'superadmin',
      path: '/admin/network',
      label: 'superadmin-network-control',
      expect: /Network Overview/,
    },
    {
      role: 'superadmin',
      path: '/admin/elections',
      label: 'superadmin-election-management',
      expect: /Elections/,
    },
    {
      role: 'superadmin',
      path: '/vote',
      label: 'superadmin-voting-portal',
      expect: /Elections/,
    },
    { role: 'admin', path: '/admin/elections', label: 'admin-elections' },
    ids.election && { role: 'admin', path: `/admin/elections/${ids.election}`, label: 'admin-election-detail' },
    { role: 'admin', path: '/admin/attendance', label: 'admin-attendance' },
    { role: 'admin', path: '/faith', label: 'campus-admin-faith-portal', expect: /Faith Formation/ },
    { role: 'ffc', path: '/faith', label: 'ffc-faith-overview', expect: /Faith Formation/ },
    { role: 'ffc', path: '/faith/service', label: 'ffc-service-workspace' },
    { role: 'hr', path: '/admin/network', label: 'hr-network-control', expect: /Network Overview/ },
    { role: 'accounting', path: '/finance', label: 'accounting-finance-portal', expect: /Overview/ },
    { role: 'registrar', path: '/registrar', label: 'registrar-dashboard', expect: /Registrar/ },
    { role: 'admin', path: '/registrar', label: 'campus-admin-registrar-dashboard', expect: /Registrar/ },
    { role: 'admin', path: '/registrar/academic', label: 'campus-admin-academic-setup', expect: /Academic setup/ },
    { role: 'admin', path: '/registrar/admissions', label: 'campus-admin-admissions', expect: /Admissions[\s\S]*Rotate/ },
    { role: 'admin', path: '/registrar/enrollment', label: 'campus-admin-enrollment' },
    { role: 'admin', path: '/registrar/approvals', label: 'campus-admin-grade-approvals', expect: /Grade Approvals/ },
    { role: 'registrar', path: '/registrar/announcements', label: 'registrar-announcements-publish', expect: /Announcements[\s\S]*Compose/ },
    { role: 'admin', path: '/registrar/announcements', label: 'campus-admin-announcements-publish', expect: /Announcements[\s\S]*Compose/ },
    { role: 'principal', path: '/registrar/announcements', label: 'principal-announcements-read-only', expect: /Your role can read announcements/ },
    { role: 'dean', path: '/registrar/announcements', label: 'dean-announcements-read-only', expect: /Your role can read announcements/ },
    { role: 'admin', path: '/registrar/reports', label: 'campus-admin-registrar-reports' },
    { role: 'admin', path: '/registrar/students', label: 'campus-admin-student-records' },
    { role: 'principal', path: '/registrar/students', label: 'principal-student-directory-read-only', expect: /Read-only directory: learner summaries are visible here/ },
    { role: 'dean', path: '/registrar/students', label: 'dean-student-directory-read-only', expect: /Read-only directory: learner summaries are visible here/ },
    ids.studentProfile && { role: 'registrar', path: `/registrar/students/${ids.studentProfile}`, label: 'registrar-private-student-360', expect: /Balance/ },
    ids.studentProfile && { role: 'admin', path: `/registrar/students/${ids.studentProfile}`, label: 'campus-admin-private-student-360', expect: /Balance/ },
    ids.studentProfile && { role: 'principal', path: `/registrar/students/${ids.studentProfile}`, label: 'principal-private-student-360-denied', expectPath: '/registrar' },
    ids.studentProfile && { role: 'dean', path: `/registrar/students/${ids.studentProfile}`, label: 'dean-private-student-360-denied', expectPath: '/registrar' },
    {
      role: 'principal',
      path: '/registrar/academic',
      label: 'principal-academic-read',
      expect: /Read-only view: school years, sections, subjects, and teaching loads are visible/,
    },
    {
      role: 'principal',
      path: '/registrar/admissions',
      label: 'principal-admissions-summary-only',
      expect: /Academic leadership can review application summaries here/,
      expectNot: /Rotate/,
    },
    {
      role: 'principal',
      path: '/registrar/enrollment',
      label: 'principal-enrollment-read-only',
      expect: /Read-only view: you can review the class roster and enrollment status/,
    },
    { role: 'principal', path: '/registrar/approvals', label: 'principal-grade-approvals', expect: /Grade Approvals/ },
    { role: 'dean', path: '/registrar/reports', label: 'dean-registrar-reports' },
    {
      role: 'dean',
      path: '/registrar/admissions',
      label: 'dean-admissions-summary-only',
      expect: /Academic leadership can review application summaries here/,
      expectNot: /Rotate/,
    },
    {
      role: 'dean',
      path: '/registrar/enrollment',
      label: 'dean-enrollment-read-only',
      expect: /Read-only view: you can review the class roster and enrollment status/,
    },
    { role: 'dean', path: '/registrar/approvals', label: 'dean-grade-approvals', expect: /Grade Approvals/ },
    // /notifications is a shared page, but each role must get its own
    // portal shell and own-user inbox context.
    { role: 'admin', path: '/notifications', label: 'admin-notifications' },
    { role: 'faculty', path: '/notifications', label: 'faculty-notifications' },
    { role: 'student', path: '/notifications', label: 'student-notifications' },
    { role: 'parent', path: '/notifications', label: 'parent-notifications' },
    { role: 'faculty', path: '/faculty/tasks', label: 'faculty-tasks' },
    ids.task && { role: 'faculty', path: `/faculty/tasks/${ids.task}`, label: 'faculty-task-board' },
    ids.task && { role: 'faculty', path: `/faculty/tasks/${ids.task}/grading`, label: 'faculty-task-grading' },
    ids.task && { role: 'faculty', path: `/faculty/tasks/${ids.task}/questions`, label: 'faculty-task-questions' },
    { role: 'faculty', path: '/faculty/attendance', label: 'faculty-attendance' },
    { role: 'faculty', path: '/scan', label: 'scan-kiosk' },
    { role: 'student', path: '/student/tasks', label: 'student-tasks' },
    ids.studentTask && { role: 'student', path: '/student/tasks/' + ids.studentTask, label: 'student-task-detail', expect: new RegExp(String(ids.studentTaskTitle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) },
    { role: 'student', path: '/vote', label: 'vote-list' },
    ids.myElection && { role: 'student', path: `/vote/${ids.myElection}`, label: 'vote-election-page' },
    ids.myElection && { role: 'student', path: `/vote/${ids.myElection}/ballot`, label: 'vote-ballot' },
    ids.myElection && { role: 'student', path: `/vote/${ids.myElection}/results`, label: 'vote-results' },
    ids.child && {
      role: 'parent',
      path: `/parent/children/${ids.child}`,
      label: 'parent-child-detail',
      // What this route was owed for is specifically the Tasks panel, so assert
      // that it rendered — not merely that the page failed to crash. The string
      // must be unique to ChildTasks.tsx: the panel's own title is NOT, because
      // student/Tasks.tsx uses the same words as its loading fallback.
      expect: /Set by your child's teachers/,
    },
    { role: 'student', path: '/account', label: 'account' },
  ].filter(Boolean);

  // 4. browser -------------------------------------------------------------
  const exe = BROWSERS.find((p) => existsSync(p));
  if (!exe) throw new Error('no chrome/edge found');
  console.log(`browser: ${exe}`);

  const profile = join(OUT, '_profile');
  const browserLog = createWriteStream(join(OUT, 'browser.log'));
  const proc = spawn(
    exe,
    [
      '--headless=new',
      // GitHub-hosted Linux runners may restrict user namespaces/shared memory.
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-extensions',
      '--hide-scrollbars',
      '--window-size=1440,1024',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: false },
  );
  proc.on('error', (e) => console.error('browser spawn error:', e.message));
  proc.stdout.pipe(browserLog);
  proc.stderr.pipe(browserLog);

  let version = null;
  for (let i = 0; i < 160; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) {
        version = await r.json();
        break;
      }
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  if (!version) throw new Error('browser never opened the debug port (see browser.log)');
  console.log(`headless up: ${version.Browser}`);

  const cdp = await new CDP(version.webSocketDebuggerUrl).connect();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);

  let log = { errors: [], exceptions: [], failedImages: 0, docStatus: null };
  cdp.on(sessionId, 'Runtime.exceptionThrown', (p) => {
    log.exceptions.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'unknown');
  });
  cdp.on(sessionId, 'Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      log.errors.push(p.args.map((a) => a.description ?? a.value ?? a.type).join(' '));
    }
  });
  cdp.on(sessionId, 'Log.entryAdded', (p) => {
    if (p.entry.level === 'error') log.errors.push(`${p.entry.source}: ${p.entry.text}`);
  });
  cdp.on(sessionId, 'Network.responseReceived', (p) => {
    if (p.type === 'Document') log.docStatus = p.response.status;
  });

  const evaluate = async (expression) => {
    const r = await cdp.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };

  const nav = async (url) => {
    log = { errors: [], exceptions: [], failedImages: 0, docStatus: null };
    await cdp.send('Page.navigate', { url }, sessionId);
    for (let i = 0; i < 100; i++) {
      if (await evaluate('document.readyState === "complete"')) break;
      await sleep(100);
    }
    await sleep(2200); // let client fetches, polling and images settle
  };

  /**
   * Real horizontal page overflow, measured by actually trying to scroll.
   *
   * `document.documentElement.scrollWidth - clientWidth` is NOT this number: a
   * wide <table> inside a `TableWrap` (overflow-x-auto) is a *descendant scroll
   * container*, and scrollWidth reports its content width even though the page
   * itself is exactly viewport-wide. That produced three bogus 109-703px
   * "failures". Scrolling and reading the offset back is the only honest test.
   */
  const hOverflow = () =>
    evaluate(`(() => {
      const y = window.scrollY;
      window.scrollTo(9999, y);
      const v = window.scrollX;
      window.scrollTo(0, y);
      return v;
    })()`);

  const probe = async () => {
    const bodyText = await evaluate('document.body ? document.body.innerText : ""');
    const imgs = await evaluate(`(() => {
      const all = [...document.images];
      return { total: all.length, broken: all.filter(i => i.complete && i.naturalWidth === 0).length };
    })()`);
    const desktopOverflow = await hOverflow();
    const docScrollWidth = await evaluate('document.documentElement.scrollWidth');
    const title = await evaluate('document.title');
    const errored =
      /Application error|Unhandled Runtime Error|This page could not be found|Internal Server Error/i.test(
        bodyText,
      );
    return {
      title,
      chars: bodyText.length,
      overflowPx: desktopOverflow,
      docScrollWidth,
      images: imgs,
      brokenImages: imgs.broken,
      errorBoundary: errored,
      head: bodyText.slice(0, 220).replace(/\s+/g, ' ').trim(),
    };
  };

  const shoot = async (file) => {
    const { cssContentSize } = await cdp.send('Page.getLayoutMetrics', {}, sessionId);
    const height = Math.min(Math.ceil(cssContentSize.height), 6000);
    const r = await cdp.send(
      'Page.captureScreenshot',
      {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.ceil(cssContentSize.width), height, scale: 1 },
      },
      sessionId,
    );
    await writeFile(join(OUT, file), Buffer.from(r.data, 'base64'));
    return height;
  };

  const results = [];

  // Establish the origin once; each route below can set this origin's role token
  // and navigate straight to its target instead of reloading the home page.
  await nav(`${WEB}/`);

  for (const [index, step] of plan.entries()) {
    const { token, tenant } = roles[step.role];
    console.log(`[${index + 1}/${plan.length}] ${step.role} ${step.path} — starting`);
    await evaluate(
      `localStorage.setItem('aass.token', ${JSON.stringify(token)});
       localStorage.setItem('aass.tenant', ${JSON.stringify(tenant)});
       localStorage.setItem('aass.campus', ${JSON.stringify(tenant)});`,
    );

    await nav(`${WEB}${step.path}`);
    const info = await probe();
    // A route may declare the one thing it exists to prove; a page can render
    // cleanly and still be missing the panel under test.
    if (step.expect || step.expectNot) {
      const text = await evaluate('document.body ? document.body.innerText : ""');
      if (step.expect && !step.expect.test(text)) info.missing = step.expect.source;
      if (step.expectNot && step.expectNot.test(text)) info.unexpected = step.expectNot.source;
    }
    if (step.expectPath) {
      const actualPath = await evaluate('window.location.pathname');
      if (actualPath !== step.expectPath) info.unexpectedPath = actualPath;
    }
    const h = await shoot(`${step.label}.png`);

    // phone-width overflow check, same page, no reload
    //
    // `mobile: false` is load-bearing, and the obvious `mobile: true` is a trap.
    // Under mobile emulation Chrome widens the LAYOUT viewport to fit the content:
    // measured 2026-10-14 on /admin/users at a requested width of 400, it reports
    // window.innerWidth = 646 — the content width — so the overflow has already
    // been absorbed and `scrollX` can never move. The check then returns "clean"
    // for every page, including ones that genuinely overflow. Verified across
    // mobile:true with deviceScaleFactor 1 and 2 and with explicit screenWidth:
    // all of them report innerWidth 646 and no scroll. Do not "restore" this.
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 400, height: 900, deviceScaleFactor: 2, mobile: false },
      sessionId,
    );
    await sleep(700);
    const phoneOverflow = await hOverflow();
    const phoneOverflowElements = phoneOverflow > 0
      ? await evaluate(`(() => {
          const de = document.documentElement;
          const offenders = [];
          for (const el of document.querySelectorAll('body *')) {
            const style = getComputedStyle(el);
            if (style.position === 'fixed') continue;
            let clipped = false;
            for (let p = el.parentElement; p && p !== de; p = p.parentElement) {
              const overflow = getComputedStyle(p).overflowX;
              if (overflow !== 'visible' && overflow !== 'clip') { clipped = true; break; }
            }
            if (clipped) continue;
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && r.right > de.clientWidth + 2) {
              offenders.push({
                tag: el.tagName,
                className: typeof el.className === 'string' ? el.className.slice(0, 100) : '',
                right: Math.round(r.right),
                width: Math.round(r.width),
                text: (el.innerText || '').trim().slice(0, 90),
              });
              if (offenders.length >= 8) break;
            }
          }
          return offenders;
        })()`)
      : [];
    if (phoneOverflow > 0) {
      console.log(`  phone overflow elements: ${JSON.stringify(phoneOverflowElements)}`);
      await shoot(`${step.label}-phone.png`);
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
    await sleep(200);

    const row = {
      label: step.label,
      role: step.role,
      path: step.path,
      status: log.docStatus,
      ...info,
      phoneOverflowPx: phoneOverflow,
      phoneOverflowElements,
      heightPx: h,
      exceptions: log.exceptions.slice(0, 4),
      consoleErrors: log.errors.slice(0, 4),
    };
    results.push(row);

    const flags = [];
    if (row.errorBoundary) flags.push('ERROR-BOUNDARY');
    if (row.exceptions.length) flags.push('EXCEPTION');
    if (row.missing) flags.push(`MISSING /${row.missing}/`);
    if (row.unexpected) flags.push(`UNEXPECTED /${row.unexpected}/`);
    if (row.unexpectedPath) flags.push(`WRONG-PATH ${row.unexpectedPath}`);
    if (row.brokenImages) flags.push('BROKEN-IMG');
    if (row.phoneOverflowPx > 0) flags.push(`PHONE-OVERFLOW ${row.phoneOverflowPx}px`);
    if (row.overflowPx > 0) flags.push(`DESKTOP-OVERFLOW ${row.overflowPx}px`);
    if (row.status && row.status >= 400) flags.push(`HTTP ${row.status}`);
    console.log(
      `${flags.length ? 'FAIL' : ' ok '}  ${step.label.padEnd(26)} ${step.path.padEnd(42)} ` +
        `chars=${row.chars} docScrollW=${row.docScrollWidth} imgs=${row.images.total} ${flags.join(' ')}`,
    );
  }

  await writeFile(join(OUT, 'results.json'), JSON.stringify({ version: version.Browser, ids, results }, null, 2));

  const bad = results.filter(
    (r) =>
      r.errorBoundary ||
      r.exceptions.length ||
      r.missing ||
      r.unexpected ||
      r.unexpectedPath ||
      r.brokenImages ||
      r.consoleErrors.length ||
      r.phoneOverflowPx > 0 ||
      r.overflowPx > 0 ||
      r.status >= 400,
  );
  console.log(`\n${results.length - bad.length}/${results.length} routes clean`);
  if (bad.length) {
    console.log('\nfailing routes:');
    for (const r of bad) {
      console.log(`\n--- ${r.label} (${r.path}) ---`);
      if (r.status >= 400) console.log(`  http ${r.status}`);
      if (r.exceptions.length) console.log(`  exceptions: ${r.exceptions.join(' | ')}`);
      if (r.missing) console.log(`  missing text: ${r.missing}`);
      if (r.unexpected) console.log(`  forbidden text present: ${r.unexpected}`);
      if (r.unexpectedPath) console.log(`  expected route redirect, landed on: ${r.unexpectedPath}`);
      if (r.brokenImages) console.log(`  broken images: ${r.brokenImages}`);
      if (r.consoleErrors.length) console.log(`  console errors: ${r.consoleErrors.join(' | ')}`);
      if (r.phoneOverflowPx > 0) console.log(`  phone overflow: ${r.phoneOverflowPx}px`);
      if (r.errorBoundary) console.log(`  error boundary text: ${r.head}`);
    }
  }

  cdp.ws.close();
  proc.kill();
  browserLog.end();
  await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  if (bad.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
