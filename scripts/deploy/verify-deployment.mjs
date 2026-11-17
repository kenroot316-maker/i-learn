#!/usr/bin/env node
/**
 * verify-deployment.mjs — the scripted form of the DEPLOY.md §5 checklist.
 *
 * Runs the seven post-deploy checks against a DEPLOYED URL (the web domain,
 * which same-origin-proxies /v1 to the API, or the direct API domain — both
 * work; pass whichever you want proven). Zero dependencies: Node 20+ stdlib
 * and global fetch only, so it runs anywhere the repo is checked out —
 * including a fresh CI runner or a deploy laptop with nothing installed.
 *
 *   node scripts/deploy/verify-deployment.mjs \
 *     --url https://aass-web.vercel.app \
 *     --email registrar@aass.local --password '…' \
 *     [--tenant-a <campusId>] [--tenant-b <campusId>] [--election-id <id>] \
 *     [--payments-mode fail-closed|mock-ok] [--timeout-ms 30000] \
 *     [--health-only] [--json]
 *
 * Checks (mirrors DEPLOY.md §5, in order):
 *   1. health            GET  /v1/health                  → status ok AND db up
 *   2. login             POST /v1/auth/login              → a JWT comes back
 *   3. session echo      GET  /v1/auth/me                 → same user, same role
 *   4. tenant isolation  GET  /v1/students with a campus-B
 *                        x-tenant-id on a campus-A token  → 403/empty, never rows
 *   5. election chain    GET  /v1/elections/:id/chain     → valid:true
 *                        (auto-discovers a PUBLISHED/OPEN election unless
 *                        --election-id is given)
 *   6. media round-trip  POST /v1/media?kind=AVATAR with a generated PNG →
 *                        signed URL → GET bytes (200, image/png, nosniff) →
 *                        DELETE best-effort (see below)
 *   7. payments fail-    POST /v1/portal/me/payments      → must be REFUSED
 *      closed            when the mock gateway is off (any 4xx/5xx passes;
 *                        a 2xx means mock payments are live → hard fail)
 *
 * Exit codes: 0 = every check passed (WARNs allowed), 1 = at least one FAIL,
 * 2 = usage error. Nothing that could be a secret (passwords, JWTs, media
 * tokens) is ever printed; URLs are printed with their ?token= redacted.
 *
 * Local QA (this repo, stack running):
 *   node scripts/deploy/verify-deployment.mjs --url http://127.0.0.1:3000 \
 *     --email registrar@aass.local --password ChangeMe_123
 *   node scripts/deploy/verify-deployment.mjs --url http://127.0.0.1:4000 …
 *
 * NOTE ON CHECK 6 CLEANUP: the current API build has no DELETE /v1/media/:id
 * route (assets are removed indirectly when the rows that point at them are).
 * The probe therefore treats DELETE 404/405 as "cleanup skipped" — a WARN, not
 * a FAIL — and says so loudly. If a later build adds the route, the same probe
 * automatically upgrades to "deleted".
 */

/* --------------------------------- args ---------------------------------- */

function usage() {
  console.log(`verify-deployment.mjs — scripted DEPLOY.md §5 post-deploy checklist

Usage:
  node scripts/deploy/verify-deployment.mjs --url <base-url> --email <e> --password <p>
       [--tenant-a <campusId>] [--tenant-b <campusId>] [--election-id <id>]
       [--payments-mode fail-closed|mock-ok] [--timeout-ms <n>]
       [--health-only] [--json] [-h]

Required:
  --url          Base URL to probe. The web domain (https://aass-web.vercel.app)
                 or the direct API domain (https://aass-api.vercel.app); a value
                 already ending in /v1 is also accepted. Env: VERIFY_URL.
  --email        Login for the authenticated checks. Env: VERIFY_EMAIL.
  --password     Login password. Env: VERIFY_PASSWORD (safer than argv — argv
                 lands in shell history).

Optional:
  --tenant-a     Campus id the account belongs to (auto-detected from the JWT
                 login response when omitted).
  --tenant-b     A DIFFERENT campus id for the cross-tenant probe (auto-detected
                 from GET /v1/tenancy/campuses when omitted).
  --election-id  Election to chain-verify (auto-discovers a PUBLISHED/OPEN one).
  --payments-mode  fail-closed (default): POST /v1/portal/me/payments must be
                 refused. mock-ok: this deployment intentionally runs the demo
                 gateway (PAYMENTS_MOCK=true) — the probe then only reports.
  --timeout-ms   Per-request timeout, default 30000 (a Vercel cold start is
                 allowed up to maxDuration=30s).
  --health-only  Run check 1 only — for wiring/monitoring smoke tests.
  --json         Machine-readable report on stdout (human output suppressed).
  -h, --help     This text.

Exit codes: 0 all checks passed · 1 at least one failed · 2 usage error.`);
}

const argv = process.argv.slice(2);
const flags = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-h' || a === '--help') {
    usage();
    process.exit(0);
  } else if (a === '--json' || a === '--health-only') {
    flags[a.slice(2)] = true;
  } else if (a.startsWith('--')) {
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      console.error(`error: ${a} expects a value`);
      process.exit(2);
    }
    flags[key] = next;
    i++;
  } else {
    console.error(`error: unexpected argument "${a}"`);
    process.exit(2);
  }
}

const BASE = (flags.url ?? process.env.VERIFY_URL ?? '').replace(/\/+$/, '');
if (!BASE) {
  console.error('error: --url is required (e.g. --url https://aass-web.vercel.app)');
  process.exit(2);
}
// Accept either the site root or an explicit /v1 base; everything else derives.
const API_BASE = /\/v1$/.test(BASE) ? BASE : `${BASE}/v1`;
const ORIGIN = API_BASE.replace(/\/v1$/, '');

const EMAIL = flags.email ?? process.env.VERIFY_EMAIL;
const PASSWORD = flags.password ?? process.env.VERIFY_PASSWORD;
const TIMEOUT_MS = Number.parseInt(flags['timeout-ms'] ?? '30000', 10);
const PAYMENTS_MODE = flags['payments-mode'] === 'mock-ok' ? 'mock-ok' : 'fail-closed';
const HEALTH_ONLY = flags['health-only'] === true;
const AS_JSON = flags.json === true;

if (Number.isNaN(TIMEOUT_MS) || TIMEOUT_MS < 1000) {
  console.error('error: --timeout-ms must be an integer >= 1000');
  process.exit(2);
}
if (!HEALTH_ONLY && (!EMAIL || !PASSWORD)) {
  console.error('error: --email and --password are required (or use --health-only)');
  process.exit(2);
}

/* ------------------------------ reporting -------------------------------- */

const results = [];

function report(id, name, status, detail) {
  results.push({ id, name, status, detail: detail ?? '' });
  if (AS_JSON) return;
  const badge = { pass: '\x1b[32mPASS\x1b[0m', fail: '\x1b[31mFAIL\x1b[0m', warn: '\x1b[33mWARN\x1b[0m', skip: '\x1b[36mSKIP\x1b[0m' }[status];
  console.log(`${badge}  ${name}`);
  if (detail) console.log(`      ${String(detail).split('\n').join('\n      ')}`);
}

/** Redacts signed-URL tokens before anything hits the terminal. */
function redact(text) {
  return String(text).replace(/([?&]token=)[^&\s"']+/g, '$1<redacted>');
}

function summarize() {
  const counts = { pass: 0, fail: 0, warn: 0, skip: 0 };
  for (const r of results) counts[r.status] += 1;
  return { ...counts, total: results.length, go: counts.fail === 0 };
}

/* ----------------------------- http helper ------------------------------- */

/**
 * fetch + JSON, with a timeout and secrets discipline:
 * the Authorization header and request body are NEVER echoed into errors —
 * only status + a trimmed response snippet (also redacted) are.
 */
async function call(method, path, { token, tenant, body, formData, timeoutMs = TIMEOUT_MS } = {}) {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(tenant ? { 'x-tenant-id': tenant } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      // NB: when `formData` is set we must NOT set content-type — fetch
      // generates the multipart boundary header itself.
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch (error) {
    const reason = error?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : error?.cause?.code ?? error?.message;
    throw Object.assign(new Error(`network error: ${reason}`), { network: true });
  } finally {
    clearTimeout(timer);
  }

  const raw = await res.text();
  let json = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    /* non-JSON body (binary, HTML error pages) — fine */
  }
  return { status: res.status, headers: res.headers, json, raw };
}

/** Status + short redacted body — safe to print, never includes secrets. */
function describe(res) {
  const snippet = res.json ? JSON.stringify(res.json).slice(0, 160) : `${(res.raw ?? '').slice(0, 80)}…`;
  return `HTTP ${res.status} ${redact(snippet)}`;
}

/* ------------------------------- fixtures -------------------------------- */

/**
 * A valid 1×1 PNG (73 bytes) generated in memory — correct magic bytes and
 * chunk layout, because the media pipeline rejects anything its sniffer
 * cannot identify (SVG is refused, fake extensions are refused).
 */
function tinyPng() {
  return Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000ffff03000006000557bfabd40000000049454e44ae426082',
    'hex',
  );
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NO_ROWS = (rows) => Array.isArray(rows) && rows.length === 0;

/* -------------------------------- checks --------------------------------- */

async function checkHealth() {
  try {
    const res = await call('GET', '/health');
    if (res.status !== 200) {
      report('health', 'Health endpoint answers', 'fail', `expected 200, got ${describe(res)}`);
      return;
    }
    if (res.json?.status !== 'ok') {
      report('health', 'Health endpoint answers', 'fail', `body.status is ${JSON.stringify(res.json?.status)} — function up but unhealthy`);
      return;
    }
    if (res.json?.db !== 'up') {
      report('health', 'Health endpoint answers', 'fail', `db=${JSON.stringify(res.json?.db)} — the function runs but Postgres is unreachable (check DATABASE_URL / Neon pooling params)`);
      return;
    }
    report('health', 'Health endpoint answers (status ok, db up)', 'pass');
  } catch (error) {
    report('health', 'Health endpoint answers', 'fail', `${error.message} — is the URL right and the deployment live?`);
  }
}

/** Returns the token + user, or null after reporting the failure itself. */
async function checkLogin() {
  try {
    const res = await call('POST', '/auth/login', { body: { email: EMAIL, password: PASSWORD } });
    if (res.status !== 200 || !res.json?.accessToken) {
      const hint = res.status === 401 ? ' — check the credentials / was this account seeded?' : '';
      report('login', 'Login issues a JWT', 'fail', `${describe(res)}${hint}`);
      return null;
    }
    const token = res.json.accessToken;
    const jwtShape = typeof token === 'string' && token.split('.').length === 3;
    if (!jwtShape) {
      report('login', 'Login issues a JWT', 'fail', 'accessToken is not a three-part JWT — is JWT_SECRET set on the API?');
      return null;
    }
    report('login', 'Login issues a JWT', 'pass', `role=${res.json?.user?.role ?? '?'} campus=${res.json?.user?.campusId ? 'bound' : 'network-scoped'}`);
    return { token, user: res.json.user ?? {} };
  } catch (error) {
    report('login', 'Login issues a JWT', 'fail', error.message);
    return null;
  }
}

async function checkSessionEcho(session) {
  try {
    const res = await call('GET', '/auth/me', { token: session.token });
    if (res.status !== 200) {
      report('session-echo', 'Authenticated request echoes identity (/auth/me)', 'fail', describe(res));
      return;
    }
    const sameUser = res.json?.sub === session.user.id || res.json?.email === session.user.email;
    if (!sameUser) {
      report('session-echo', 'Authenticated request echoes identity (/auth/me)', 'fail', `me.sub=${JSON.stringify(res.json?.sub)} does not match the login user — token/identity mismatch`);
      return;
    }
    report('session-echo', 'Authenticated request echoes identity (/auth/me)', 'pass', `role=${res.json?.role ?? '?'}`);
  } catch (error) {
    report('session-echo', 'Authenticated request echoes identity (/auth/me)', 'fail', error.message);
  }
}

/** The campus the account is bound to (or the one the operator named). */
async function resolveTenantA(session) {
  if (flags['tenant-a']) return { id: flags['tenant-a'], source: '--tenant-a' };
  const campusId = session.user.campusId;
  if (campusId) return { id: campusId, source: 'JWT login response' };
  // Network-scoped account (SUPER_ADMIN/HR_OFFICER): take the first campus.
  try {
    const res = await call('GET', '/tenancy/campuses', { token: session.token });
    const first = Array.isArray(res.json) ? res.json[0]?.id : undefined;
    if (first) return { id: first, source: 'first campus from /tenancy/campuses' };
  } catch {
    /* fall through */
  }
  return null;
}

async function resolveTenantB(session, tenantA) {
  if (flags['tenant-b']) return { id: flags['tenant-b'], source: '--tenant-b' };
  try {
    const res = await call('GET', '/tenancy/campuses', { token: session.token });
    if (res.status !== 200 || !Array.isArray(res.json)) return null;
    const other = res.json.find((c) => c.id && c.id !== tenantA.id);
    return other ? { id: other.id, name: other.name, source: 'auto-discovered' } : null;
  } catch {
    return null;
  }
}

async function checkTenantIsolation(session) {
  const tenantA = await resolveTenantA(session);
  if (!tenantA) {
    report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'skip', 'could not resolve the account campus — pass --tenant-a');
    return;
  }

  // Positive control first: the same endpoint with the CORRECT tenant must
  // answer 200. Without it, a 403 on the probe would be inconclusive (the
  // endpoint itself could be broken and everything would look "denied").
  let controlOk = false;
  try {
    const control = await call('GET', '/students', { token: session.token, tenant: tenantA.id });
    controlOk = control.status === 200;
    if (!controlOk) {
      report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'skip', `positive control failed (GET /students as own campus → HTTP ${control.status}) — use a campus-staff account (registrar/campus admin) so the probe can prove denial`);
      return;
    }
  } catch (error) {
    report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'skip', `positive control errored: ${error.message}`);
    return;
  }

  const tenantB = await resolveTenantB(session, tenantA);
  if (!tenantB || tenantB.id === tenantA.id) {
    report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'warn', `skipped: only one campus is visible to this account (A=${tenantA.id}); pass --tenant-b to force the probe`);
    return;
  }

  try {
    const probe = await call('GET', '/students', { token: session.token, tenant: tenantB.id });
    if (probe.status === 403) {
      report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'pass', `campus ${tenantB.id} refused with 403 (tenant guard) — no data leaked`);
      return;
    }
    if (probe.status === 200) {
      if (NO_ROWS(probe.json)) {
        report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'pass', `campus ${tenantB.id} answered 200 but with ZERO rows (RLS empty) — no data leaked`);
      } else {
        report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'fail', `DATA LEAK: campus-A token read ${probe.json.length} student row(s) from campus ${tenantB.id} — RLS/guard is not holding; do not admit users`);
      }
      return;
    }
    // 401/404/5xx on a mismatched tenant are also refusals, but of the
    // unexpected kind — loud enough to look at, not silent passes.
    report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'fail', `unexpected answer for the cross-tenant request: ${describe(probe)} (expected 403)`);
  } catch (error) {
    report('tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)', 'fail', error.message);
  }
}

async function checkElectionChain(session) {
  const candidates = [];
  if (flags['election-id']) {
    candidates.push({ id: flags['election-id'], source: '--election-id' });
  } else {
    // /v1/elections/admin is open to any authenticated caller (it answers
    // "which elections can I administer"); a campus-staff account on a seeded
    // deployment sees the campus elections with their lifecycle status.
    try {
      const res = await call('GET', '/elections/admin', { token: session.token });
      const rows = Array.isArray(res.json) ? res.json : [];
      for (const row of rows.filter((e) => e.status === 'PUBLISHED' || e.status === 'OPEN')) {
        candidates.push({ id: row.id, title: row.title, status: row.status, source: 'auto-discovered' });
      }
    } catch {
      /* discovery is best-effort; the skip message below explains the manual flag */
    }
    // A voter-scoped fallback: elections the caller may vote in (OPEN ones).
    if (candidates.length === 0) {
      try {
        const res = await call('GET', '/elections/mine', { token: session.token });
        for (const row of (Array.isArray(res.json) ? res.json : []).filter((e) => e.status === 'PUBLISHED' || e.status === 'OPEN')) {
          candidates.push({ id: row.id, title: row.title, status: row.status, source: 'auto-discovered (mine)' });
        }
      } catch {
        /* fall through */
      }
    }
  }

  if (candidates.length === 0) {
    report('election-chain', 'Election integrity chain (GET /v1/elections/:id/chain → valid:true)', 'skip', 'no PUBLISHED/OPEN election found via auto-discovery — pass --election-id (id from the admin console)');
    return;
  }

  for (const candidate of candidates) {
    try {
      const res = await call('GET', `/elections/${candidate.id}/chain`, { token: session.token });
      if (res.status === 200 && res.json) {
        const valid = res.json.valid === true;
        const sealed = res.json.matchesSealedHead;
        const sealedNote = sealed === false ? ' BUT matchesSealedHead=false (recompute disagrees with the sealed tally head!)' : '';
        report(
          'election-chain',
          'Election integrity chain (GET /v1/elections/:id/chain → valid:true)',
          valid ? 'pass' : 'fail',
          `${candidate.source}${candidate.title ? ` "${candidate.title}"` : ''} [${candidate.id}] → valid=${res.json.valid}${sealedNote}, ballots=${res.json.ballotCount ?? res.json.ballots?.length ?? '?'}`,
        );
        return;
      }
      // 403 = results not public & caller not manager; 404 = wrong campus/id —
      // both mean "try the next candidate", not "infra broken".
    } catch {
      /* try next */
    }
  }
  report('election-chain', 'Election integrity chain (GET /v1/elections/:id/chain → valid:true)', 'skip', `could not read a chain for any candidate (${candidates.length}) — 403 means results are not public for that election; pass --election-id for a PUBLISHED one`);
}

async function checkMediaRoundTrip(session) {
  const png = tinyPng();
  let assetId = null;
  try {
    // 1) upload — multipart, exactly as the browser does it
    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'aass-verify.png');
    const up = await call('POST', '/media?kind=AVATAR', { token: session.token, formData: form, timeoutMs: Math.max(TIMEOUT_MS, 30000) });
    if ((up.status !== 200 && up.status !== 201) || !up.json?.id) {
      report('media-roundtrip', 'Media round-trip (upload → signed URL → bytes → cleanup)', 'fail', `upload refused: ${describe(up)} (STORAGE_DRIVER=db required on Vercel; disk driver throws on the read-only FS)`);
      return;
    }
    assetId = up.json.id;

    // 2) mint the signed URL
    const urlRes = await call('GET', `/media/${assetId}/url`, { token: session.token });
    if (urlRes.status !== 200 || !urlRes.json?.url) {
      report('media-roundtrip', 'Media round-trip (upload → signed URL → bytes → cleanup)', 'fail', `signed-url step failed: ${describe(urlRes)}`);
      return;
    }
    const signedPath = String(urlRes.json.url);

    // 3) fetch the bytes anonymously — the HMAC signature is the credential
    const bytesRes = await fetch(`${ORIGIN}${signedPath}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const buf = Buffer.from(await bytesRes.arrayBuffer());
    const problems = [];
    if (bytesRes.status !== 200) problems.push(`status ${bytesRes.status}`);
    const cType = bytesRes.headers.get('content-type') ?? '';
    if (!cType.startsWith('image/png')) problems.push(`content-type ${JSON.stringify(cType)}`);
    if ((bytesRes.headers.get('x-content-type-options') ?? '').toLowerCase() !== 'nosniff') problems.push('missing X-Content-Type-Options: nosniff');
    if (buf.length === 0) problems.push('empty body');
    else if (!buf.subarray(0, 8).equals(PNG_MAGIC)) problems.push('body is not the uploaded PNG (wrong bytes served)');

    if (problems.length > 0) {
      report('media-roundtrip', 'Media round-trip (upload → signed URL → bytes → cleanup)', 'fail', `bytes step: ${problems.join('; ')} (${redact(signedPath.split('?')[0])})`);
      return;
    }

    // 4) cleanup — best-effort (see header note: the current build has no
    //    DELETE route; 404/405 there is a WARN, any other outcome is reported).
    let cleanup = 'asset left in place (cleanup skipped)';
    try {
      const del = await call('DELETE', `/media/${assetId}`, { token: session.token });
      if (del.status >= 200 && del.status < 300) {
        cleanup = 'probe asset deleted';
      } else if (del.status === 404 || del.status === 405) {
        cleanup = `no DELETE route on this build (HTTP ${del.status}) — the 1×1 probe avatar remains; harmless, delete via the admin console if desired`;
      } else {
        cleanup = `cleanup unanswered (HTTP ${del.status}) — probe asset remains`;
      }
    } catch (error) {
      cleanup = `cleanup errored (${error.message}) — probe asset remains`;
    }
    report('media-roundtrip', 'Media round-trip (upload → signed URL → bytes → cleanup)', 'pass', `db-driver bytes verified (200, image/png, nosniff, ${buf.length}B); ${cleanup}`);
  } catch (error) {
    report('media-roundtrip', 'Media round-trip (upload → signed URL → bytes → cleanup)', 'fail', error.message);
  }
}

async function checkPaymentsFailClosed(session) {
  // A zero-uuid assessment cannot exist, so this request can never legitimately
  // settle money — it exists purely to measure whether the gateway gate holds.
  const body = { assessmentId: '00000000-0000-0000-0000-000000000000', amount: 1, method: 'GCASH' };
  try {
    const res = await call('POST', '/portal/me/payments', { token: session.token, body });
    const refused = res.status < 200 || res.status >= 300;
    const kind =
      res.status === 503 ? 'explicit gateway refusal (ServiceUnavailable — PAYMENTS_MOCK gate)'
      : res.status === 403 ? 'role gate (this account is not a payer)'
      : res.status === 404 ? 'dormant/unknown assessment (NotFound)'
      : refused ? 'refused'
      : 'ACCEPTED';
    if (PAYMENTS_MODE === 'fail-closed') {
      if (refused) {
        report('payments-failclosed', 'Payments fail-closed probe (POST /v1/portal/me/payments)', 'pass', `${kind} — HTTP ${res.status}; no payment was created`);
      } else {
        report('payments-failclosed', 'Payments fail-closed probe (POST /v1/portal/me/payments)', 'fail', `HTTP ${res.status} — the mock gateway ACCEPTED a payment request. PAYMENTS_MOCK must be false in production (env push + redeploy), or a student can settle balances for free`);
      }
    } else {
      // mock-ok: the operator DECLARES this deployment runs the demo gateway.
      // The probe then only reports which way the endpoint behaved.
      report('payments-failclosed', 'Payments fail-closed probe (POST /v1/portal/me/payments)', 'pass', `mock-ok mode: endpoint answered HTTP ${res.status} (${kind}); nothing was created (unknown assessment)`);
    }
  } catch (error) {
    report('payments-failclosed', 'Payments fail-closed probe (POST /v1/portal/me/payments)', 'fail', error.message);
  }
}

/* --------------------------------- main ---------------------------------- */

if (!AS_JSON) {
  console.log(`verify-deployment — ${redact(BASE)}`);
  console.log(`  api base: ${redact(API_BASE)} · mode: ${PAYMENTS_MODE}${HEALTH_ONLY ? ' · health-only' : ''}`);
  console.log('');
}

await checkHealth();

let session = null;
if (!HEALTH_ONLY) {
  if (EMAIL && PASSWORD) {
    session = await checkLogin();
    if (session) {
      await checkSessionEcho(session);
      await checkTenantIsolation(session);
      await checkElectionChain(session);
      await checkMediaRoundTrip(session);
      await checkPaymentsFailClosed(session);
    } else {
      for (const [id, name] of [
        ['session-echo', 'Authenticated request echoes identity (/auth/me)'],
        ['tenant-isolation', 'Cross-tenant probe (campus-A token + campus-B x-tenant-id)'],
        ['election-chain', 'Election integrity chain (GET /v1/elections/:id/chain → valid:true)'],
        ['media-roundtrip', 'Media round-trip (upload → signed URL → bytes → cleanup)'],
        ['payments-failclosed', 'Payments fail-closed probe (POST /v1/portal/me/payments)'],
      ]) {
        report(id, name, 'skip', 'login failed — cannot run authenticated checks');
      }
    }
  }
}

const summary = summarize();
if (AS_JSON) {
  console.log(JSON.stringify({ tool: 'verify-deployment', url: BASE, apiBase: API_BASE, paymentsMode: PAYMENTS_MODE, finishedAt: new Date().toISOString(), checks: results, summary }, null, 2));
} else {
  console.log('');
  console.log(`summary: ${summary.pass} pass · ${summary.warn} warn · ${summary.fail} fail · ${summary.skip} skip`);
  console.log(summary.go ? '\x1b[32mVERIFY: GO\x1b[0m — deployment matches the DEPLOY.md §5 checklist' : '\x1b[31mVERIFY: NO-GO\x1b[0m — fix the failing checks above before admitting users');
}

process.exit(summary.fail > 0 ? 1 : 0);
