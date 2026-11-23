/**
 * The route list `routes.mjs` sweeps, kept in its own module so that
 * `coverage.mjs` can check it against what actually exists on disk.
 *
 * It lives apart from the sweep for one reason: `coverage.mjs` must be able to
 * import the list without importing the sweep, which spawns Chrome and logs in.
 * A coverage check that needs a browser is a coverage check nobody runs.
 *
 * The comment that used to sit above this array in `routes.mjs` said "a route
 * missing from here is a route this tool silently does not cover, which is the
 * failure mode it was written to fix." That was true and unenforced — writing the
 * rule down is not the same as making it hold. `coverage.mjs` is now the thing
 * that holds it.
 */

/** Roles the sweep needs, by the seeded account that holds them. */
export const ROLES = {
  admin: 'campusadmin@aass.local',
  superadmin: 'superadmin@aass.local',
  hr: 'hr@aass.local',
  registrar: 'registrar@aass.local',
  principal: 'principal@aass.local',
  dean: 'dean@aass.local',
  faculty: 'faculty@aass.local',
  accounting: 'accounting@aass.local',
  ffc: 'ffc@aass.local',
  student: 'juan@aass.local',
  parent: 'parent@aass.local',
  northadmin: 'northadmin@aass.local',
};

/** Expected API role for every seeded browser identity; a token alone is not a pass. */
export const EXPECTED_ROLES = {
  admin: 'CAMPUS_ADMIN',
  superadmin: 'SUPER_ADMIN',
  hr: 'HR_OFFICER',
  registrar: 'REGISTRAR',
  principal: 'PRINCIPAL',
  dean: 'DEAN',
  faculty: 'FACULTY',
  accounting: 'ACCOUNTING',
  ffc: 'FFC',
  student: 'STUDENT',
  parent: 'PARENT',
  northadmin: 'CAMPUS_ADMIN',
};

/**
 * Every static route, with the role that can see it. Keep this list in step with
 * `find apps/web/src/app -name page.tsx`; `coverage.mjs` enforces that now, so a
 * new route that is never added here fails the sweep's pre-flight rather than
 * being quietly unmeasured.
 */
export const ROUTES = [
  // Signed-out pages first: no token, and they are the first thing a phone renders.
  ['/', 'public'],
  ['/sign-in', 'public'],
  // The applicant portal (M4) is the third signed-out surface and the only one a
  // family reaches without an account. Same `public` pseudo-role: clear storage,
  // seed no token.
  ['/apply', 'public'],
  ['/apply/new', 'public'],
  ['/apply/status', 'public'],
  ['/apply/submitted', 'public'],
  ['/account', 'admin'],
  // The notification inbox lives outside any single portal and must render
  // under each role's own AppShell; the bell is visible in every portal.
  ['/notifications', 'admin'],
  ['/notifications', 'faculty'],
  ['/notifications', 'student'],
  ['/notifications', 'parent'],
  ['/dashboard', 'admin'],
  ['/admin', 'admin'],
  ['/admin', 'superadmin'],
  ['/admin/announcements', 'admin'],
  ['/admin/attendance', 'admin'],
  ['/admin/audit', 'admin'],
  ['/admin/network', 'admin'],
  ['/admin/network', 'superadmin'],
  ['/admin/campuses', 'admin'],
  ['/admin/campuses', 'superadmin'],
  ['/admin/school-controls', 'admin'],
  ['/admin/school-controls', 'superadmin'],
  ['/admin/elections', 'admin'],
  ['/admin/elections', 'superadmin'],
  ['/admin/staff', 'admin'],
  ['/admin/users', 'admin'],
  ['/faculty', 'faculty'],
  ['/faculty', 'superadmin'],
  ['/faculty/announcements', 'faculty'],
  ['/faculty/attendance', 'faculty'],
  ['/faculty/classes', 'faculty'],
  ['/faculty/gradebook', 'faculty'],
  ['/faculty/students', 'faculty'],
  ['/faculty/tasks', 'faculty'],
  ['/scan', 'faculty'],
  ['/faith', 'ffc'],
  ['/faith/reports', 'ffc'],
  ['/faith/retreats', 'ffc'],
  ['/faith/sacraments', 'ffc'],
  ['/faith/service', 'ffc'],
  ['/faith', 'superadmin'],
  ['/faith/reports', 'superadmin'],
  ['/faith/retreats', 'superadmin'],
  ['/faith/sacraments', 'superadmin'],
  ['/faith/service', 'superadmin'],
  ['/finance', 'accounting'],
  ['/finance', 'superadmin'],
  ['/finance/assessments', 'accounting'],
  ['/finance/fees', 'accounting'],
  ['/finance/payments', 'accounting'],
  ['/finance/reports', 'accounting'],
  ['/registrar', 'registrar'],
  ['/registrar', 'superadmin'],
  ['/registrar/academic', 'registrar'],
  ['/registrar/admissions', 'registrar'],
  ['/registrar/announcements', 'registrar'],
  ['/registrar/enrollment', 'registrar'],
  ['/registrar/reports', 'registrar'],
  ['/registrar/approvals', 'registrar'],
  ['/registrar/students', 'registrar'],
  ['/parent', 'parent'],
  ['/parent/announcements', 'parent'],
  ['/parent/children', 'parent'],
  ['/parent/payments', 'parent'],
  ['/student', 'student'],
  ['/student/announcements', 'student'],
  ['/student/attendance', 'student'],
  ['/student/faith', 'student'],
  ['/student/fees', 'student'],
  ['/student/grades', 'student'],
  ['/student/schedule', 'student'],
  ['/student/tasks', 'student'],
  ['/vote', 'student'],
  ['/vote', 'superadmin'],

  // Each seeded account must render its own home and personal inbox/profile.
  ['/admin', 'hr'],
  ['/admin/network', 'hr'],
  ['/admin/announcements', 'hr'],
  ['/admin/attendance', 'hr'],
  ['/admin/audit', 'hr'],
  ['/admin/announcements', 'superadmin'],
  ['/admin/attendance', 'superadmin'],
  ['/admin/audit', 'superadmin'],
  ['/admin/staff', 'superadmin'],
  ['/admin/users', 'superadmin'],
  ['/admin/staff', 'hr'],
  ['/admin/users', 'hr'],
  ['/registrar', 'principal'],
  ['/registrar', 'dean'],
  ['/registrar/academic', 'principal'],
  ['/registrar/academic', 'dean'],
  ['/registrar/reports', 'principal'],
  ['/registrar/reports', 'dean'],
  ['/registrar/admissions', 'principal'],
  ['/registrar/admissions', 'dean'],
  ['/registrar/enrollment', 'principal'],
  ['/registrar/enrollment', 'dean'],
  ['/registrar/students', 'principal'],
  ['/registrar/students', 'dean'],
  ['/registrar/approvals', 'principal'],
  ['/registrar/approvals', 'dean'],
  ['/registrar/announcements', 'principal'],
  ['/registrar/announcements', 'dean'],
  ['/finance', 'accounting'],
  ['/account', 'superadmin'],
  ['/account', 'hr'],
  ['/account', 'registrar'],
  ['/account', 'principal'],
  ['/account', 'dean'],
  ['/account', 'faculty'],
  ['/account', 'accounting'],
  ['/account', 'ffc'],
  ['/account', 'student'],
  ['/account', 'parent'],
  ['/account', 'northadmin'],

  ['/notifications', 'superadmin'],
  ['/notifications', 'hr'],
  ['/notifications', 'registrar'],
  ['/notifications', 'principal'],
  ['/notifications', 'dean'],
  ['/notifications', 'accounting'],
  ['/notifications', 'ffc'],
  ['/notifications', 'northadmin'],
];

/**
 * The role a newly-discovered route most likely belongs to, inferred from its
 * first path segment. Only a *suggestion* — `coverage.mjs` prints it onto a
 * paste-ready line so the fix is one edit, and never adds a route itself. The
 * sweep's role choice is a real decision (who can actually see the page), so it
 * stays a human's to make.
 */
const PREFIX_ROLE = [
  [/^\/(apply)?(\/|$)/, 'public'], // `/apply` is signed-out; `/` is handled below
  [/^\/($|sign-in)/, 'public'],
  [/^\/notifications(\/|$)/, 'admin'],
  [/^\/(admin|account|dashboard|faith)(\/|$)/, 'admin'],
  [/^\/(faculty|scan)(\/|$)/, 'faculty'],
  [/^\/registrar(\/|$)/, 'registrar'],
  [/^\/parent(\/|$)/, 'parent'],
  [/^\/(student|vote)(\/|$)/, 'student'],
  [/^\/finance(\/|$)/, 'accounting'],
];

export function suggestRole(route) {
  for (const [re, role] of PREFIX_ROLE) if (re.test(route)) return role;
  // An unrecognised prefix is the interesting case: say so rather than guess a
  // role that would silently measure the page as the wrong user.
  return '??';
}
