import {
  findScheduleConflicts,
  invalidScheduleEntries,
} from './academic.schedule-conflicts';
import { ScheduleEntry } from './academic.util';

const entry = (day: string, start: string, end: string, room: string | null = null): ScheduleEntry => ({
  day,
  start,
  end,
  room,
});

const load = (overrides: Partial<Parameters<typeof findScheduleConflicts>[1][number]>) => ({
  id: 'load-1',
  subjectCode: 'MAT-G7',
  sectionId: 'sec-1',
  sectionName: '7 - Amethyst',
  facultyId: 'f-1',
  facultyName: 'Ms. Cruz',
  schedule: [entry('MTH', '07:30', '08:30', 'Rm 201')],
  ...overrides,
});

const candidate = {
  sectionId: 'sec-2',
  facultyId: 'f-2',
  schedule: [entry('M', '08:00', '09:00', 'Rm 202')],
};

describe('invalidScheduleEntries', () => {
  it('rejects malformed clocks and inverted ranges', () => {
    expect(
      invalidScheduleEntries([
        entry('M', '25:00', '26:00'),
        entry('M', '09:00', '08:00'),
        entry('M', '08:00', '08:00'),
        entry('XYZ', '08:00', '09:00'),
      ]),
    ).toHaveLength(4);
    expect(invalidScheduleEntries([entry('MWF', '07:30', '08:30')])).toHaveLength(0);
  });
});

describe('findScheduleConflicts', () => {
  it('flags faculty overlap across compound day codes', () => {
    const conflicts = findScheduleConflicts(
      { ...candidate, facultyId: 'f-1' },
      [load({})], // MTH 07:30-08:30 vs M 08:00-09:00 — Monday overlaps
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].kind).toBe('faculty');
    expect(conflicts[0].message).toContain('already has MAT-G7 for 7 - Amethyst');
  });

  it('does not flag disjoint days or disjoint times', () => {
    expect(
      findScheduleConflicts({ ...candidate, facultyId: 'f-1' }, [
        load({ schedule: [entry('TF', '07:30', '08:30')] }),
      ]),
    ).toHaveLength(0);
    expect(
      findScheduleConflicts({ ...candidate, facultyId: 'f-1' }, [
        load({ schedule: [entry('M', '09:00', '10:00')] }),
      ]),
    ).toHaveLength(0);
  });

  it('flags same-section overlap even with a different teacher', () => {
    const conflicts = findScheduleConflicts(
      { ...candidate, sectionId: 'sec-1', facultyId: 'f-2' },
      [load({ sectionId: 'sec-1', sectionName: '7 - Amethyst' })],
    );
    expect(conflicts.filter((c) => c.kind === 'section')).toHaveLength(1);
  });

  it('flags room double-booking case-insensitively', () => {
    const conflicts = findScheduleConflicts(
      { ...candidate, schedule: [entry('M', '08:00', '09:00', 'rm 201')] },
      [load({})],
    );
    expect(conflicts.filter((c) => c.kind === 'room')).toHaveLength(1);
  });

  it('emits one conflict per kind per clashing load', () => {
    const conflicts = findScheduleConflicts(
      { ...candidate, sectionId: 'sec-1', facultyId: 'f-1', schedule: [entry('M', '08:00', '09:00', 'Rm 201')] },
      [load({})],
    );
    const kinds = conflicts.map((c) => c.kind).sort();
    expect(kinds).toEqual(['faculty', 'room', 'section']);
  });

  it('skips room conflict when rooms differ', () => {
    const conflicts = findScheduleConflicts(
      { ...candidate, sectionId: 'sec-1', facultyId: 'f-1' },
      [load({})],
    );
    expect(conflicts.map((c) => c.kind).sort()).toEqual(['faculty', 'section']);
  });
});
