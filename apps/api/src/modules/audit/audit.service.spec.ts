import { compareAuditRows } from './audit.service';

describe('audit feed ordering', () => {
  it('sorts newest entries first', () => {
    const older = { id: 'z-old', createdAt: new Date('2026-11-20T10:00:00.000Z') };
    const newer = { id: 'a-new', createdAt: new Date('2026-11-20T11:00:00.000Z') };

    expect([older, newer].sort(compareAuditRows)).toEqual([newer, older]);
  });

  it('uses descending id as a stable tie-breaker for equal timestamps', () => {
    const timestamp = new Date('2026-11-20T11:00:00.000Z');
    const first = { id: 'audit_a', createdAt: timestamp };
    const second = { id: 'audit_z', createdAt: timestamp };

    expect([first, second].sort(compareAuditRows)).toEqual([second, first]);
    expect([second, first].sort(compareAuditRows)).toEqual([second, first]);
  });
});
