import {
  lockHint,
  reviewStateLabel,
  reviewStateTone,
} from '@aass/shared';

/**
 * Display mapping for the gradebook's review-state badge (rebuild v2, C3).
 * The badge is the teacher's one-glance answer to "can I still edit / can I
 * lock / who is holding this record" — the mapping here is what makes the
 * states legible. Pure web logic, tested from the API's jest rig.
 */

describe('reviewStateLabel', () => {
  it('labels every state in teacher vocabulary', () => {
    expect(reviewStateLabel('DRAFT')).toBe('Draft');
    expect(reviewStateLabel('FINALIZED')).toBe('Finalized — awaiting review');
    expect(reviewStateLabel('REVIEWED')).toBe('Reviewed — ready to lock');
    expect(reviewStateLabel('LOCKED')).toBe('Locked');
  });
});

describe('reviewStateTone', () => {
  it('colors by what the teacher must do next', () => {
    expect(reviewStateTone('DRAFT')).toBe('gray');
    expect(reviewStateTone('FINALIZED')).toBe('amber'); // waiting on a reviewer
    expect(reviewStateTone('REVIEWED')).toBe('green'); // the gate is open
    expect(reviewStateTone('LOCKED')).toBe('purple'); // final for the term
  });
});

describe('lockHint', () => {
  it('explains why lock is disabled before the review gate', () => {
    expect(lockHint('DRAFT')).toContain('Finalize');
    expect(lockHint('FINALIZED')).toContain('review');
  });

  it('gives no hint when lock is allowed (or already irrelevant)', () => {
    expect(lockHint('REVIEWED')).toBeNull();
    expect(lockHint('LOCKED')).toBeNull();
  });
});
