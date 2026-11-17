/**
 * Minimal one-route diagnostic: dump the client exception verbatim.
 *
 * When shots.mjs reports a route with an uncaught exception, run this against
 * that route to get the full stack, the console errors, the Log entries and any
 * failed requests — rather than guessing from the one-line summary.
 *
 * Usage: MSYS_NO_PATHCONV=1 node scripts/verify/browser-pass/diag.mjs <route> [email]
 * Env:   AASS_API, AASS_WEB, AASS_PASSWORD, AASS_CDP_PORT, AASS_BROWSER
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROUTE = process.argv[2] ?? '/admin/elections';
const EMAIL = process.argv[3] ?? 'campusadmin@aass.local';
const PORT = Number(process.env.AASS_CDP_PORT ?? 9444);
const API = process.env.AASS_API ?? 'http://localhost:4000/v1';
const WEB = process.env.AASS_WEB ?? 'http://localhost:3000';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
const OUT = resolve('.browser-pass', 'diag');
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

const proc = spawn(exe, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(OUT, '_p')}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,1024', 'about:blank',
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
for (const m of ['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable']) await send(m, {}, sessionId);
events.length = 0;

const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result?.value;

await send('Page.navigate', { url: `${WEB}/` }, sessionId);
await sleep(2500);
await ev(`localStorage.setItem('aass.token', ${JSON.stringify(login.accessToken)});
          localStorage.setItem('aass.tenant', ${JSON.stringify(login.user.campusId)});`);

events.length = 0;
await send('Page.navigate', { url: `${WEB}${ROUTE}` }, sessionId);
await sleep(5000);

console.log('=== ROUTE', ROUTE, '===');
console.log('title:', await ev('document.title'));
console.log('body text:\n' + (await ev('document.body.innerText')).slice(0, 800));
console.log('\n=== localStorage ===');
console.log('token set:', await ev(`!!localStorage.getItem('aass.token')`));
console.log('tenant:', await ev(`localStorage.getItem('aass.tenant')`));

console.log('\n=== exceptions ===');
for (const e of events.filter((x) => x.method === 'Runtime.exceptionThrown')) {
  console.log('EXC:', e.params.exceptionDetails?.exception?.description ?? e.params.exceptionDetails?.text);
}
console.log('\n=== console errors ===');
for (const e of events.filter((x) => x.method === 'Runtime.consoleAPICalled' && x.params.type === 'error')) {
  console.log('ERR:', e.params.args.map((a) => a.description ?? a.value).join(' ').slice(0, 1200));
}
console.log('\n=== log entries (error/warning) ===');
for (const e of events.filter((x) => x.method === 'Log.entryAdded' && ['error', 'warning'].includes(x.params.entry.level))) {
  console.log(e.params.entry.level.toUpperCase() + ':', e.params.entry.text.slice(0, 600));
}
console.log('\n=== failed requests ===');
for (const e of events.filter((x) => x.method === 'Network.loadingFailed')) {
  console.log('FAILED:', e.params.errorText, e.params.type);
}

ws.close(); proc.kill();
process.exit(0);
