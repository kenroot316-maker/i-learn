import { AttendanceStatus, ScanKind } from '@prisma/client';
import { dayOf, instantAt, clockInManila, minutesOfDay } from '../academic/academic.util';
import { dedupKeyFor, judgeScan, windowFor } from './attendance-scan.util';

/**
 * The scan algorithm's decision half. These are the assertions that keep a
 * mark honest — an eight-hour window error or a grace period applied to the
 * wrong side of the bell would both look perfectly fine on screen.
 */

// 2026-10-13 is a Tuesday.
const TUESDAY = dayOf('2026-10-13');
const MONDAY = dayOf('2026-10-12');

describe('instantAt — the Manila conversion', () => {
  it('places 07:30 Manila on the previous UTC day', () => {
    // Manila 2026-10-13 07:30 == 2026-10-12T23:30Z. Getting this wrong is the
    // eight-hour bug the helper exists to prevent.
    expect(instantAt(TUESDAY, '07:30')!.toISOString()).toBe('2026-10-12T23:30:00.000Z');
  });

  it('places midnight Manila at 16:00Z the day before', () => {
    expect(instantAt(TUESDAY, '00:00')!.toISOString()).toBe('2026-10-12T16:00:00.000Z');
  });

  it('accepts a single-digit hour and rejects nonsense', () => {
    expect(instantAt(TUESDAY, '7:30')!.toISOString()).toBe('2026-10-12T23:30:00.000Z');
    expect(instantAt(TUESDAY, '25:00')).toBeNull();
    expect(instantAt(TUESDAY, '07:99')).toBeNull();
    expect(instantAt(TUESDAY, 'morning')).toBeNull();
  });

  it('round-trips through clockInManila', () => {
    expect(clockInManila(instantAt(TUESDAY, '13:45')!)).toBe('13:45');
  });

  it('reads minutes past midnight', () => {
    expect(minutesOfDay('07:30')).toBe(450);
    expect(minutesOfDay('00:00')).toBe(0);
    expect(minutesOfDay('23:59')).toBe(1439);
    expect(minutesOfDay('7:05')).toBe(425);
  });
});

describe('windowFor — the class window comes from the timetable', () => {
  const schedule = [
    { day: 'MTH', start: '07:30', end: '08:30', room: 'Rm 201' },
    { day: 'TF', start: '09:00', end: '10:00', room: null },
  ];

  it('uses only the rows meeting on that weekday', () => {
    // 2026-10-12 is a Monday ('M') so it meets the 'MTH' row at 07:30 Manila;
    // 2026-10-13 is a Tuesday ('T') so it meets the 'TF' row at 09:00 instead.
    // Note the UTC dates: 07:30 Manila is 23:30Z the day BEFORE (it falls before
    // the offset rollover), while 09:00 Manila is 01:00Z the same UTC day. Both
    // are the same rule — this is exactly the shift instantAt() exists to apply.
    const monday = windowFor(MONDAY, schedule);
    const tuesday = windowFor(TUESDAY, schedule);
    expect(monday.startsAt!.toISOString()).toBe('2026-10-11T23:30:00.000Z');
    expect(monday.endsAt!.toISOString()).toBe('2026-10-12T00:30:00.000Z');
    expect(tuesday.startsAt!.toISOString()).toBe('2026-10-13T01:00:00.000Z');
    expect(tuesday.endsAt!.toISOString()).toBe('2026-10-13T02:00:00.000Z');
  });

  it('returns nulls when nothing meets that day', () => {
    // Wednesday is in neither MTH nor TF.
    const wednesday = dayOf('2026-10-14');
    expect(windowFor(wednesday, schedule)).toEqual({ startsAt: null, endsAt: null });
  });

  it('spans the earliest start and latest end of a multi-meeting day', () => {
    const twice = [
      { day: 'T', start: '07:30', end: '08:30', room: null },
      { day: 'T', start: '13:00', end: '14:00', room: null },
    ];
    const window = windowFor(TUESDAY, twice);
    expect(window.startsAt!.toISOString()).toBe('2026-10-12T23:30:00.000Z');
    expect(window.endsAt!.toISOString()).toBe('2026-10-13T06:00:00.000Z');
  });

  it('ignores an unparseable entry rather than defaulting to a wrong window', () => {
    const broken = [{ day: 'T', start: 'soon', end: 'later', room: null }];
    expect(windowFor(TUESDAY, broken)).toEqual({ startsAt: null, endsAt: null });
  });
});

describe('judgeScan — before, at, and after the bell', () => {
  const window = {
    startsAt: instantAt(TUESDAY, '07:30')!,
    endsAt: instantAt(TUESDAY, '08:30')!,
  };

  it('is PRESENT inside the grace period', () => {
    const onTime = new Date(window.startsAt.getTime() + 10 * 60_000);
    expect(judgeScan(onTime, window, { graceMinutes: 15 })).toEqual({
      status: AttendanceStatus.PRESENT,
      minutesLate: 0,
      tooEarly: false,
    });
  });

  it('is LATE just past the grace period, by whole minutes', () => {
    const late = new Date(window.startsAt.getTime() + 16.4 * 60_000);
    const verdict = judgeScan(late, window, { graceMinutes: 15 });
    expect(verdict.status).toBe(AttendanceStatus.LATE);
    expect(verdict.minutesLate).toBe(16);
    expect(verdict.tooEarly).toBe(false);
  });

  it('is PRESENT when early but within the early window', () => {
    const early = new Date(window.startsAt.getTime() - 30 * 60_000);
    expect(judgeScan(early, window, { earlyMinutes: 60 }).tooEarly).toBe(false);
    expect(judgeScan(early, window, { earlyMinutes: 60 }).status).toBe(AttendanceStatus.PRESENT);
  });

  it('refuses a scan far before the bell', () => {
    const absurd = new Date(window.startsAt.getTime() - 4 * 60 * 60_000);
    const verdict = judgeScan(absurd, window, { earlyMinutes: 60 });
    expect(verdict.tooEarly).toBe(true);
    expect(verdict.minutesLate).toBeNull();
  });

  it('still marks LATE after the class has ended — an arrival is an arrival', () => {
    const after = new Date(window.endsAt.getTime() + 20 * 60_000);
    const verdict = judgeScan(after, window, { graceMinutes: 15 });
    expect(verdict.status).toBe(AttendanceStatus.LATE);
    expect(verdict.minutesLate).toBe(80); // 07:30 → 08:50
  });

  it('is PRESENT with no lateness when there is no window to judge against', () => {
    expect(judgeScan(new Date(), { startsAt: null, endsAt: null })).toEqual({
      status: AttendanceStatus.PRESENT,
      minutesLate: null,
      tooEarly: false,
    });
  });

  it('honours a zero grace period exactly at the bell', () => {
    expect(judgeScan(window.startsAt, window, { graceMinutes: 0 }).status).toBe(
      AttendanceStatus.PRESENT,
    );
    expect(
      judgeScan(new Date(window.startsAt.getTime() + 60_000), window, { graceMinutes: 0 }).status,
    ).toBe(AttendanceStatus.LATE);
  });
});

describe('dedupKeyFor — two scans of one event share a key', () => {
  it('is stable for the same event', () => {
    expect(dedupKeyFor('sess1', 'stu1', ScanKind.IN)).toBe(
      dedupKeyFor('sess1', 'stu1', ScanKind.IN),
    );
  });

  it('separates IN from OUT, so a learner can both arrive and leave', () => {
    expect(dedupKeyFor('sess1', 'stu1', ScanKind.IN)).not.toBe(
      dedupKeyFor('sess1', 'stu1', ScanKind.OUT),
    );
  });

  it('separates two people in one session', () => {
    expect(dedupKeyFor('sess1', 'stu1', ScanKind.IN)).not.toBe(
      dedupKeyFor('sess1', 'stu2', ScanKind.IN),
    );
  });

  it('scopes sessionless gate scans to a Manila calendar date', () => {
    expect(dedupKeyFor(null, 'staff1', ScanKind.IN, '2026-11-20')).toBe(
      'gate:2026-11-20:staff1:IN',
    );
    expect(dedupKeyFor(null, 'staff1', ScanKind.IN, '2026-11-20')).toBe(
      dedupKeyFor(null, 'staff1', ScanKind.IN, '2026-11-20'),
    );
    expect(dedupKeyFor(null, 'staff1', ScanKind.IN, '2026-11-20')).not.toBe(
      dedupKeyFor(null, 'staff1', ScanKind.IN, '2026-11-21'),
    );
    expect(dedupKeyFor(null, 'staff1', ScanKind.IN, '2026-11-20')).not.toContain('null');
  });
});
