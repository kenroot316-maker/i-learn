import { gradeLoadKey, publishedGradeLoadKeys } from './grade-visibility';

const lockedAt = new Date('2026-11-30T10:00:00.000Z');
const reviewedAt = new Date('2026-11-30T09:00:00.000Z');

describe('publishedGradeLoadKeys', () => {
  it('does not release draft or finalized records', () => {
    const grades = [{ sectionSubjectId: 'load-1', termId: 'term-1', lockedAt }];
    const reviews = [
      { sectionSubjectId: 'load-1', termId: 'term-1', status: 'DRAFT', reviewedAt: null },
      { sectionSubjectId: 'load-1', termId: 'term-1', status: 'FINALIZED', reviewedAt: null },
    ];
    expect(publishedGradeLoadKeys(grades, reviews).size).toBe(0);
  });

  it('does not release a reviewed record until its grades are locked', () => {
    const grades = [{ sectionSubjectId: 'load-1', termId: 'term-1', lockedAt: null }];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt }];
    expect(publishedGradeLoadKeys(grades, reviews).size).toBe(0);
  });

  it('releases all components only after review and lock are both complete', () => {
    const grades = [
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt },
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt },
    ];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt }];
    expect(publishedGradeLoadKeys(grades, reviews)).toEqual(new Set([gradeLoadKey('load-1', 'term-1')]));
  });

  it('hides the entire load if even one component is unlocked', () => {
    const grades = [
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt },
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt: null },
    ];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt }];
    expect(publishedGradeLoadKeys(grades, reviews).size).toBe(0);
  });

  it('keeps the entire class load hidden while another learner has an unlocked component', () => {
    // Rows from every enrollment in the section/load are supplied to the
    // publication gate, not just the current portal user's enrollment.
    const allClassRows = [
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt },
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt },
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt: null },
    ];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt }];
    expect(publishedGradeLoadKeys(allClassRows, reviews).size).toBe(0);
  });

  it('does not trust a REVIEWED label without a review timestamp', () => {
    const grades = [{ sectionSubjectId: 'load-1', termId: 'term-1', lockedAt }];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt: null }];
    expect(publishedGradeLoadKeys(grades, reviews).size).toBe(0);
  });

  it('fails closed for legacy grade rows without a load link', () => {
    const grades = [{ sectionSubjectId: null, termId: 'term-1', lockedAt }];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt }];
    expect(publishedGradeLoadKeys(grades, reviews).size).toBe(0);
  });

  it('keeps different terms and loads isolated', () => {
    const grades = [
      { sectionSubjectId: 'load-1', termId: 'term-1', lockedAt },
      { sectionSubjectId: 'load-1', termId: 'term-2', lockedAt },
    ];
    const reviews = [{ sectionSubjectId: 'load-1', termId: 'term-1', status: 'REVIEWED', reviewedAt }];
    expect(publishedGradeLoadKeys(grades, reviews)).toEqual(new Set([gradeLoadKey('load-1', 'term-1')]));
  });
});
