'use client';

/**
 * Shared contract + bits for the outbound outreach console (Track A, item #11
 * H2) — /registrar/outreach. Mirrors the API's outreach projections
 * (apps/api/src/modules/notifications/outreach.service.ts) field for field.
 *
 * The own-gateway surface from legacy (gateway heartbeat chip, queued-for-device
 * statuses) is deliberately absent — the H4 provider decision lands it together
 * with the device loop; today the providers view answers only sms/email.
 */

/** A delivery channel for an authored batch. In-app is implicit (always on). */
export type OutreachChannel = 'SMS' | 'EMAIL';

/** Authored batch categories. EMERGENCY is gated to SUPER_ADMIN/CAMPUS_ADMIN. */
export type OutreachCategory = 'OPERATIONAL' | 'ANNOUNCEMENT' | 'EMERGENCY';

export const OUTREACH_CATEGORIES: ReadonlyArray<OutreachCategory> = [
  'OPERATIONAL',
  'ANNOUNCEMENT',
  'EMERGENCY',
];

export const OUTREACH_CATEGORY_LABELS: Record<OutreachCategory, string> = {
  OPERATIONAL: 'Operational',
  ANNOUNCEMENT: 'Announcement',
  EMERGENCY: 'Emergency',
};

/** Color is data (DESIGN-SYSTEM §9.3): category → BadgeTone. */
export function outreachCategoryTone(category: string): 'gray' | 'green' | 'red' {
  switch (category) {
    case 'EMERGENCY':
      return 'red';
    case 'ANNOUNCEMENT':
      return 'green';
    default:
      return 'gray';
  }
}

/** Per-recipient outbound delivery status. */
export type OutboundStatus = 'QUEUED' | 'SENT' | 'FAILED';

/** One NotificationTemplate row (`key + channel` identifies a template). */
export interface NotificationTemplate {
  id: string;
  key: string;
  name: string;
  category: OutreachCategory;
  channel: OutreachChannel;
  subject?: string | null;
  body: string;
  active: boolean;
  /** GSM-7 segments for SMS rows; null for EMAIL. */
  segments: number | null;
  createdAt: string;
  updatedAt: string;
}

/** POST /notifications/templates — create one campus template body. */
export interface TemplateCreatePayload {
  key: string;
  name: string;
  category: OutreachCategory;
  channel: OutreachChannel;
  subject?: string;
  body: string;
}

/** PATCH /notifications/templates/:id — subject/body/active only. */
export interface NotificationTemplateWrite {
  subject?: string;
  body?: string;
  active?: boolean;
}

/** Which gateway each channel currently uses ('console' = logged only). */
export interface OutreachProviders {
  sms: 'console' | 'semaphore';
  email: 'console' | 'brevo';
}

/** GET /notifications/audience-preview — consent-filtered recipient counts. */
export interface AudiencePreview {
  students: number;
  guardians: number;
  smsCapable: number;
  emailCapable: number;
}

/** Audience selector for POST /notifications/batches — one of three scopes. */
export interface BatchAudience {
  gradeLevel?: string;
  sectionId?: string;
  studentIds?: string[];
}

/** POST /notifications/batches body. */
export interface BatchSendPayload {
  category: OutreachCategory;
  channels: OutreachChannel[];
  templateKey?: string;
  subject?: string;
  body: string;
  audience: BatchAudience;
  vars?: Record<string, string>;
}

/** POST /notifications/batches result (also the POST …/flush response). */
export interface BatchSendResult {
  batchId: string;
  total: number;
  sent: number;
  failed: number;
  /** Rows still QUEUED — always 0 until a queue-mode provider exists. */
  queued?: number;
  status: string;
  smsProvider: string;
  emailProvider: string;
}

/** One row of GET /notifications/batches (the API's BatchView, field for field). */
export interface BatchRow {
  id: string;
  category: OutreachCategory;
  /** The template the bodies came from, when one was used (snapshot key). */
  templateKey: string | null;
  /** Email subject (rendered), null for SMS-only batches. */
  subject: string | null;
  /** The rendered body every message in this batch carried. */
  body: string;
  channels: OutreachChannel[];
  audience: BatchAudience;
  total: number;
  sent: number;
  failed: number;
  status: string;
  createdByName: string;
  createdAt: string;
  completedAt: string | null;
}

export interface BatchListPayload {
  items: BatchRow[];
  page: number;
  total: number;
}

/** One recipient row of GET /notifications/batches/:id (recipient is masked). */
export interface OutboundMessageRow {
  id: string;
  channel: OutreachChannel;
  recipient: string;
  studentName: string | null;
  subject?: string | null;
  body: string;
  status: OutboundStatus;
  provider?: string | null;
  error?: string | null;
  sentAt?: string | null;
  createdAt: string;
}

export interface BatchDetailPayload extends BatchRow {
  messages: OutboundMessageRow[];
}

/** Status → BadgeTone for batch rows; the API owns the value set, unknown → gray. */
export function batchStatusTone(status: string): 'gray' | 'green' | 'amber' | 'red' {
  switch (status.toUpperCase()) {
    case 'COMPLETED':
    case 'SENT':
      return 'green';
    case 'PARTIAL':
    case 'QUEUED':
    case 'PENDING':
    case 'WAITING':
      return 'amber';
    case 'FAILED':
      return 'red';
    default:
      return 'gray';
  }
}

/** Status → BadgeTone for a single outbound message row. */
export function outboundStatusTone(status: string): 'gray' | 'green' | 'amber' | 'red' {
  switch (status) {
    case 'SENT':
      return 'green';
    case 'QUEUED':
      return 'amber';
    case 'FAILED':
      return 'red';
    default:
      return 'gray';
  }
}

/**
 * SMS segment count at 160 chars per segment (single-part GSM-7). The task's
 * contract keeps the flat 160 (no 153-char multipart joiner math); the API's
 * provider adapter does the authoritative segmentation.
 */
export function smsSegments(charCount: number): number {
  if (charCount <= 0) return 0;
  return Math.ceil(charCount / 160);
}

/** Who the compose screen offers the send button to (client-side courtesy —
 *  the API's assertCanSend matrix is the real gate). */
export const OUTREACH_SENDER_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'ACCOUNTING'];

/** Who the Templates tab offers write controls to. */
export const OUTREACH_TEMPLATE_WRITE_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN'];
