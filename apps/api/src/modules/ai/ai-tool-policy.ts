import { Role } from '@prisma/client';

/**
 * Deliberately small initial allowlist for the AI integration.
 *
 * This is only a tool-level gate. Every tool must ALSO call the existing
 * domain service, which enforces the caller's resource, relationship,
 * campus, academic-level, and feature-flag permissions.
 */
export type AiReadOnlyTool = 'who_am_i' | 'announcements_list';

const ROLE_TOOL_ALLOWLIST = {
  [Role.SUPER_ADMIN]: ['who_am_i', 'announcements_list'],
  [Role.CAMPUS_ADMIN]: ['who_am_i', 'announcements_list'],
  [Role.REGISTRAR]: ['who_am_i', 'announcements_list'],
  [Role.PRINCIPAL]: ['who_am_i', 'announcements_list'],
  [Role.DEAN]: ['who_am_i', 'announcements_list'],
  [Role.FACULTY]: ['who_am_i', 'announcements_list'],
  [Role.STUDENT]: ['who_am_i', 'announcements_list'],
  [Role.PARENT]: ['who_am_i', 'announcements_list'],
  [Role.ACCOUNTING]: ['who_am_i', 'announcements_list'],
  [Role.FFC]: ['who_am_i', 'announcements_list'],
  [Role.HR_OFFICER]: ['who_am_i', 'announcements_list'],
} as const satisfies Record<Role, readonly AiReadOnlyTool[]>;

/**
 * Fail-closed tool allowlist. Unknown roles and unknown/future tools are denied.
 * Do not add a data-domain tool here until its existing API authorization and
 * response-field minimization have been reviewed.
 */
export function canUseAiReadOnlyTool(role: string, toolName: string): boolean {
  if (!Object.values(Role).includes(role as Role)) return false;
  const allowed = ROLE_TOOL_ALLOWLIST[role as Role] as readonly string[];
  return allowed.includes(toolName);
}

export function allowedAiReadOnlyTools(role: string): AiReadOnlyTool[] {
  if (!Object.values(Role).includes(role as Role)) return [];
  return [...ROLE_TOOL_ALLOWLIST[role as Role]];
}
