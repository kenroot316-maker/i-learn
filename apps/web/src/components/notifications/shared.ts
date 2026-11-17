'use client';

import type { IconName } from '@/components/icons';

/**
 * Shared contract + bits for the notification inbox (task 1-d).
 * Mirrors the API's NotificationListPayload / NotificationView
 * (apps/api/src/modules/notifications/notifications.service.ts).
 */

export interface NotificationView {
  id: string;
  campusId: string;
  userId: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListPayload {
  items: NotificationView[];
  total: number;
  unreadCount: number;
}

/**
 * Machine type → the repo's own line-icon set (components/icons.tsx — the same
 * Icon component every portal uses; the design system has no lucide imports).
 * Known keys come from the Notification model comment; unknown ones fall back
 * by prefix, then to the bell, so a future emitter never renders a blank.
 */
const TYPE_ICONS: Record<string, IconName> = {
  ANNOUNCEMENT: 'megaphone',
  EXCUSE_DECISION: 'docText',
  EXCUSE_SUBMITTED: 'clipboardCheck',
  EXCUSE_APPROVED: 'checkCircle',
  EXCUSE_REJECTED: 'alertCircle',
  GRADE_FINALIZED: 'chartBar',
  GRADE_RELEASED: 'chartBar',
  UNLOCK_REQUEST: 'unlock',
  UNLOCK_DECISION: 'unlock',
  PAYMENT_RECORDED: 'creditCard',
};

export function notificationIcon(type: string): IconName {
  if (TYPE_ICONS[type]) return TYPE_ICONS[type];
  const t = type.toUpperCase();
  if (t.startsWith('PAYMENT')) return 'creditCard';
  if (t.startsWith('GRADE')) return 'chartBar';
  if (t.startsWith('EXCUSE')) return 'docText';
  if (t.startsWith('UNLOCK')) return 'unlock';
  if (t.startsWith('ANNOUNCE')) return 'megaphone';
  return 'bell';
}

/**
 * Relative stamp for an inbox row — "2m ago" reads at a glance; past a week
 * the date itself is more useful than "23d ago". Client-only render (the bell
 * and the inbox page both mount behind the session gate), so the clock can
 * never disagree between server and hydration.
 */
export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(iso));
}
