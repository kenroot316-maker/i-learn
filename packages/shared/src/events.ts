/**
 * Canonical event naming for the NATS bus (doc 03 conventions):
 * `aass.<domain>.<topic>` in past tense for facts, present for commands.
 *
 * Examples:
 *   evt('finance', 'payment.received')  → 'aass.finance.payment.received'
 *   evt('enrollment', 'student.enrolled') → 'aass.enrollment.student.enrolled'
 */
export const evt = (domain: string, topic: string): string => `aass.${domain}.${topic}`;

/** Frequently referenced events (seed list — extend per module). */
export const EVENTS = {
  studentEnrolled: evt('enrollment', 'student.enrolled'),
  attendanceMarkedAbsent: evt('attendance', 'student.absent'),
  gradePeriodLocked: evt('grading', 'period.locked'),
  paymentReceived: evt('finance', 'payment.received'),
  announcementPublished: evt('comms', 'announcement.published'),
} as const;
