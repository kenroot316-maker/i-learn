import { isSuspensionActive, isSuspensionAnnouncement, suspensionBody, suspensionDayOf, suspensionTitle, SUSPENSION_CLOSING_LINE, SUSPENSION_PREFIX } from './suspension.util';

/**
 * The title-prefix convention is the ONLY thing distinguishing a typhoon
 * suspension from an ordinary announcement (schema frozen) — these tests pin
 * the builder, the lenient parser and the Manila-day "active" rule.
 */

const NOON_MANILA = (iso: string) => new Date(`${iso}T04:00:00Z`); // 12:00 PHT

describe('suspensionTitle / suspensionBody — the canonical builder', () => {
  it('builds the recommended human format with the prefix and (Manila) tag', () => {
    expect(suspensionTitle('2026-10-16')).toBe(
      '[SUSPENSION] Classes suspended — Oct 16, 2026 (Manila)',
    );
  });

  it('is deterministic — same day, same title (the duplicate check relies on this)', () => {
    expect(suspensionTitle('2026-11-03')).toBe(suspensionTitle('2026-11-03'));
  });

  it('round-trips through the parser', () => {
    for (const day of ['2026-01-01', '2026-07-15', '2026-12-31', '2027-03-09']) {
      expect(suspensionDayOf({ title: suspensionTitle(day) })).toBe(day);
    }
  });

  it('refuses a non-ISO date and an impossible calendar day', () => {
    expect(() => suspensionTitle('October 16')).toThrow(TypeError);
    expect(() => suspensionTitle('2026-02-30')).toThrow(/real calendar day/);
  });

  it('body = reason + closing line, with an optional level line before it', () => {
    expect(suspensionBody('Flooding along Katipunan Ave.')).toBe(
      `Flooding along Katipunan Ave.\n\n${SUSPENSION_CLOSING_LINE}`,
    );
    expect(suspensionBody('Signal No. 3', ['JHS', 'SHS'])).toBe(
      `Signal No. 3\n\nApplies to: JHS, SHS.\n\n${SUSPENSION_CLOSING_LINE}`,
    );
  });
});

describe('isSuspensionAnnouncement — the prefix gate', () => {
  it('accepts the exact prefix', () => {
    expect(isSuspensionAnnouncement({ title: suspensionTitle('2026-10-16') })).toBe(true);
    expect(isSuspensionAnnouncement({ title: '[SUSPENSION] hand typed today' })).toBe(true);
  });

  it('rejects look-alikes and ordinary titles', () => {
    expect(isSuspensionAnnouncement({ title: '[SUSPENSION]no space' })).toBe(false);
    expect(isSuspensionAnnouncement({ title: '[suspension] lowercase prefix' })).toBe(false);
    expect(isSuspensionAnnouncement({ title: 'SUSPENSION: no brackets' })).toBe(false);
    expect(isSuspensionAnnouncement({ title: 'First Quarter Examinations' })).toBe(false);
    expect(isSuspensionAnnouncement({ title: '' })).toBe(false);
    expect(isSuspensionAnnouncement(null)).toBe(false);
  });
});

describe('suspensionDayOf — the lenient parser', () => {
  it('parses the canonical human format at its deterministic spot', () => {
    expect(suspensionDayOf({ title: '[SUSPENSION] Classes suspended — Oct 16, 2026 (Manila)' })).toBe(
      '2026-10-16',
    );
  });

  it('accepts full month names, lowercase, ordinals and a missing comma', () => {
    expect(suspensionDayOf({ title: '[SUSPENSION] classes off — October 16th 2026' })).toBe(
      '2026-10-16',
    );
    expect(suspensionDayOf({ title: '[SUSPENSION] no classes — september 30, 2026 (Manila)' })).toBe(
      '2026-09-30',
    );
    expect(suspensionDayOf({ title: '[SUSPENSION] Sept 8, 2026 habagat flooding' })).toBe(
      '2026-09-08',
    );
  });

  it('prefers an ISO day anywhere in the title', () => {
    expect(suspensionDayOf({ title: '[SUSPENSION] Classes suspended (2026-10-16)' })).toBe(
      '2026-10-16',
    );
  });

  it('rejects impossible dates instead of guessing', () => {
    expect(suspensionDayOf({ title: '[SUSPENSION] Classes suspended — Oct 45, 2026 (Manila)' })).toBeNull();
    expect(suspensionDayOf({ title: '[SUSPENSION] Classes suspended — Feb 30, 2026 (Manila)' })).toBeNull();
    expect(suspensionDayOf({ title: '[SUSPENSION] Classes suspended — Smarch 3, 2026' })).toBeNull();
  });

  it('returns null when there is no date or no prefix', () => {
    expect(suspensionDayOf({ title: '[SUSPENSION] Classes are suspended until further notice' })).toBeNull();
    expect(suspensionDayOf({ title: 'Classes suspended tomorrow — Oct 16, 2026' })).toBeNull();
    expect(suspensionDayOf(null)).toBeNull();
  });
});

describe('isSuspensionActive — the Manila-day window', () => {
  it('is active through the whole Manila day it covers (04:00Z = noon PHT)', () => {
    expect(
      isSuspensionActive({ title: suspensionTitle('2026-10-16') }, NOON_MANILA('2026-10-16')),
    ).toBe(true);
  });

  it('is active in advance — the evening-before typhoon announcement', () => {
    // Posted 2026-10-15 for 2026-10-16.
    expect(
      isSuspensionActive({ title: suspensionTitle('2026-10-16') }, NOON_MANILA('2026-10-15')),
    ).toBe(true);
  });

  it('is no longer active the next Manila day (classes resumed)', () => {
    expect(
      isSuspensionActive({ title: suspensionTitle('2026-10-16') }, NOON_MANILA('2026-10-17')),
    ).toBe(false);
  });

  it('rolls over at Manila midnight (16:00Z), not the server clock', () => {
    const title = { title: suspensionTitle('2026-10-16') };
    expect(isSuspensionActive(title, new Date('2026-10-16T15:59:59Z'))).toBe(true);
    expect(isSuspensionActive(title, new Date('2026-10-16T16:00:00Z'))).toBe(false); // now Oct 17 in Manila
  });

  it('never banners an unparseable or non-suspension title', () => {
    expect(isSuspensionActive({ title: '[SUSPENSION] until further notice' }, new Date())).toBe(false);
    expect(isSuspensionActive({ title: 'Fire drill — Oct 16, 2026' }, NOON_MANILA('2026-10-16'))).toBe(false);
  });

  it('is campus-blind on purpose — scoping is the query layer’s job', () => {
    // The same title is active whether the row is campus-scoped or network-wide;
    // the controller decides which campuses may see it (RLS), the helper only
    // decides "is the day current".
    expect(
      isSuspensionActive({ title: suspensionTitle('2026-10-16') }, NOON_MANILA('2026-10-16')),
    ).toBe(true);
  });
});

describe('SUSPENSION_PREFIX / closing line contract', () => {
  it('keeps the literal prefix exactly as documented', () => {
    expect(SUSPENSION_PREFIX).toBe('[SUSPENSION] ');
  });

  it('closing line never claims a delivery channel (no SMS/email wording)', () => {
    expect(SUSPENSION_CLOSING_LINE).toContain('Posted via AASS');
    expect(/sms|text message|email/i.test(SUSPENSION_CLOSING_LINE)).toBe(false);
  });
});
