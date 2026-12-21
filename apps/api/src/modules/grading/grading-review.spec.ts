import {
  describeReviewState,
  lockBlocker,
  reviewBlocker,
  statusAfterFinalize,
  statusAfterGradeChange,
} from './grading-review';

/**
 * The class-record review state machine (rebuild v2, C3) — the rules the
 * grading service enforces with 409s. Keeping them verified in isolation is
 * the point of the pure file: the service cannot drift from the machine.
 */

describe('statusAfterFinalize', () => {
  it('always lands on FINALIZED — including a re-finalize after unlock', () => {
    expect(statusAfterFinalize()).toBe('FINALIZED');
  });
});

describe('statusAfterGradeChange', () => {
  it('invalidates prior finalization and reviewer approval after any score mutation', () => {
    expect(statusAfterGradeChange()).toBe('DRAFT');
    expect(reviewBlocker(statusAfterGradeChange())).toContain('finalized');
    expect(lockBlocker(statusAfterGradeChange())).toContain('review');
  });
});

describe('lockBlocker', () => {
  it('blocks every state except REVIEWED', () => {
    expect(lockBlocker('REVIEWED')).toBeNull();
    expect(lockBlocker('DRAFT')).toContain('review');
    expect(lockBlocker('FINALIZED')).toContain('review');
  });

  it('blocks a missing review row (finalize never ran)', () => {
    expect(lockBlocker(null)).toContain('review');
  });
});

describe('reviewBlocker', () => {
  it('accepts a finalized record', () => {
    expect(reviewBlocker('FINALIZED')).toBeNull();
  });

  it('accepts a re-review (idempotent reviewer stamp refresh)', () => {
    expect(reviewBlocker('REVIEWED')).toBeNull();
  });

  it('rejects a draft or missing record', () => {
    expect(reviewBlocker('DRAFT')).toContain('finalized');
    expect(reviewBlocker(null)).toContain('finalized');
  });
});

describe('describeReviewState', () => {
  it('reads LOCKED on top of the review row whenever a lock stamp exists', () => {
    expect(describeReviewState(true, 'REVIEWED')).toBe('LOCKED');
    expect(describeReviewState(true, 'DRAFT')).toBe('LOCKED');
    expect(describeReviewState(true, null)).toBe('LOCKED');
  });

  it('falls back to DRAFT for an open record that was never finalized', () => {
    expect(describeReviewState(false, null)).toBe('DRAFT');
  });

  it('passes the review row through for open records', () => {
    expect(describeReviewState(false, 'FINALIZED')).toBe('FINALIZED');
    expect(describeReviewState(false, 'REVIEWED')).toBe('REVIEWED');
  });
});
