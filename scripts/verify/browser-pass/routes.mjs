/**
 * "Does any route overflow a phone?" — sweep every static route at once.
 *
 * Usage: node scripts/verify/browser-pass/routes.mjs [width]
 *
 * `shots.mjs` checks horizontal overflow on the 17 Phase 2 routes it drives through a
 * flow. That is the set it can reach, not the set that exists — so the claim "no
 * horizontal scroll at 400px" was only ever true of those 17. This tool covers the
 * rest: every static route in `apps/web/src/app`, each loaded under a role that can
 * actually see it.
 *
 * It exists in the repo rather than in `%TEMP%` for the same reason `shots.mjs` does:
 * a check you cannot re-run is not evidence. It found its first two real bugs the day
 * the `mobile: false` correction landed (`/faculty/tasks/[id]` at 109px and
 * `/faculty/attendance` at 10–20px, both non-wrapping toolbars), which is the argument
 * for keeping it.
 *
 * Two honest limits, stated rather than implied:
 *   - **Static routes only.** A dynamic segment (`/faculty/tasks/[id]`) has no fixed
 *     URL to sweep; those are covered by `shots.mjs`, which resolves a real id first.
 *   - **One width, one role per route.** This is a wide net, not a proof about every
 *     page state. An open tab or a modal can lay out differently.
 *
 * The route list is the whole static set, the two signed-out pages (`/` and `/sign-in`)
 * included — they are public, user-facing, and a phone cannot skip them to reach the
 * app, so exempting them would leave the two pages every phone hits first as the only
 * unmeasured ones. They carry the `public` pseudo-role, which clears storage instead of
 * seeding a token.
 *
 * Exit code is 1 if any route overflows, so this can gate a build.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const WIDTH = Number(process.argv[2] ?? process.env.AASS_WIDTH ?? 400);
const PORT = Number(process.env.AASS_CDP_PORT ?? 9448);
const API = process.env.AASS_API ?? 'http://localhost:4000/v1';
const WEB = process.env.AASS_WEB ?? 'http://localhost:3000';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
const OUT = resolve('.browser-pass', 'routes');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const exe = [
  process.env.AASS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find(existsSync);

// The route list and account table live in `route-list.mjs` so that `coverage.mjs`
// can import them without importing this file, which spawns Chrome. `coverage.mjs`
// is the enforcement behind the rule this list used to state but not hold: a route
// missing from it was a route this tool silently did not cover.
import { EXPECTED_ROLES, ROLES, ROUTES } from './route-list.mjs';

const tokens = {};
const loginFailures = [];
for (const [role, email] of Object.entries(ROLES)) {
  try {
    const response = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    const r = await response.json().catch(() => null);
    if (!response.ok || !r?.accessToken || !r?.user) {
      const failure = `${role} (${email}) login returned HTTP ${response.status}: ${JSON.stringify(r).slice(0, 160)}`;
      loginFailures.push(failure);
      console.error('LOGIN FAIL', failure);
      continue;
    }
    const expectedRole = EXPECTED_ROLES[role];
    if (!expectedRole || r.user.role !== expectedRole) {
      const failure = `${role} (${email}) expected role ${expectedRole ?? 'to be declared'}, received ${r.user.role}`;
      loginFailures.push(failure);
      console.error('ROLE MISMATCH', failure);
      continue;
    }
    tokens[role] = r;
    console.log(`login ok: ${role} (${r.user.role})`);
  } catch (e) {
    const failure = `${role} (${email}) login error: ${e.message}`;
    loginFailures.push(failure);
    console.error('LOGIN ERROR', failure);
  }
}
if (loginFailures.length) {
  console.error(`\n${loginFailures.length}/${Object.keys(ROLES).length} role logins failed. Refusing to mark routes clean with missing role sessions.`);
  process.exit(1);
}

const proc = spawn(
  exe,
  [
    '--headless=new',
    // GitHub-hosted Linux runners may restrict user namespaces/shared memory.
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${join(OUT, '_p')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let v = null;
for (let i = 0; i < 120 && !v; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
    if (r.ok) v = await r.json();
  } catch {}
  if (!v) await sleep(250);
}
if (!v) {
  console.log('no debug port');
  process.exit(1);
}

const ws = new WebSocket(v.webSocketDebuggerUrl);
await new Promise((res) => ws.addEventListener('open', res, { once: true }));
let id = 0;
const pend = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) {
    const { res, rej } = pend.get(m.id);
    pend.delete(m.id);
    m.error ? rej(new Error(m.error.message)) : res(m.result);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((res, rej) => {
    const i = ++id;
    pend.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
for (const m of ['Page.enable', 'Runtime.enable']) await send(m, {}, sessionId);
const ev = async (expression) =>
  (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId))
    .result?.value;

// `mobile: false` is load-bearing — see the note in `overflow.mjs` and shots.mjs.
// With `mobile: true` Chrome widens the layout viewport to the content width
// (innerWidth 646 for a requested 400), which absorbs the overflow and makes scrollX
// unable to move, so this sweep would report every route clean.
await send(
  'Emulation.setDeviceMetricsOverride',
  { width: WIDTH, height: 900, deviceScaleFactor: 2, mobile: false },
  sessionId,
);
await send('Page.navigate', { url: `${WEB}/sign-in` }, sessionId);
await sleep(2500);

/**
 * The honest test: scroll and read the offset back. `scrollWidth - clientWidth` is not
 * used for the verdict — a wide table inside `TableWrap` is a descendant scroll
 * container, so that arithmetic invents overflow on a page that is fine.
 */
const MEASURE = `(() => {
  const de = document.documentElement;
  const x0 = window.scrollX;
  window.scrollTo(99999, window.scrollY);
  const maxX = Math.round(window.scrollX);
  window.scrollTo(x0, window.scrollY);
  const culprits = [];
  if (maxX > 0) {
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') continue;
      let clipped = false;
      for (let p = el.parentElement; p && p !== de; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') { clipped = true; break; }
      }
      if (clipped) continue;
      const r = el.getBoundingClientRect();
      if (r.right + window.scrollX > de.clientWidth + 2) {
        culprits.push({
          tag: el.tagName,
          cls: (typeof el.className === 'string' ? el.className : '').slice(0, 70),
          right: Math.round(r.right + window.scrollX),
          w: Math.round(r.width),
        });
        if (culprits.length >= 4) break;
      }
    }
  }
  return JSON.stringify({
    maxX: maxX,
    docW: de.scrollWidth,
    textLen: document.body.innerText.length,
    culprits: culprits,
  });
})()`;

let bad = 0;
for (const [route, role] of ROUTES) {
  if (role === 'public') {
    // No token on purpose: `/` and `/sign-in` are the signed-out pages, and seeding a
    // session would make the app redirect away from the very page under test.
    await ev('localStorage.clear();');
  } else {
    const t = tokens[role];
    if (!t) {
      console.error(`FAIL     ${route.padEnd(30)} no ${role} token after mandatory role login validation`);
      bad++;
      continue;
    }
    await ev(`localStorage.clear();
              localStorage.setItem('aass.token', ${JSON.stringify(t.accessToken)});
              localStorage.setItem('aass.tenant', ${JSON.stringify(t.user.campusId)});
              localStorage.setItem('aass.campus', ${JSON.stringify(t.user.campusId)});`);
  }
  await send('Page.navigate', { url: `${WEB}${route}` }, sessionId);
  await sleep(3200);
  const raw = await ev(MEASURE);
  const m = raw ? JSON.parse(raw) : { maxX: -1, docW: -1, textLen: -1, culprits: [] };
  const flag = m.maxX > 0 ? 'OVERFLOW' : m.maxX < 0 ? 'ERROR' : 'ok';
  if (m.maxX > 0) bad++;
  console.log(
    `${flag.padEnd(9)}${route.padEnd(30)} overflow=${m.maxX}px docW=${m.docW} text=${m.textLen}` +
      (m.culprits?.length
        ? '\n         ' + m.culprits.map((c) => `<${c.tag}> ${c.cls} (right=${c.right}, w=${c.w})`).join('\n         ')
        : ''),
  );
}

console.log(`\n${ROUTES.length - bad}/${ROUTES.length} routes with no phone-width overflow at ${WIDTH}px`);
console.log('(static routes only — dynamic segments are covered by shots.mjs)');

ws.close();
proc.kill();
process.exit(bad ? 1 : 0);
