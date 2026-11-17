import { dayOf, isoDay, manilaDayOf, manilaDayWindow, manilaMonthWindow, today } from './academic.util';

/**
 * The Manila-calendar half of the date helpers. These are the assertions that
 * keep attendance sessions, scan judging, finance day buckets and the portal
 * attendance month on the PHILIPPINE calendar day — a UTC host (Vercel, this
 * sandbox) between 16:00–24:00 UTC is already Manila 00:00–08:00 of the NEXT
 * day, and before the manilaDayOf fix `today()` named the host's day there.
 */

describe('manilaDayOf — instant → Manila calendar day', () => {
  it('maps 2026-01-15T20:30Z to Manila 2026-01-16 (04:30 PHT)', () => {
    expect(isoDay(manilaDayOf(new Date('2026-01-15T20:30:00Z')))).toBe('2026-01-16');
  });

  it('maps 2026-01-15T15:59Z to Manila 2026-01-15 (23:59 PHT)', () => {
    expect(isoDay(manilaDayOf(new Date('2026-01-15T15:59:00Z')))).toBe('2026-01-15');
  });

  it('rolls over exactly at Manila midnight (16:00Z)', () => {
    expect(isoDay(manilaDayOf(new Date('2026-01-15T15:59:59.999Z')))).toBe('2026-01-15');
    expect(isoDay(manilaDayOf(new Date('2026-01-15T16:00:00.000Z')))).toBe('2026-01-16');
  });

  it('crosses the year boundary on the Manila clock', () => {
    // 2026-12-31T17:00Z == Manila 2027-01-01 01:00.
    expect(isoDay(manilaDayOf(new Date('2026-12-31T17:00:00Z')))).toBe('2027-01-01');
  });

  it('returns a date-only value pinned to UTC midnight (the @db.Date convention)', () => {
    expect(manilaDayOf(new Date('2026-01-15T20:30:00Z')).toISOString()).toBe(
      '2026-01-16T00:00:00.000Z',
    );
  });

  it('agrees with Intl.DateTimeFormat in Asia/Manila across a day', () => {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });
    for (const hour of [0, 5, 7, 8, 9, 12, 15, 16, 20, 23]) {
      const instant = new Date(Date.UTC(2026, 2, 14, hour, 17));
      expect(isoDay(manilaDayOf(instant))).toBe(fmt.format(instant));
    }
  });
});

describe('today() — the server-clock-independent "school day"', () => {
  afterEach(() => jest.useRealTimers());

  it('returns the Manila day when the host clock is at 20:30Z (Manila 04:30 next day)', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-15T20:30:00Z'));
    expect(isoDay(today())).toBe('2026-01-16');
  });

  it('returns the Manila day when the host clock is at 15:59Z (Manila 23:59)', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-15T15:59:00Z'));
    expect(isoDay(today())).toBe('2026-01-15');
  });

  it('never drifts with the host timezone (same answer at any TZ offset)', () => {
    const realTz = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-15T20:30:00Z'));
      expect(isoDay(today())).toBe('2026-01-16');
    } finally {
      process.env.TZ = realTz;
      jest.useRealTimers();
    }
  });
});

describe('manilaDayWindow — the real instants of a Manila day', () => {
  const D16 = dayOf('2026-01-16');

  it('runs from 16:00Z the day before to 16:00Z of the day itself', () => {
    const { start, end } = manilaDayWindow(D16);
    expect(start.toISOString()).toBe('2026-01-15T16:00:00.000Z');
    expect(end.toISOString()).toBe('2026-01-16T16:00:00.000Z');
  });

  it('contains early-morning and late-evening Manila instants of that day', () => {
    const { start, end } = manilaDayWindow(D16);
    // Manila 2026-01-16 07:30 == 2026-01-15T23:30Z (a gate scan before class).
    expect(new Date('2026-01-15T23:30:00Z') >= start).toBe(true);
    // Manila 2026-01-16 23:59 == 2026-01-16T15:59Z.
    expect(new Date('2026-01-16T15:59:00Z') < end).toBe(true);
    // Manila 2026-01-17 00:00 == 2026-01-16T16:00Z — the NEXT day.
    expect(new Date('2026-01-16T16:00:00Z') < end).toBe(false);
  });
});

describe('manilaMonthWindow — the real instants of a Manila month', () => {
  it('bounds January 2026 from Manila midnight on the 1st', () => {
    const { start, end } = manilaMonthWindow(dayOf('2026-01-16'));
    expect(start.toISOString()).toBe('2025-12-31T16:00:00.000Z');
    expect(end.toISOString()).toBe('2026-01-31T16:00:00.000Z');
  });

  it('keeps a payment in the month its Manila day falls in', () => {
    const { start, end } = manilaMonthWindow(dayOf('2026-01-16'));
    // Manila 2026-01-01 00:30 == 2025-12-31T16:30Z — January, not December.
    expect(new Date('2025-12-31T16:30:00Z') >= start).toBe(true);
    // Manila 2026-02-01 00:30 == 2026-01-31T16:30Z — February, not January.
    expect(new Date('2026-01-31T16:30:00Z') < end).toBe(false);
  });
});
