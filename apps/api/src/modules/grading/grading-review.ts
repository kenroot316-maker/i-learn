import { ClassRecordReviewStatus } from '@prisma/client';

/**
 * The class-record review state machine (rebuild v2, Grok C3) — pure logic,
 * no Prisma, no DI, so the transitions are unit-testable in isolation and the
 * service cannot drift from them.
 *
 *   DRAFT ──finalize──▶ FINALIZED ──principal/registrar review──▶ REVIEWED
 *     ▲                    │                                        │
 *     └── re-finalize ─────┘                                        │
 *         (after an approved unlock; clears the review)             │
 *                                                                   ▼
 *                                            lock (Grade.lockedAt stamps)
 *
 * A locked record is edited only through an APPROVED unlock request (or the
 * SUPER_ADMIN/CAMPUS_ADMIN break-glass unlock), after which the record is
 * re-finalized and must be reviewed again before it can lock once more.
 */

/** The state finalize always lands on — including a re-finalize after unlock. */
export function statusAfterFinalize(): ClassRecordReviewStatus {
  return ClassRecordReviewStatus.FINALIZED;
}

/**
 * Any score mutation invalidates the prior calculation and reviewer decision.
 * A fresh finalize and review are required before the load may be locked again.
 */
export function statusAfterGradeChange(): ClassRecordReviewStatus {
  return ClassRecordReviewStatus.DRAFT;
}

/**
 * Why a lock is blocked, or null when the record may lock. Locking demands a
 * REVIEWED record: finalize alone (FINALIZED) only submits the record for the
 * principal/registrar review — it does not authorize the freeze.
 */
export function lockBlocker(status: ClassRecordReviewStatus | null): string | null {
  if (status === ClassRecordReviewStatus.REVIEWED) return null;
  return 'Principal/Registrar review required before lock';
}

/**
 * Why a record cannot be marked REVIEWED, or null when it may. Review sees a
 * finalized record: DRAFT (or a missing row) means the teacher never ran
 * finalize. REVIEWED is accepted so a re-review (e.g. a corrected reviewer
 * name) stays idempotent.
 */
export function reviewBlocker(status: ClassRecordReviewStatus | null): string | null {
  if (status === ClassRecordReviewStatus.FINALIZED || status === ClassRecordReviewStatus.REVIEWED) {
    return null;
  }
  return 'The class record must be finalized before it can be reviewed.';
}

/** The gradebook badge state — DRAFT/FINALIZED/REVIEWED with LOCKED on top. */
export type GradebookReviewState = 'DRAFT' | 'FINALIZED' | 'REVIEWED' | 'LOCKED';

/**
 * A locked record always reads LOCKED regardless of the review row (the lock
 * can only exist after REVIEWED); an open record falls back to DRAFT when the
 * teacher has not finalized yet.
 */
export function describeReviewState(
  locked: boolean,
  status: ClassRecordReviewStatus | null,
): GradebookReviewState {
  if (locked) return 'LOCKED';
  return status ?? ClassRecordReviewStatus.DRAFT;
}
