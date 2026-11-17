import type { BadgeTone } from '@/components/ui';
import { titleFrom } from '@/components/student/status';

/** Faith-formation vocabulary and status tones (M11). */

const LOG_TONES: Record<string, BadgeTone> = {
  PENDING: 'amber',
  APPROVED: 'green',
  REJECTED: 'red',
};

export function serviceLogTone(status: string): BadgeTone {
  return LOG_TONES[status] ?? 'gray';
}

export function serviceLogLabel(status: string): string {
  return titleFrom(status);
}

const SACRAMENT_LABELS: Record<string, string> = {
  BAPTISM: 'Baptism',
  CONFIRMATION: 'Confirmation',
  FIRST_COMMUNION: 'First Holy Communion',
  RECONCILIATION: 'Reconciliation',
  MATRIMONY: 'Matrimony',
  HOLY_ORDERS: 'Holy Orders',
};

export function sacramentLabel(type: string): string {
  return SACRAMENT_LABELS[type] ?? titleFrom(type);
}

export const SACRAMENT_TYPES = [
  'BAPTISM',
  'CONFIRMATION',
  'FIRST_COMMUNION',
  'RECONCILIATION',
  'MATRIMONY',
  'HOLY_ORDERS',
] as const;

const EVENT_KIND_LABELS: Record<string, string> = {
  RETREAT: 'Retreat',
  RECOLLECTION: 'Recollection',
  MASS: 'Mass',
  SERVICE: 'Service',
  FORMATION_TALK: 'Formation talk',
};

export function eventKindLabel(kind: string): string {
  return EVENT_KIND_LABELS[kind] ?? titleFrom(kind);
}

const EVENT_KIND_TONES: Record<string, BadgeTone> = {
  RETREAT: 'blue',
  RECOLLECTION: 'purple',
  MASS: 'gray',
  SERVICE: 'green',
  FORMATION_TALK: 'amber',
};

export function eventKindTone(kind: string): BadgeTone {
  return EVENT_KIND_TONES[kind] ?? 'gray';
}

export const EVENT_KINDS = ['RETREAT', 'RECOLLECTION', 'MASS', 'SERVICE', 'FORMATION_TALK'] as const;
