import { Role } from '@prisma/client';
import { allowedAiReadOnlyTools, canUseAiReadOnlyTool } from './ai-tool-policy';

describe('i-learn AI read-only tool policy', () => {
  const allRoles = [
    Role.SUPER_ADMIN,
    Role.CAMPUS_ADMIN,
    Role.REGISTRAR,
    Role.PRINCIPAL,
    Role.DEAN,
    Role.FACULTY,
    Role.STUDENT,
    Role.PARENT,
    Role.ACCOUNTING,
    Role.FFC,
    Role.HR_OFFICER,
  ];

  it('allows only the two reviewed read-only starter tools for each canonical role', () => {
    for (const role of allRoles) {
      expect(allowedAiReadOnlyTools(role)).toEqual(['who_am_i', 'announcements_list']);
      expect(canUseAiReadOnlyTool(role, 'who_am_i')).toBe(true);
      expect(canUseAiReadOnlyTool(role, 'announcements_list')).toBe(true);
    }
  });

  it('denies unknown roles and unreviewed tools by default', () => {
    expect(allowedAiReadOnlyTools('UNKNOWN_ROLE')).toEqual([]);
    expect(canUseAiReadOnlyTool('UNKNOWN_ROLE', 'who_am_i')).toBe(false);
    expect(canUseAiReadOnlyTool(Role.STUDENT, 'students_export')).toBe(false);
    expect(canUseAiReadOnlyTool(Role.FACULTY, 'grade_update')).toBe(false);
    expect(canUseAiReadOnlyTool(Role.ACCOUNTING, 'payment_create')).toBe(false);
  });
});
