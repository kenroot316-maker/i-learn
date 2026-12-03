#!/usr/bin/env node
/**
 * "Is the route sweep still covering everything?" — the guard behind the rule.
 *
 * `routes.mjs` carried this sentence above its route list from the day it was
 * written: "a route missing from here is a route this tool silently does not
 * cover, which is the failure mode it was written to fix." The sentence was
 * correct and it was unenforced. When the M4 applicant portal added routes, the
 * sweep would have gone on reporting a green N/N while measuring none of them —
 * the same shape of false confidence the `mobile: true` bug produced, where a
 * probe that could not fail was read as a probe that passed.
 *
 * This checks the list against the filesystem, and it runs *before* the sweep
 * rather than after it, because a coverage gap is not a route failure and must
 * not be reported as one.
 *
 * Usage: node scripts/verify/browser-pass/coverage.mjs
 *
 * Exit code is 1 when the list and the disk disagree, in either direction:
 *   - a static route on disk that the list never measures (the real hazard), or
 *   - a list entry with no page behind it (a sweep that would 404 and be blamed
 *     on the page rather than on the list).
 *
 * Dynamic segments (`/faculty/tasks/[id]`) are excluded by design — they have no
 * fixed URL to sweep. `routes.mjs`'s header states that limit too; this tool must
 * not silently widen it, so a route containing `[` is skipped here and nowhere
 * else. `shots.mjs` is what covers those, by resolving a real id first.
 */
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLES, ROUTES, suggestRole } from './route-list.mjs';

const EXPECTED_ROLE_KEYS = [
  'admin',
  'superadmin',
  'registrar',
  'principal',
  'dean',
  'faculty',
  'student',
  'parent',
  'accounting',
  'ffc',
  'hr',
];

const here = dirname(fileURLToPath(import.meta.url));
const APP = resolve(here, '../../../apps/web/src/app');

/** Every `page.tsx` under the app dir, at any depth. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name === 'page.tsx') out.push(full);
  }
  return out;
}

/**
 * A `page.tsx` path to the URL a browser would request. Route groups are
 * parenthesised segments that organise files without appearing in the URL, so
 * they are dropped; the root page maps to `/`, not ``.
 */
function toRoute(file) {
  const rel = relative(APP, file).split(sep).join('/');
  const segments = rel
    .replace(/page\.tsx$/, '')
    .split('/')
    .filter((seg) => seg && !(seg.startsWith('(') && seg.endsWith(')')));
  return `/${segments.join('/')}`;
}

if (!statSync(APP).isDirectory()) {
  console.error(`coverage: no app directory at ${APP} — cannot check anything.`);
  process.exit(1);
}

const onDisk = [...new Set(walk(APP).map(toRoute).filter((r) => !r.includes('[')))].sort();
const listed = [...new Set(ROUTES.map(([r]) => r))].sort();

// A probe that cannot fail is not evidence. If the walk finds nothing, that is a
// broken instrument, not a clean sweep — the file layout may have moved.
if (onDisk.length === 0) {
  console.error('coverage: walked the app dir and found no pages. The instrument is broken.');
  process.exit(1);
}

const missing = onDisk.filter((r) => !listed.includes(r));
const stale = listed.filter((r) => !onDisk.includes(r));
const assignedRoles = new Set(ROUTES.map(([, role]) => role).filter((role) => role !== 'public'));
const configuredRoles = new Set(Object.keys(ROLES));
const missingRoleAccounts = EXPECTED_ROLE_KEYS.filter((role) => !configuredRoles.has(role));
const unassignedRoles = EXPECTED_ROLE_KEYS.filter((role) => !assignedRoles.has(role));
const unexpectedRoleAccounts = [...configuredRoles].filter((role) => !EXPECTED_ROLE_KEYS.includes(role));
const unknownRouteRoles = [...assignedRoles].filter((role) => !EXPECTED_ROLE_KEYS.includes(role));


for (const r of missing) {
  console.log(`MISSING  ${r}  -- on disk, never swept. Add:  ['${r}', '${suggestRole(r)}'],`);
}
for (const r of stale) {
  console.log(`STALE    ${r}  -- listed, but no page.tsx exists. Remove it from the list.`);
}

console.log(
  `\ncoverage: ${listed.length} routes listed, ${onDisk.length} static routes on disk, ` +
    `${missing.length} missing, ${stale.length} stale`,
);

console.log(
  `roles: ${configuredRoles.size}/${EXPECTED_ROLE_KEYS.length} configured, ` +
    `${missingRoleAccounts.length} missing accounts, ${unassignedRoles.length} unassigned, ` +
    `${unexpectedRoleAccounts.length} unexpected accounts, ${unknownRouteRoles.length} unknown route roles`,
);
for (const role of missingRoleAccounts) console.log(`MISSING ROLE ACCOUNT  ${role}`);
for (const role of unassignedRoles) console.log(`UNASSIGNED ROLE  ${role}  -- no browser route is exercised as this role`);
for (const role of unexpectedRoleAccounts) console.log(`UNEXPECTED ROLE ACCOUNT  ${role}`);
for (const role of unknownRouteRoles) console.log(`UNKNOWN ROUTE ROLE  ${role}`);


if (missing.length || stale.length || missingRoleAccounts.length || unassignedRoles.length || unexpectedRoleAccounts.length || unknownRouteRoles.length) {
  console.log('FAIL — the sweep would report a green total over an incomplete list.');
  process.exit(1);
}
console.log('PASS — the route list covers every static page.');
