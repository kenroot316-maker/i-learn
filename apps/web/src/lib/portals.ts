import type { IconName } from '@/components/icons';
import { ROLE_LABELS, type FeatureKey, type RoleKey } from '@aass/shared';

/**
 * Portal map — which role lands on which portal, and each portal's sidebar.
 * Contract: docs/agents/DESIGN-SYSTEM.md. AGENTS: append entries only to your
 * own portal's section (see docs/agents/SHARED-MEMORY.md for ownership).
 */

export const PORTAL_HOME: Record<string, string> = {
  SUPER_ADMIN: '/admin',
  CAMPUS_ADMIN: '/admin',
  HR_OFFICER: '/admin',
  REGISTRAR: '/registrar',
  PRINCIPAL: '/registrar',
  DEAN: '/registrar',
  FACULTY: '/faculty',
  STUDENT: '/student',
  PARENT: '/parent',
  ACCOUNTING: '/finance',
  FFC: '/faith',
};

export function homeForRole(role?: string | null): string {
  return (role && PORTAL_HOME[role]) || '/sign-in';
}

export function roleLabel(role?: string | null): string {
  return (role && (ROLE_LABELS as Record<string, string>)[role]) || role || '—';
}

export interface NavItem {
  label: string;
  href: string;
  icon: IconName;
  /** Only rendered when the active campus has Faith Formation (M11) ON. */
  faithOnly?: boolean;
  /**
   * Only rendered for these roles. Client-side courtesy only — the API still
   * gates the route (a hidden link must never be the security boundary), but
   * showing a sidebar entry the API 403s reads as a broken product.
   */
  roles?: string[];
  /**
   * Only rendered when the active campus has this feature flag on. Resolved
   * client-side for the sake of a clean sidebar only — the API gates the same
   * key server-side, and that is what actually keeps a module closed.
   */
  feature?: FeatureKey;
}

export interface NavSection {
  heading?: string;
  items: NavItem[];
}

export type PortalKey =
  | 'admin'
  | 'registrar'
  | 'faculty'
  | 'student'
  | 'parent'
  | 'finance'
  | 'faith'
  /**
   * Elections live in their own portal rather than inside each role's sidebar:
   * the roll is cross-role by design (a faculty election is voted on by FACULTY,
   * a council election by STUDENT), so every role needs the same shell and the
   * same nav. `portalForRole` never returns it — it is reached, not assigned.
   */
  | 'vote';

/**
 * The portal chrome a role belongs to. Derived from PORTAL_HOME so the two can
 * never disagree: a role that lands in /faculty always wears the faculty shell.
 * Used by cross-portal pages (/account) that every role reaches but which must
 * still look like the portal the user is in.
 */
export function portalForRole(role?: string | null): PortalKey {
  const home = homeForRole(role);
  const key = home.replace(/^\//, '');
  return (key in PORTAL_NAME ? key : 'student') as PortalKey;
}

export const PORTAL_NAME: Record<PortalKey, string> = {
  admin: 'Admin',
  registrar: 'Registrar',
  faculty: 'Faculty',
  student: 'Student Portal',
  parent: 'Parent Portal',
  finance: 'Finance Office',
  faith: 'Faith Formation',
  vote: 'Campus Elections',
};

export const PORTAL_NAV: Record<PortalKey, NavSection[]> = {
  // AGENT-ADMIN owns this section -------------------------------------------------
  admin: [
    {
      items: [
        { label: 'Overview', href: '/admin', icon: 'grid' },
        { label: 'Campuses & features', href: '/admin/campuses', icon: 'mapPin' },
        { label: 'Users', href: '/admin/users', icon: 'users' },
        {
          label: 'Learners (all campuses)',
          href: '/admin/learners',
          icon: 'graduationCap',
          // Item #9: the cross-campus learner directory + campus transfer is a
          // network-owner view — the API 403s everyone else.
          roles: ['SUPER_ADMIN'],
        },
        {
          label: 'Organizations',
          href: '/admin/organizations',
          icon: 'briefcase',
          roles: ['SUPER_ADMIN'], // multi-org management is a network-owner view (item #10)
        },
        {
          label: 'Network',
          href: '/admin/network',
          icon: 'building',
          roles: ['SUPER_ADMIN', 'HR_OFFICER'], // network-scoped: campus admins get 403 here
        },
        {
          // §5.5 (item #9): the cross-campus OPERATIONS comparison — running
          // state (learners on roll, faculty, week attendance, outstanding vs
          // collected, unread inbox) against /admin/network's seat-fill view.
          // SUPER_ADMIN only: the API's RolesGuard 403s every other role.
          label: 'Network ops',
          href: '/admin/network-overview',
          icon: 'chartBar',
          roles: ['SUPER_ADMIN'],
        },
      ],
    },
    {
      heading: 'Communication',
      items: [{ label: 'Announcements', href: '/admin/announcements', icon: 'megaphone' }],
    },
    {
      heading: 'Governance',
      items: [
        { label: 'Elections', href: '/admin/elections', icon: 'ballot', feature: 'elections' },
        {
          label: 'ID scan oversight',
          href: '/admin/attendance',
          icon: 'scan',
          feature: 'attendance.idScan',
        },
        { label: 'Faculty & Staff', href: '/admin/staff', icon: 'idCard' },
        { label: 'Audit Log', href: '/admin/audit', icon: 'shield' },
      ],
    },
    {
      heading: 'Academics',
      items: [
        { label: 'Academic administration', href: '/registrar', icon: 'bookOpen', roles: ['SUPER_ADMIN'] },
        { label: 'Admissions', href: '/registrar/admissions', icon: 'clipboard', roles: ['SUPER_ADMIN'] },
        { label: 'Student records', href: '/registrar/students', icon: 'users', roles: ['SUPER_ADMIN'] },
        { label: 'Enrollment', href: '/registrar/enrollment', icon: 'clipboardCheck', roles: ['SUPER_ADMIN'] },
        { label: 'Academic setup', href: '/registrar/academic', icon: 'bookOpen', roles: ['SUPER_ADMIN'] },
        { label: 'Grade approvals', href: '/registrar/approvals', icon: 'checkCircle', roles: ['SUPER_ADMIN'] },
        { label: 'DepEd reports', href: '/registrar/reports', icon: 'docText', roles: ['SUPER_ADMIN'] },
        { label: 'Classes', href: '/faculty/classes', icon: 'bookOpen', roles: ['SUPER_ADMIN'] },
        { label: 'Attendance sheets', href: '/faculty/attendance', icon: 'checkCircle', roles: ['SUPER_ADMIN'] },
        { label: 'Gradebook', href: '/faculty/gradebook', icon: 'chartBar', roles: ['SUPER_ADMIN'] },
        { label: 'Academic tasks', href: '/faculty/tasks', icon: 'clipboardCheck', roles: ['SUPER_ADMIN'], feature: 'tasks' },
      ],
    },
    {
      heading: 'Business Office',
      items: [
        { label: 'Finance office', href: '/finance', icon: 'wallet', roles: ['SUPER_ADMIN'] },
      ],
    },
    {
      heading: 'Formation',
      items: [
        { label: 'Faith Formation', href: '/faith', icon: 'sparkle', roles: ['SUPER_ADMIN'], faithOnly: true },
      ],
    },
    {
      heading: 'Campus life',
      items: [
        { label: 'Vote', href: '/vote', icon: 'userCheck', feature: 'elections' },
        {
          label: 'Scan station',
          href: '/scan',
          icon: 'scan',
          feature: 'attendance.idScan',
        },
      ],
    },
  ],

  // AGENT-ACADEMIC owns this section ----------------------------------------------
  registrar: [
    {
      items: [
        { label: 'Overview', href: '/registrar', icon: 'grid' },
        { label: 'Students', href: '/registrar/students', icon: 'users' },
        { label: 'Enrollment', href: '/registrar/enrollment', icon: 'clipboardCheck' },
        // Setup and the detail view are reached from here, never given their own
        // nav slots — the same shape `/vote` uses. One entry, two halves.
        { label: 'Admissions', href: '/registrar/admissions', icon: 'clipboard' },
        { label: 'Approvals', href: '/registrar/approvals', icon: 'checkCircle' },
      ],
    },
    {
      heading: 'Academics',
      items: [
        { label: 'Academic Setup', href: '/registrar/academic', icon: 'bookOpen' },
        { label: 'College structure', href: '/registrar/college', icon: 'building' },
        { label: 'My department', href: '/registrar/department', icon: 'graduationCap', roles: ['DEAN'] },
        { label: 'DepEd Reports', href: '/registrar/reports', icon: 'docText' },
        {
          label: 'Scan station',
          href: '/scan',
          icon: 'scan',
          feature: 'attendance.idScan',
        },
      ],
    },
    {
      heading: 'Communication',
      items: [
        { label: 'Announcements', href: '/registrar/announcements', icon: 'megaphone' },
        // Track A (item #11 H2): the authored SMS/email/in-app parent
        // outreach console — compose, delivery log, templates. The API's
        // sender ring (SUPER_ADMIN/CAMPUS_ADMIN/REGISTRAR/ACCOUNTING) gates
        // it; the sidebar shows it to the campus-office roles that land here.
        {
          label: 'Outreach',
          href: '/registrar/outreach',
          icon: 'send',
          roles: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'ACCOUNTING'],
        },
      ],
    },
    {
      heading: 'Campus life',
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot', feature: 'elections' }],
    },
    {
      heading: 'Network',
      items: [{ label: 'Network control center', href: '/admin', icon: 'shield', roles: ['SUPER_ADMIN'] }],
    },
  ],
  faculty: [
    {
      items: [
        { label: 'Overview', href: '/faculty', icon: 'grid' },
        { label: 'Classes', href: '/faculty/classes', icon: 'bookOpen' },
        { label: 'Attendance', href: '/faculty/attendance', icon: 'checkCircle' },
        {
          label: 'Scan station',
          href: '/scan',
          icon: 'scan',
          feature: 'attendance.idScan',
        },
        { label: 'Class record', href: '/faculty/gradebook', icon: 'chartBar' },
        { label: 'Tasks', href: '/faculty/tasks', icon: 'clipboardCheck', feature: 'tasks', roles: ['FACULTY'] },
        { label: 'Students', href: '/faculty/students', icon: 'users' },
        { label: 'Class officers', href: '/faculty/officers', icon: 'userCheck' },
        { label: 'My department', href: '/faculty/department', icon: 'graduationCap' },
      ],
    },
    {
      heading: 'Campus life',
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot', feature: 'elections' }],
    },
    {
      heading: 'Communication',
      items: [{ label: 'Announcements', href: '/faculty/announcements', icon: 'megaphone' }],
    },
    {
      heading: 'Network',
      items: [{ label: 'Network control center', href: '/admin', icon: 'shield', roles: ['SUPER_ADMIN'] }],
    },
  ],

  // AGENT-COMMUNITY owns this section ---------------------------------------------
  student: [
    {
      items: [
        { label: 'Overview', href: '/student', icon: 'grid' },
        { label: 'Schedule', href: '/student/schedule', icon: 'calendar' },
        { label: 'Grades', href: '/student/grades', icon: 'chartBar' },
        { label: 'Attendance', href: '/student/attendance', icon: 'checkCircle' },
        // R1 parity (work plan #6, item #2): the student files excuse letters
        // for themselves — GET/POST /excuses are clamped to the caller's own
        // Student record server-side, so this link cannot widen the read.
        { label: 'Excuse letters', href: '/student/excuse', icon: 'mail' },
        { label: 'Tasks', href: '/student/tasks', icon: 'clipboardCheck', feature: 'tasks' },
      ],
    },
    {
      heading: 'Business Office',
      items: [
        { label: 'Fees & payments', href: '/student/fees', icon: 'creditCard' },
      ],
    },
    {
      heading: 'Formation',
      items: [{ label: 'Faith Formation', href: '/student/faith', icon: 'sparkle', faithOnly: true }],
    },
    {
      heading: 'Campus life',
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot', feature: 'elections' }],
    },
    {
      heading: 'Communication',
      items: [{ label: 'Announcements', href: '/student/announcements', icon: 'megaphone' }],
    },
  ],
  parent: [
    {
      items: [
        { label: 'Overview', href: '/parent', icon: 'grid' },
        { label: 'My children', href: '/parent/children', icon: 'users' },
        // G5/R2 parity (work plan #6, item #4): the statement-of-account desk —
        // one FeeStatement per linked child; the server pins PARENT callers to
        // GuardianStudent-linked children.
        { label: 'Fees', href: '/parent/fees', icon: 'docText' },
        { label: 'Payments', href: '/parent/payments', icon: 'creditCard' },
      ],
    },
    {
      heading: 'Campus life',
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot', feature: 'elections' }],
    },
    {
      heading: 'Communication',
      items: [{ label: 'Announcements', href: '/parent/announcements', icon: 'megaphone' }],
    },
  ],
  finance: [
    {
      items: [
        { label: 'Overview', href: '/finance', icon: 'grid' },
        { label: 'Fee charges', href: '/finance/assessments', icon: 'clipboard' },
        { label: 'Payments', href: '/finance/payments', icon: 'wallet' },
        { label: 'Fee structure', href: '/finance/fees', icon: 'list' },
        // Installment scheme menu (Track B §3, G2) and the discount
        // definitions assessments snapshot at issue time (G3).
        { label: 'Payment plans', href: '/finance/plans', icon: 'calendar' },
        { label: 'Discounts', href: '/finance/discounts', icon: 'banknote' },
      ],
    },
    {
      heading: 'Reporting',
      items: [{ label: 'Collection reports', href: '/finance/reports', icon: 'docText' }],
    },
    {
      heading: 'Campus life',
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot', feature: 'elections' }],
    },
    {
      heading: 'Network',
      items: [{ label: 'Network control center', href: '/admin', icon: 'shield', roles: ['SUPER_ADMIN'] }],
    },
  ],
  faith: [
    {
      items: [
        { label: 'Overview', href: '/faith', icon: 'grid' },
        { label: 'Sacramental Records', href: '/faith/sacraments', icon: 'heart' },
        { label: 'Retreats & Events', href: '/faith/retreats', icon: 'calendar' },
        { label: 'Service Hours', href: '/faith/service', icon: 'clock' },
        { label: 'Reports', href: '/faith/reports', icon: 'docText' },
      ],
    },
    {
      heading: 'Campus life',
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot', feature: 'elections' }],
    },
    {
      heading: 'Network',
      items: [{ label: 'Network control center', href: '/admin', icon: 'shield', roles: ['SUPER_ADMIN'] }],
    },
  ],

  /**
   * The election portal. Deliberately one entry: everything else on the page is
   * reachable from the election itself, and a second nav column would imply
   * structure this subsystem does not have.
   */
  vote: [
    {
      items: [{ label: 'Elections', href: '/vote', icon: 'ballot' }],
    },
  ],
};
