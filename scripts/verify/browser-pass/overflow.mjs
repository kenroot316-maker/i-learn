/**
 * "What is 703px wide?" — find the elements that overflow a phone-width viewport.
 *
 * Usage: MSYS_NO_PATHCONV=1 node scripts/verify/browser-pass/overflow.mjs <route> [email] [width]
 *
 * Loads the route at the given viewport width and lists every element whose right
 * edge exceeds the viewport, widest first, so the culprit is named rather than
 * guessed from a screenshot. Elements already inside a scroll container
 * (overflow-x auto/scroll/hidden) are skipped — they are clipped by design and
 * cannot widen the page.
 *
 * It also reports whether the page ACTUALLY scrolls sideways, which is the only
 * honest overflow signal; `documentElement.scrollWidth` alone is not.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// `--break` is stripped before positional parsing so it can go anywhere on the line.
const BREAK = process.argv.includes('--break');
const argv = process.argv.slice(2).filter((a) => a !== '--break');
const ROUTE = argv[0] ?? '/admin/elections';
const EMAIL = argv[1] ?? 'campusadmin@aass.local';
const WIDTH = Number(argv[2] ?? 400);
const PORT = Number(process.env.AASS_CDP_PORT ?? 9333);
const API = process.env.AASS_API ?? 'http://localhost:4000/v1';
const WEB = process.env.AASS_WEB ?? 'http://localhost:3000';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
const OUT = resolve('.browser-pass', 'overflow');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const exe = [
  process.env.AASS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find(existsSync);

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
}).then((r) => r.json());

const proc = spawn(
  exe,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${join(OUT, '_p')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--window-size=1440,1024',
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

await send('Page.navigate', { url: `${WEB}/` }, sessionId);
await sleep(2500);
await ev(`localStorage.setItem('aass.token', ${JSON.stringify(login.accessToken)});
          localStorage.setItem('aass.tenant', ${JSON.stringify(login.user.campusId)});
          localStorage.setItem('aass.campus', ${JSON.stringify(login.user.campusId)});`);

// `mobile: false` — see the note in shots.mjs. Under mobile emulation Chrome
// widens the layout viewport to the content width (innerWidth 646 for a requested
// 400), which absorbs the overflow and makes scrollLeft unable to move, so this
// tool would answer "no overflow" for every page it was ever pointed at.
await send(
  'Emulation.setDeviceMetricsOverride',
  { width: WIDTH, height: 900, deviceScaleFactor: 2, mobile: false },
  sessionId,
);
await send('Page.navigate', { url: `${WEB}${ROUTE}` }, sessionId);
await sleep(5000);

// `--break` proves the tool still has teeth: inject a deliberately unclipped 900px box
// and require the check below to report real overflow. A probe that can only ever say
// "clean" is not evidence — this project has already shipped one of those (the
// `mobile: true` bug) and the whole point of this file is to not repeat it.
if (BREAK) {
  await ev(`(() => {
    const d = document.createElement('div');
    d.setAttribute('data-break-probe', '1');
    d.style.cssText = 'width:900px;height:8px;background:rebeccapurple';
    document.body.appendChild(d);
    return 'injected';
  })()`);
  await sleep(200);
}

const report = await ev(`(() => {
  const vw = document.documentElement.clientWidth;
  // An element inside a scroll container (overflow-x auto/scroll/hidden) cannot
  // widen the page — it is clipped there. Only elements with no such ancestor
  // can actually make the document scroll sideways.
  const clipped = (el) => {
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') return true;
    }
    return false;
  };
  const out = [];
  for (const el of document.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (clipped(el)) continue;
    const right = r.right + window.scrollX;
    // The scrollWidth term is only evidence for an element that CANNOT scroll its
    // own content — i.e. one that overflows its parent. For an element that is itself
    // a scroll container (overflow-x auto/scroll/hidden), scrollWidth > clientWidth is
    // the whole point of it, and counting it names the TableWrap as the culprit on a
    // page that does not overflow at all. Measured 2026-10-14.
    const own = getComputedStyle(el).overflowX;
    const isScroller = own === 'auto' || own === 'scroll' || own === 'hidden';
    const over = isScroller ? right - vw : Math.max(right - vw, el.scrollWidth - vw);
    if (over > 2) {
      const cls = (el.className && typeof el.className === 'string' ? el.className : '').slice(0, 90);
      out.push({
        tag: el.tagName.toLowerCase(),
        cls,
        w: Math.round(r.width),
        right: Math.round(right),
        scrollW: el.scrollWidth,
        over: Math.round(over),
        text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 45),
      });
    }
  }
  out.sort((a, b) => b.over - a.over);
  // Does the page ACTUALLY scroll sideways, or is scrollWidth just reporting a
  // clipped descendant? scrollWidth alone is not proof; a real scroll moves.
  const de = document.documentElement;
  de.scrollLeft = 500;
  const htmlMoved = de.scrollLeft;
  de.scrollLeft = 0;
  document.body.scrollLeft = 500;
  const bodyMoved = document.body.scrollLeft;
  document.body.scrollLeft = 0;
  window.scrollTo(500, 0);
  const winMoved = window.scrollX;
  window.scrollTo(0, 0);
  // keep only the outermost offenders: drop a node whose parent is already listed at similar width
  const seen = [];
  const kept = [];
  for (const o of out) {
    if (seen.some((s) => Math.abs(s.w - o.w) < 4 && s.over >= o.over - 4)) continue;
    seen.push(o);
    kept.push(o);
  }
  return {
    vw,
    docW: document.documentElement.scrollWidth,
    bodyW: document.body.scrollWidth,
    htmlMoved,
    bodyMoved,
    winMoved,
    count: out.length,
    top: kept.slice(0, 14),
  };
})()`);

console.log(
  `route ${ROUTE}  viewport=${WIDTH} clientWidth=${report.vw} ` +
    `documentElement.scrollWidth=${report.docW} body.scrollWidth=${report.bodyW}`,
);
const moved = report.htmlMoved || report.bodyMoved || report.winMoved;
const verdict = moved
  ? 'YES — real overflow'
  : report.count === 0
    ? 'NO — the page does not scroll and nothing overflows it'
    : `NO — the page does not scroll; the ${report.count} listed element(s) are clipped by an ancestor`;
console.log(
  `ACTUALLY SCROLLS? html.scrollLeft->${report.htmlMoved}  body.scrollLeft->${report.bodyMoved}  window.scrollX->${report.winMoved}   ${verdict}`,
);
if (BREAK) {
  console.log(
    moved && report.count > 0
      ? '--break OK: the injected 900px box was detected as real overflow'
      : '--break FAILED: a deliberate 900px overflow was NOT detected — this probe has no teeth',
  );
}
console.log(`overflowing UNCLIPPED elements: ${report.count}\n`);
for (const o of report.top) {
  console.log(
    `over=${String(o.over).padStart(4)}  w=${String(o.w).padStart(4)}  scrollW=${String(o.scrollW).padStart(4)}  <${o.tag}> "${o.text}"\n        class="${o.cls}"`,
  );
}

ws.close();
proc.kill();
process.exit(0);
