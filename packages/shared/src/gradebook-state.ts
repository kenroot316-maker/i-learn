/**
 * Display mapping for the class-record review state machine (rebuild v2, C3)
 * — the gradebook badge and the governance card. Pure, no imports; unit-tested
 * by apps/api/src/modules/grading/gradebook-state.spec.ts (jest imports this
 * web file directly, like gradebook-paste.ts).
 *
 * The state itself comes from GET /grading/sheet → `reviewState`
 * (grading-review.ts on the API: DRAFT / FINALIZED / REVIEWED, with LOCKED
 * riding on top whenever the term's grades carry a lock stamp).
 */

export type GradebookReviewState = 'DRAFT' | 'FINALIZED' | 'REVIEWED' | 'LOCKED';

/** Mirrors BadgeTone in components/ui — kept inline so this file stays pure
 * (apps/api's jest imports it without path aliases). */
export type ReviewBadgeTone = 'gray' | 'green' | 'red' | 'amber' | 'blue' | 'purple';

export const REVIEW_STATE_LABELS: Record<GradebookReviewState, string> = {
  DRAFT: 'Draft',
  FINALIZED: 'Finalized — awaiting review',
  REVIEWED: 'Reviewed — ready to lock',
  LOCKED: 'Locked',
};

export function reviewStateLabel(state: GradebookReviewState): string {
  return REVIEW_STATE_LABELS[state] ?? state;
}

/** Color is data: amber needs attention, green is through the gate, locked is final. */
export function reviewStateTone(state: GradebookReviewState): ReviewBadgeTone {
  switch (state) {
    case 'DRAFT':
      return 'gray';
    case 'FINALIZED':
      return 'amber';
    case 'REVIEWED':
      return 'green';
    case 'LOCKED':
      return 'purple';
    default:
      return 'gray';
  }
}

/** Why the Lock button is (or is not) usable — the tooltip and hint line. */
export function lockHint(state: GradebookReviewState): string | null {
  if (state === 'LOCKED') return null;
  if (state === 'REVIEWED') return null;
  if (state === 'FINALIZED') {
    return 'Locking needs a principal/registrar review first — this record is finalized but nobody has reviewed it yet.';
  }
  return 'Finalize the grades first, then a principal/registrar reviews the record before it can lock.';
}
