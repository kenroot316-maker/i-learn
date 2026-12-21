import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { NotificationCategory, OutboundChannel } from '@prisma/client';
import {
  assertCanSend,
  AUDIENCE_CAP,
  batchStatus,
  chunk,
  inAppTitle,
  isPlausibleEmail,
  maskRecipient,
  normalizePhPhone,
  OUTREACH_SENDER_ROLES,
  planMessages,
  render,
  SEND_CHUNK,
  smsSegments,
  TEMPLATE_WRITER_ROLES,
  type AudienceStudent,
  type OutreachBatchContent,
} from './outreach.rules';

/**
 * The outreach rules the compose pipeline leans on, as pure functions —
 * ported from the legacy module's outreach.util.ts + planMessages contract
 * with item #11 (H2). No database, no providers: the send loop's honesty
 * (consent-first planning, +63 normalization, masked recipients, the sender
 * matrix) is pinned here before any adapter is allowed near it.
 */

describe('assertCanSend — the sender matrix', () => {
  it('refuses roles outside the sender ring outright', () => {
    for (const role of ['FACULTY', 'PRINCIPAL', 'STUDENT', 'PARENT', 'FFC']) {
      expect(() => assertCanSend(role, NotificationCategory.OPERATIONAL)).toThrow(
        ForbiddenException,
      );
      expect(() => assertCanSend(role, NotificationCategory.OPERATIONAL)).toThrow(
        'Your role cannot send parent outreach.',
      );
    }
  });

  it('refuses AUTOMATED by name — it is the system triggers’ category', () => {
    expect(() => assertCanSend('SUPER_ADMIN', NotificationCategory.AUTOMATED)).toThrow(
      BadRequestException,
    );
  });

  it('restricts EMERGENCY to CAMPUS_ADMIN and SUPER_ADMIN', () => {
    expect(() => assertCanSend('CAMPUS_ADMIN', NotificationCategory.EMERGENCY)).not.toThrow();
    expect(() => assertCanSend('SUPER_ADMIN', NotificationCategory.EMERGENCY)).not.toThrow();
    expect(() => assertCanSend('REGISTRAR', NotificationCategory.EMERGENCY)).toThrow(
      'Only CAMPUS_ADMIN or SUPER_ADMIN may send an EMERGENCY broadcast.',
    );
    expect(() => assertCanSend('ACCOUNTING', NotificationCategory.EMERGENCY)).toThrow(
      ForbiddenException,
    );
  });

  it('restricts REGISTRAR to OPERATIONAL and ANNOUNCEMENT', () => {
    expect(() => assertCanSend('REGISTRAR', NotificationCategory.OPERATIONAL)).not.toThrow();
    expect(() => assertCanSend('REGISTRAR', NotificationCategory.ANNOUNCEMENT)).not.toThrow();
  });

  it('restricts ACCOUNTING (the finance desk) to OPERATIONAL', () => {
    expect(() => assertCanSend('ACCOUNTING', NotificationCategory.OPERATIONAL)).not.toThrow();
    expect(() => assertCanSend('ACCOUNTING', NotificationCategory.ANNOUNCEMENT)).toThrow(
      'The finance officer may send OPERATIONAL only.',
    );
  });

  it('keeps the ring and the writer ring honest', () => {
    expect(OUTREACH_SENDER_ROLES).toEqual([
      'SUPER_ADMIN',
      'CAMPUS_ADMIN',
      'REGISTRAR',
      'ACCOUNTING',
    ]);
    expect(TEMPLATE_WRITER_ROLES).toEqual(['SUPER_ADMIN', 'CAMPUS_ADMIN']);
  });
});

describe('render — {{vars}} with empty-string fallbacks', () => {
  it('renders every provided var', () => {
    expect(render('{{campus}}: {{student}} is due {{amount}}', {
      campus: 'JHS',
      student: 'Ana',
      amount: '₱1,200',
    })).toBe('JHS: Ana is due ₱1,200');
  });

  it('renders a missing var as an EMPTY string — never the raw token', () => {
    expect(render('Dear {{parent}}, re: {{student}}', { student: 'Ana' })).toBe(
      'Dear , re: Ana',
    );
  });

  it('tolerates whitespace inside the braces', () => {
    expect(render('{{ student }} / {{student}}', { student: 'Ana' })).toBe('Ana / Ana');
  });

  it('renders any word token (digit-leading too) — missing vars stay empty', () => {
    // The render contract is the regex, not the template-key convention:
    // every [A-Za-z0-9_]+ token renders, so a digit-leading token in a BODY
    // is an empty string when unset, never the raw token.
    expect(render('{{1bad}} {{good}}', { good: 'ok' })).toBe(' ok');
  });

  it('leaves malformed brace shapes untouched', () => {
    expect(render('{single} {{bad name}}', { })).toBe('{single} {{bad name}}');
  });
});

describe('smsSegments + maskRecipient — the delivery log’s honesty', () => {
  it('counts 160-char segments, minimum one', () => {
    expect(smsSegments('')).toBe(1);
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('a'.repeat(320))).toBe(2);
    expect(smsSegments('a'.repeat(321))).toBe(3);
  });

  it('masks phones keeping the last four digits', () => {
    expect(maskRecipient('+639171234567')).toBe('+639*****4567');
  });

  it('masks emails keeping the first letter and the domain', () => {
    expect(maskRecipient('ana@example.com')).toBe('a***@example.com');
  });

  it('masks unrecognised shapes entirely', () => {
    expect(maskRecipient('short')).toBe('*****');
  });
});

describe('chunk + caps — the serverless-friendly send loop', () => {
  it('chunks rows into SEND_CHUNK groups', () => {
    const rows = Array.from({ length: 57 }, (_, i) => i);
    const groups = chunk(rows, SEND_CHUNK);
    expect(groups.length).toBe(3);
    expect(groups[0].length).toBe(25);
    expect(groups[2].length).toBe(7);
  });

  it('returns an empty list untouched', () => {
    expect(chunk([], 25)).toEqual([]);
  });

  it('pins the audience cap at 300', () => {
    expect(AUDIENCE_CAP).toBe(300);
  });
});

describe('batchStatus — the status machine', () => {
  it('reads PENDING while nothing has settled and rows are queued', () => {
    expect(batchStatus(10, 0, 0, 10)).toBe('PENDING');
  });

  it('reads PARTIAL while some rows are still queued', () => {
    expect(batchStatus(10, 3, 0, 7)).toBe('PARTIAL');
  });

  it('reads COMPLETED once every row settled (including the empty batch)', () => {
    expect(batchStatus(10, 10, 0, 0)).toBe('COMPLETED');
    expect(batchStatus(0, 0, 0, 0)).toBe('COMPLETED');
  });

  it('reads FAILED only when nothing succeeded', () => {
    expect(batchStatus(10, 0, 10, 0)).toBe('FAILED');
    expect(batchStatus(10, 2, 8, 0)).toBe('PARTIAL');
  });
});

describe('inAppTitle — subject or the first 40 chars', () => {
  it('prefers the subject when one exists', () => {
    expect(inAppTitle('Fee reminder', 'a long body that would be truncated')).toBe(
      'Fee reminder',
    );
  });

  it('falls back to the first line, collapsed and truncated at 40', () => {
    const body = 'word '.repeat(20).trim();
    expect(inAppTitle(null, body)).toBe(`${body.slice(0, 40)}…`);
    expect(inAppTitle(null, 'short body')).toBe('short body');
  });

  it('ignores a whitespace-only subject', () => {
    expect(inAppTitle('   ', 'hello')).toBe('hello');
  });
});

describe('normalizePhPhone — one canonical +63 shape', () => {
  it('normalizes the local trunk form', () => {
    expect(normalizePhPhone('09171234567')).toBe('+639171234567');
  });

  it('normalizes the trunk prefix dropped by hand', () => {
    expect(normalizePhPhone('9171234567')).toBe('+639171234567');
  });

  it('normalizes the international form with separators', () => {
    expect(normalizePhPhone('+63 917 123 4567')).toBe('+639171234567');
    expect(normalizePhPhone('639171234567')).toBe('+639171234567');
  });

  it('refuses a foreign + number rather than rewriting it', () => {
    expect(normalizePhPhone('+9171234567')).toBeNull();
    expect(normalizePhPhone('+14155551234')).toBeNull();
  });

  it('refuses shapes that are not PH mobiles', () => {
    expect(normalizePhPhone(null)).toBeNull();
    expect(normalizePhPhone('')).toBeNull();
    expect(normalizePhPhone('0917123456')).toBeNull(); // 10 digits after 0
    expect(normalizePhPhone('08171234567')).toBeNull(); // trunk tail not starting 9
    expect(normalizePhPhone('landline')).toBeNull();
  });
});

describe('isPlausibleEmail — lenient sanity, Person.email is free text', () => {
  it('accepts anything with one @ and no spaces', () => {
    expect(isPlausibleEmail('ana@example.com')).toBe(true);
    expect(isPlausibleEmail('a@b')).toBe(true);
  });

  it('refuses nulls, blanks and double-@ shapes with spaces', () => {
    expect(isPlausibleEmail(null)).toBe(false);
    expect(isPlausibleEmail('')).toBe(false);
    expect(isPlausibleEmail('ana @example.com')).toBe(false);
  });
});

describe('planMessages — consent-first queue planning', () => {
  const content: OutreachBatchContent = {
    subject: 'Fee reminder',
    body: 'Default body',
    smsBody: 'SMS body',
    emailBody: 'Email body',
  };

  const student = (over: Partial<AudienceStudent['guardians'][number]>): AudienceStudent => ({
    studentId: 's1',
    studentName: 'Ana Santos',
    guardians: [
      {
        guardianId: 'g1',
        userId: 'u1',
        phone: '+639171234567',
        email: 'ana@example.com',
        smsConsent: true,
        emailConsent: true,
        ...over,
      },
    ],
  });

  it('plans one row per channel per consented, reachable guardian', () => {
    const plans = planMessages([student({})], [OutboundChannel.SMS, OutboundChannel.EMAIL], content);
    expect(plans.length).toBe(2);
    expect(plans[0]).toMatchObject({ channel: 'SMS', recipient: '+639171234567', body: 'SMS body' });
    expect(plans[1]).toMatchObject({
      channel: 'EMAIL',
      recipient: 'ana@example.com',
      subject: 'Fee reminder',
      body: 'Email body',
    });
  });

  it('skips SMS without consent — a planned row must never leak an opt-out', () => {
    const plans = planMessages([student({ smsConsent: false })], [OutboundChannel.SMS], content);
    expect(plans).toEqual([]);
  });

  it('skips EMAIL without consent', () => {
    const plans = planMessages([student({ emailConsent: false })], [OutboundChannel.EMAIL], content);
    expect(plans).toEqual([]);
  });

  it('skips an unparseable phone instead of guessing — never a wrong number', () => {
    const plans = planMessages([student({ phone: '0917…' })], [OutboundChannel.SMS], content);
    expect(plans).toEqual([]);
  });

  it('normalizes the trunk form at plan time, not send time', () => {
    const plans = planMessages([student({ phone: '09181234567' })], [OutboundChannel.SMS], content);
    expect(plans[0].recipient).toBe('+639181234567');
  });

  it('skips a nonsense email address', () => {
    const plans = planMessages([student({ email: 'not-an-email' })], [OutboundChannel.EMAIL], content);
    expect(plans).toEqual([]);
  });

  it('falls back to the batch body when a channel body is null', () => {
    const plans = planMessages(
      [student({})],
      [OutboundChannel.SMS],
      { subject: null, body: 'Shared body', smsBody: null, emailBody: null },
    );
    expect(plans[0].body).toBe('Shared body');
  });

  it('records the guardian portal login for the in-app fan-out', () => {
    const plans = planMessages([student({ userId: null })], [OutboundChannel.EMAIL], content);
    expect(plans[0].guardianUserId).toBeNull();
  });
});
