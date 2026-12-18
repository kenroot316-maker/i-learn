import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { NotificationCategory, OutboundChannel } from '@prisma/client';

/**
 * Pure helpers for the outbound outreach layer (Track A, item #11 H2) — no
 * Prisma, no provider I/O, so every rule here is unit-testable in isolation
 * (the same split attendance-scan.util.ts uses for scan decisions, and the
 * same rules-as-pure-functions pattern tenancy.rules.ts and the finance
 * installment engine already established in this repo).
 *
 * Ported from the legacy module's outreach.util.ts + the service's
 * module-level helpers, with the wire contracts kept byte-equal.
 */

/** Roles allowed to read the outreach console and compose/send batches at all.
 *
 * NOTE ON NAMING: the research spec's "FINANCE_OFFICER" is this system's
 * ACCOUNTING role — the finance desk (payments, assessments) is operated by
 * Accounting/Cashier per the 11 canonical roles, so the ring and the matrix
 * below use ACCOUNTING. */
export const OUTREACH_SENDER_ROLES: readonly string[] = [
  'SUPER_ADMIN',
  'CAMPUS_ADMIN',
  'REGISTRAR',
  'ACCOUNTING',
];

/** Who may write templates: the approver-of-record roles only. Everyone else
 *  in the sender ring reads them and composes with custom bodies. */
export const TEMPLATE_WRITER_ROLES: readonly string[] = ['SUPER_ADMIN', 'CAMPUS_ADMIN'];

/** Who may flip a guardian's consent flags on the staff side. */
export const CONSENT_WRITER_ROLES: readonly string[] = [
  'SUPER_ADMIN',
  'CAMPUS_ADMIN',
  'REGISTRAR',
];

/**
 * Who may send which category — mirrors real-school practice: the registrar
 * runs operations and announcements, finance runs fee campaigns, and
 * EMERGENCY belongs to the principal's office, never the desks. AUTOMATED is
 * reserved for the system's own triggers and is never authored. Throws the
 * same status codes a controller guard would (400/403).
 */
export function assertCanSend(role: string, category: NotificationCategory): void {
  if (!OUTREACH_SENDER_ROLES.includes(role)) {
    throw new ForbiddenException('Your role cannot send parent outreach.');
  }
  if (category === NotificationCategory.AUTOMATED) {
    throw new BadRequestException(
      'AUTOMATED is reserved for system triggers (absence alerts, enrollment status).',
    );
  }
  if (category === NotificationCategory.EMERGENCY) {
    if (role !== 'CAMPUS_ADMIN' && role !== 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'Only CAMPUS_ADMIN or SUPER_ADMIN may send an EMERGENCY broadcast.',
      );
    }
    return;
  }
  if (role === 'REGISTRAR' && category !== 'OPERATIONAL' && category !== 'ANNOUNCEMENT') {
    throw new ForbiddenException('The registrar may send OPERATIONAL or ANNOUNCEMENT only.');
  }
  // The finance desk (ACCOUNTING — the research spec's "FINANCE_OFFICER")
  // runs fee reminders and nothing else.
  if (role === 'ACCOUNTING' && category !== 'OPERATIONAL') {
    throw new ForbiddenException('The finance officer may send OPERATIONAL only.');
  }
}

/**
 * Replace {{key}} tokens with vars. A missing var renders as an EMPTY string,
 * never the raw token — a template edit must not leak placeholders to parents.
 */
export function render(body: string, vars: Record<string, string> = {}): string {
  return body.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, key: string) => vars[key] ?? '');
}

/**
 * GSM-7 SMS segments: one segment carries 160 characters; longer bodies are
 * billed (and delivered) in 153-char concatenated chunks, but the headline
 * number schools watch is length/160 — reported per template and per message
 * row.
 */
export function smsSegments(body: string): number {
  return Math.max(1, Math.ceil(body.length / 160));
}

/**
 * Mask a recipient for API responses — the delivery log is accountability
 * data, not a contact list (house rule: staff may read WHO was messaged, not
 * scrape addresses from it).
 *   phone: +639171234567 → +639*****4567 (keep last 4)
 *   email: ana@example.com → a***@example.com (keep first letter + domain)
 */
export function maskRecipient(recipient: string): string {
  const at = recipient.indexOf('@');
  if (at > 0) {
    const local = recipient.slice(0, at);
    const domain = recipient.slice(at);
    return `${local.slice(0, 1)}***${domain}`;
  }
  if (recipient.startsWith('+') && recipient.length > 8) {
    return `${recipient.slice(0, 4)}${'*'.repeat(recipient.length - 8)}${recipient.slice(-4)}`;
  }
  return '*'.repeat(recipient.length);
}

/** Audience cap per batch (serverless-friendly). */
export const AUDIENCE_CAP = 300;

/** Send chunk size — small enough for Promise.allSettled to stay polite. */
export const SEND_CHUNK = 25;

export function chunk<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
}

/**
 * PENDING while queued rows remain and nothing has settled yet; PARTIAL while
 * some rows are still QUEUED (an interrupted send); otherwise the terminal
 * trio. Still exported for the service — the batch status machine is
 * service-owned and a String column, so a new state never needs a migration.
 */
export function batchStatus(total: number, sent: number, failed: number, stillQueued = 0): string {
  if (stillQueued > 0) return sent === 0 && failed === 0 ? 'PENDING' : 'PARTIAL';
  if (total === 0 || failed === 0) return 'COMPLETED';
  if (sent === 0) return 'FAILED';
  return 'PARTIAL';
}

/** The wire title for an in-app outreach row: subject, or the first 40 chars. */
export function inAppTitle(subject: string | null, body: string): string {
  if (subject && subject.trim() !== '') return subject;
  const firstLine = body.trim().replace(/\s+/g, ' ');
  return firstLine.length > 40 ? `${firstLine.slice(0, 40)}…` : firstLine;
}

/** Lenient email sanity check — Person.email is free text in the wild. */
export function isPlausibleEmail(value: string | null | undefined): value is string {
  return !!value && /^[^\s@]+@[^\s@]+$/.test(value.trim());
}

/**
 * PH mobile normalization for outbound SMS.
 *
 * Philippine mobile numbers are +63 followed by a 10-digit number starting
 * with 9 (e.g. +639171234567). Real families type them every which way —
 * 0917…, 917…, 63 917…, with spaces/dashes — and a provider rejects anything
 * that is not one canonical shape, so every SMS recipient passes through
 * here before it reaches an adapter.
 */
export function normalizePhPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D+/g, '');
  if (!digits) return null;

  let rest: string | null = null;
  if (digits.startsWith('63') && digits.length === 12 && digits[2] === '9') {
    // 63 + 9XXXXXXXXX — already international ('639…' means 63 then a 9-tail).
    rest = digits.slice(2);
  } else if (digits.startsWith('09') && digits.length === 11) {
    // 09XXXXXXXXX — the local trunk form.
    rest = digits.slice(1);
  } else if (digits.startsWith('9') && digits.length === 10) {
    // 9XXXXXXXXX — the trunk prefix dropped by hand.
    rest = digits;
  }

  // A 10-digit tail starting with 9 is the whole PH mobile alphabet; a '+' the
  // caller typed must belong to the 63 country code (a '+917…' is somebody's
  // Indian number, not a local one we may rewrite).
  if (!rest || !/^9\d{9}$/.test(rest)) return null;
  if (hasPlus && !digits.startsWith('63')) return null;
  // `rest` already starts with 9 — the canonical form is 63 + that tail.
  return `+63${rest}`;
}

/* ------------------------------- planning --------------------------------- */

/** One guardian of an audience student, with the contact + consent snapshot. */
export interface AudienceGuardian {
  guardianId: string;
  /** The guardian's parent-portal login, when one exists (in-app fan-out). */
  userId: string | null;
  phone: string | null;
  email: string | null;
  smsConsent: boolean;
  emailConsent: boolean;
}

/** One student the batch is for, with their deduped guardians. */
export interface AudienceStudent {
  studentId: string;
  studentName: string;
  guardians: AudienceGuardian[];
}

/** The audience filter the compose screen sends. Absent keys are ignored. */
export interface AudienceFilter {
  gradeLevel?: string | null;
  sectionId?: string | null;
  studentIds?: string[] | null;
}

/** Per-channel body resolution for one batch. */
export interface OutreachBatchContent {
  subject: string | null;
  body: string;
  smsBody: string | null;
  emailBody: string | null;
}

/** One OutboundMessage row about to be queued. */
export interface MessagePlan {
  studentId: string;
  studentName: string;
  guardianId: string;
  guardianUserId: string | null;
  channel: OutboundChannel;
  recipient: string;
  subject: string | null;
  body: string;
}

/**
 * Queue plan: one row per student × channel × guardian that is REACHABLE —
 * the right consent flag set AND a usable contact (SMS numbers are
 * normalized to +63; an unparseable number is skipped, never guessed).
 */
export function planMessages(
  audience: AudienceStudent[],
  channels: OutboundChannel[],
  content: OutreachBatchContent,
): MessagePlan[] {
  const plans: MessagePlan[] = [];
  const wantsSms = channels.includes(OutboundChannel.SMS);
  const wantsEmail = channels.includes(OutboundChannel.EMAIL);
  for (const student of audience) {
    for (const guardian of student.guardians) {
      if (wantsSms && guardian.smsConsent) {
        const phone = normalizePhPhone(guardian.phone);
        if (phone) {
          plans.push({
            studentId: student.studentId,
            studentName: student.studentName,
            guardianId: guardian.guardianId,
            guardianUserId: guardian.userId,
            channel: OutboundChannel.SMS,
            recipient: phone,
            subject: null,
            body: content.smsBody ?? content.body,
          });
        }
      }
      if (wantsEmail && guardian.emailConsent && isPlausibleEmail(guardian.email)) {
        plans.push({
          studentId: student.studentId,
          studentName: student.studentName,
          guardianId: guardian.guardianId,
          guardianUserId: guardian.userId,
          channel: OutboundChannel.EMAIL,
          recipient: guardian.email.trim(),
          subject: content.subject,
          body: content.emailBody ?? content.body,
        });
      }
    }
  }
  return plans;
}

/** The audit meta pair for a consent change (before/after house convention). */
export function consentMeta(
  changed: boolean,
  dto: { smsConsent?: boolean; emailConsent?: boolean },
  before: { smsConsent: boolean; emailConsent: boolean },
): Record<string, unknown> {
  if (!changed) return { changed: false };
  return {
    smsConsent:
      dto.smsConsent !== undefined ? { before: before.smsConsent, after: dto.smsConsent } : undefined,
    emailConsent:
      dto.emailConsent !== undefined
        ? { before: before.emailConsent, after: dto.emailConsent }
        : undefined,
  };
}
