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
  faculty: 'faculty@aass.local',
  student: 'juan@aass.local',
  parent: 'parent@aass.local',
  registrar: 'registrar@aass.local',
  accounting: 'accounting@aass.local',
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
  // The enrollment funnel (Wave 6) is the fourth signed-out surface. The
  // landing is static; the per-campus page is dynamic (`[campusSlug]`) and
  // covered by shots.mjs like every other detail route.
  ['/enroll', 'public'],
  ['/account', 'admin'],
  // Item #12 parity: account preferences — one page for every role (the
  // (account) group's gate wears each role's own portal shell).
  ['/settings', 'admin'],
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
  // Item #10 parity: the multi-org console is a network-owner view.
  ['/admin/organizations', 'superadmin'],
  // Item #9 parity: the cross-campus learner directory + transfer console and
  // the §5.5 operations comparison — both SUPER_ADMIN-only, the API 403s the rest.
  ['/admin/learners', 'superadmin'],
  ['/admin/network-overview', 'superadmin'],
  ['/admin/campuses', 'admin'],
  ['/admin/elections', 'admin'],
  ['/admin/elections', 'superadmin'],
  ['/admin/staff', 'admin'],
  ['/admin/users', 'admin'],
  ['/faculty', 'faculty'],
  ['/faculty', 'superadmin'],
  ['/faculty/announcements', 'faculty'],
  ['/faculty/attendance', 'faculty'],
  ['/faculty/classes', 'faculty'],
  ['/faculty/department', 'faculty'],
  ['/faculty/gradebook', 'faculty'],
  ['/faculty/officers', 'faculty'],
  ['/faculty/students', 'faculty'],
  ['/faculty/tasks', 'faculty'],
  ['/scan', 'faculty'],
  ['/faith', 'admin'],
  ['/faith/reports', 'admin'],
  ['/faith/retreats', 'admin'],
  ['/faith/sacraments', 'admin'],
  ['/faith/service', 'admin'],
  ['/finance', 'accounting'],
  ['/finance', 'superadmin'],
  ['/finance/assessments', 'accounting'],
  ['/finance/discounts', 'accounting'],
  ['/finance/fees', 'accounting'],
  ['/finance/payments', 'accounting'],
  ['/finance/plans', 'accounting'],
  ['/finance/reports', 'accounting'],
  ['/registrar', 'registrar'],
  ['/registrar', 'superadmin'],
  ['/registrar/academic', 'registrar'],
  ['/registrar/admissions', 'registrar'],
  ['/registrar/announcements', 'registrar'],
  ['/registrar/college', 'registrar'],
  ['/registrar/department', 'registrar'],
  ['/registrar/enrollment', 'registrar'],
  // Track A (item #11 H2): the authored parent outreach console.
  ['/registrar/outreach', 'registrar'],
  ['/registrar/reports', 'registrar'],
  // C5 parity (work plan #6 item #3): the whole-section SF batch print view.
  ['/registrar/reports/print', 'registrar'],
  ['/registrar/approvals', 'registrar'],
  ['/registrar/students', 'registrar'],
  ['/parent', 'parent'],
  ['/parent/announcements', 'parent'],
  ['/parent/children', 'parent'],
  // G5/R2 parity (work plan #6 item #4): the per-child statement-of-account desk.
  ['/parent/fees', 'parent'],
  ['/parent/payments', 'parent'],
  ['/student', 'student'],
  ['/student/announcements', 'student'],
  ['/student/attendance', 'student'],
  // R1 parity (work plan #6 item #2): the student's own excuse-letter desk.
  ['/student/excuse', 'student'],
  ['/student/faith', 'student'],
  ['/student/fees', 'student'],
  ['/student/grades', 'student'],
  ['/student/schedule', 'student'],
  ['/student/tasks', 'student'],
  ['/vote', 'student'],
  ['/vote', 'superadmin'],
];

/**
 * The role a newly-discovered route most likely belongs to, inferred from its
 * first path segment. Only a *suggestion* — `coverage.mjs` prints it onto a
 * paste-ready line so the fix is one edit, and never adds a route itself. The
 * sweep's role choice is a real decision (who can actually see the page), so it
 * stays a human's to make.
 */
const PREFIX_ROLE = [
  [/^\/(apply|enroll)(\/|$)/, 'public'], // `/apply` + `/enroll` are signed-out; `/` is handled below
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
