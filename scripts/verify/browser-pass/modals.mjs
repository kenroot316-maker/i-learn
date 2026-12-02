/**
 * Modal reachability check.
 *
 * The browser pass screenshots 17 routes, but a route renders cleanly whether or
 * not a modal inside it is usable — and a modal that cannot be scrolled is
 * invisible to every check we have. That is the gap this closes.
 *
 * It opens a modal, then asks the only question that matters: can the primary
 * button be brought on screen? It answers by *actually scrolling* and re-reading
 * the button's rect, never by inferring reachability from scrollHeight
 * arithmetic (the `TableWrap` lesson: scrollWidth lies about descendant
 * scrollers; so does scrollHeight).
 *
 * A panel taller than the viewport is not itself a bug — a long form should
 * overflow. The bug is overflow with no way to scroll, which strands the header
 * above the fold and the submit button below it.
 *
 * Usage: MSYS_NO_PATHCONV=1 node scripts/verify/browser-pass/modals.mjs
 *        MSYS_NO_PATHCONV=1 node scripts/verify/browser-pass/modals.mjs --break
 * Env:   AASS_API, AASS_WEB, AASS_PASSWORD, AASS_CDP_PORT, AASS_BROWSER
 *
 * `--break` undoes the fix in the page (uncaps the panel, stops the body
 * scrolling) and expects every check to FAIL. Run it after changing this file:
 * a harness that only ever reports OK is not evidence that the thing works.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PORT = Number(process.env.AASS_CDP_PORT ?? 9446);
const API = process.env.AASS_API ?? 'http://localhost:4000/v1';
const WEB = process.env.AASS_WEB ?? 'http://localhost:3000';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
const OUT = resolve('.browser-pass', 'modals');
const BREAK = process.argv.includes('--break');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Two real forms the user reported, on two different roles, so a fix to the
// shared primitive is shown to cover more than one caller.
const CASES = [
  { label: 'faculty/tasks — New task', role: 'faculty@aass.local', path: '/faculty/tasks', open: 'New task' },
  { label: 'admin/users — New account', role: 'campusadmin@aass.local', path: '/admin/users', open: 'New account' },
  {
    label: 'admin/transfers — New transfer',
    role: 'campusadmin@aass.local',
    path: '/admin/transfers',
    open: 'New transfer',
    waitForFields: true,
    assertLearnerSearch: true,
  },
];

// 900 is a tall window, 720 a browser with devtools open, and 600 what a
// 1366x768 laptop actually gives a page once browser chrome takes its cut —
// which is the size a real teacher meets this at.
const VIEWPORTS = [
  { w: 1440, h: 900 },
  { w: 1440, h: 720 },
  { w: 1440, h: 600 },
  { w: 400, h: 720 },
];

const exe = [
  process.env.AASS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find(existsSync);
if (!exe) { console.log('no browser found'); process.exit(1); }

mkdirSync(join(OUT, '_p'), { recursive: true });

const proc = spawn(exe, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(OUT, '_p')}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
], { stdio: 'ignore' });

let v = null;
for (let i = 0; i < 120 && !v; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) v = await r.json(); } catch {}
  if (!v) await sleep(250);
}
if (!v) { console.log('no debug port'); process.exit(1); }

const ws = new WebSocket(v.webSocketDebuggerUrl);
await new Promise((res) => ws.addEventListener('open', res, { once: true }));
let id = 0;
const pend = new Map();
const events = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); return; }
  if (m.method) events.push(m);
});
const send = (method, params = {}, sessionId) =>
  new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
for (const m of ['Page.enable', 'Runtime.enable', 'Log.enable']) await send(m, {}, sessionId);
events.length = 0;

const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result?.value;
const setViewport = async (w, h) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
};

/**
 * The only honest horizontal-overflow test: scroll, then read the offset back.
 * Comparing scrollWidth to clientWidth reports a descendant scroll container's
 * content (a TableWrap is 700px wide inside a 400px page) and invents failures.
 */
const SIDEWAYS = `(() => {
  const x0 = window.scrollX;
  window.scrollTo(9999, window.scrollY);
  const maxX = window.scrollX;
  window.scrollTo(x0, window.scrollY);
  return { scrolls: maxX > 0, claim: document.documentElement.scrollWidth - document.documentElement.clientWidth };
})()`;

/**
 * Everything measured from inside the page.
 *
 * The scroll container is a DESCENDANT of the dialog (the body region), not an
 * ancestor, so the search must go down as well as up — walking upward alone
 * reports "0 scrollers" for a modal that scrolls perfectly well, and the first
 * version of this file did exactly that.
 *
 * The verdict is functional, not arithmetic: scroll to the top and check the
 * title and first field are on screen; scroll to the bottom and check the last
 * field and the submit button are. That is the whole of "can the user fill this
 * in", and it cannot be satisfied by a scrollHeight that merely looks right.
 */
const PROBE = `(() => {
  const V = window.innerHeight;
  const dialog = document.querySelector('[role="dialog"]');
  if (!dialog) return { error: 'no [role="dialog"] in the DOM' };
  const r = dialog.getBoundingClientRect();

  const cands = [];
  (function walk(el) {
    for (const c of el.children) {
      const cs = getComputedStyle(c);
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && c.scrollHeight > c.clientHeight + 1) cands.push(c);
      walk(c);
    }
  })(dialog);
  for (let el = dialog.parentElement; el; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) cands.push(el);
    if (cs.position === 'fixed') break;   // the overlay — nothing above can help
  }

  const btns = [...dialog.querySelectorAll('button')];
  const primary = btns[btns.length - 1] ?? null;
  const fields = [...dialog.querySelectorAll('input, select, textarea')];
  const first = fields[0] ?? null;
  const last = fields[fields.length - 1] ?? null;
  const h2 = dialog.querySelector('h2');
  const onScreen = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return b.top >= -1 && b.bottom <= V + 1; };

  const atTop = { title: onScreen(h2), firstField: onScreen(first), primary: onScreen(primary) };
  for (const c of cands) c.scrollTop = c.scrollHeight;      // really scroll it
  const scrolledTo = cands.map((c) => Math.round(c.scrollTop));
  const atBottom = { lastField: onScreen(last), primary: onScreen(primary) };
  for (const c of cands) c.scrollTop = 0;

  // Horizontal check by the only honest method: scroll and read the offset back.
  // scrollWidth - clientWidth reports a descendant scroll container's content
  // (a TableWrap is 700px wide inside a 400px page) and invents failures.
  const x0 = window.scrollX;
  window.scrollTo(9999, window.scrollY);
  const maxX = window.scrollX;
  window.scrollTo(x0, window.scrollY);

  return {
    viewportH: V,
    panelTop: Math.round(r.top),
    panelH: Math.round(r.height),
    panelBottom: Math.round(r.bottom),
    panelW: Math.round(r.width),
    overflowAbove: r.top < -1,
    overflowBelow: r.bottom > V + 1,
    scrollContainers: cands.map((c) => ({ box: c.clientHeight, content: c.scrollHeight })),
    scrolledTo,
    primaryText: primary ? primary.textContent.trim() : null,
    atTop, atBottom,
    reachable: !!(atTop.title && atTop.firstField && atBottom.lastField && atBottom.primary),
    pageScrollsSideways: maxX > 0,
    scrollWidthSays: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()`;

const clickByText = (label) => `(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)});
  if (!b) return 'NOT FOUND — buttons: ' + [...document.querySelectorAll('button')].map((x) => x.textContent.trim()).filter(Boolean).join(' | ').slice(0, 500);
  b.click();
  return 'clicked';
})()`;

const rows = [];
let failures = 0;
let missed = 0;

for (const test of CASES) {
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: test.role, password: PASSWORD }),
  }).then((r) => r.json());
  if (!login.accessToken) { console.log(`!! login failed for ${test.role}:`, JSON.stringify(login).slice(0, 200)); failures++; continue; }

  await setViewport(1440, 900);
  await send('Page.navigate', { url: `${WEB}/` }, sessionId);
  await sleep(2000);
  await ev(`localStorage.setItem('aass.token', ${JSON.stringify(login.accessToken)});
            localStorage.setItem('aass.tenant', ${JSON.stringify(login.user.campusId)});`);

  for (const vp of VIEWPORTS) {
    await setViewport(vp.w, vp.h);
    events.length = 0;
    await send('Page.navigate', { url: `${WEB}${test.path}` }, sessionId);
    await sleep(4500);

    // Does the page ALREADY scroll sideways with no modal open? Without this the
    // probe cannot tell a fault it introduced from one it merely opened on top of.
    const beforeModal = await ev(SIDEWAYS);

    const clicked = await ev(clickByText(test.open));
    if (clicked !== 'clicked') {
      rows.push({ ...test, vp, note: `trigger ${clicked}` });
      failures++;
      console.log(`\n${test.label} @ ${vp.w}x${vp.h}\n  !! could not open: ${clicked}`);
      continue;
    }
    if (test.waitForFields) {
      let ready = false;
      for (let attempt = 0; attempt < 24; attempt++) {
        ready = await ev(`!!document.querySelector('[role="dialog"] input, [role="dialog"] select, [role="dialog"] textarea')`);
        if (ready) break;
        await sleep(150);
      }
      if (!ready) {
        rows.push({ ...test, vp, note: 'transfer form fields did not become reachable after modal opened' });
        failures++;
        console.log(`\n${test.label} @ ${vp.w}x${vp.h}\n  !! form fields did not load`);
        continue;
      }
    }
    if (test.assertLearnerSearch) {
      const hasSearch = await ev(`!!document.querySelector('[role="dialog"] input[placeholder="Search learner name or LRN"]')`);
      if (!hasSearch) {
        rows.push({ ...test, vp, note: 'learner name/LRN search input was not rendered' });
        failures++;
        console.log(`\n${test.label} @ ${vp.w}x${vp.h}\n  !! learner search input missing`);
        continue;
      }
    }
    await sleep(700); // let animate-fade-rise settle before measuring

    // Put the pre-fix layout back. Both halves of the fix have to go: removing
    // only the max-height leaves the scroll wrapper doing the work, and the modal
    // stays perfectly usable — worth knowing, but not the bug.
    if (BREAK) {
      await ev(`(() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return 'no dialog';
        const wrap = d.parentElement, outer = wrap.parentElement;
        outer.style.cssText += ';overflow-y:visible;display:flex;align-items:center;justify-content:center;padding:1rem';
        wrap.style.cssText += ';display:contents';
        d.style.cssText += ';max-height:none';
        d.children[1].style.cssText += ';overflow:visible';
        return 'broken';
      })()`);
      await sleep(150);
    }

    const m = await ev(PROBE);
    const row = { ...test, vp, m };
    rows.push(row);

    const exc = events.filter((x) => x.method === 'Runtime.exceptionThrown').length;
    const usable = m.reachable === true && !m.error && exc === 0;
    // Under --break the modal SHOULD be judged unusable — but only where there was
    // something to get wrong. A form that fits the viewport is not evidence either
    // way, so it is not counted.
    const overflows = !m.error && m.panelH > m.viewportH;
    if (BREAK && overflows && usable) missed++;
    const ok = BREAK ? !(overflows && usable) : usable;
    if (!ok) failures++;

    console.log(`\n${test.label} @ ${vp.w}x${vp.h}`);
    if (m.error) { console.log(`  !! ${m.error}`); continue; }
    const sc = m.scrollContainers.length
      ? m.scrollContainers.map((c) => `${c.box}px box / ${c.content}px content`).join(', ')
      : 'none';
    console.log(`  panel      ${m.panelW}x${m.panelH}  top=${m.panelTop} bottom=${m.panelBottom}  (viewport ${m.viewportH})`);
    console.log(`  spills     above=${m.overflowAbove} below=${m.overflowBelow}`);
    console.log(`  sideways   page before=${beforeModal.scrolls}  with the modal open=${m.pageScrollsSideways}   [scrollWidth would claim ${m.scrollWidthSays}px]`);
    console.log(`  scroller   ${sc}`);
    console.log(`  at top     title=${m.atTop.title} firstField=${m.atTop.firstField}`);
    console.log(`  at bottom  lastField=${m.atBottom.lastField} "${m.primaryText}"=${m.atBottom.primary}`);
    console.log(`  ${ok ? 'OK  ' : 'FAIL'}  reachable=${m.reachable}${exc ? `  uncaught exceptions=${exc}` : ''}`);
  }
}

console.log('\n' + '='.repeat(72));
if (BREAK) {
  const real = rows.filter((r) => r.m && !r.m.error && r.m.panelH > r.m.viewportH).length;
  console.log(`${real - missed}/${real} overflowing modals were DETECTED as unusable (expected: all of them)`);
  if (missed) console.log('  !! the probe called a broken modal usable — it has no teeth');
} else {
  console.log(`${rows.length - failures}/${rows.length} modal checks usable`);
}
ws.close(); proc.kill();
process.exit(failures ? 1 : 0);
