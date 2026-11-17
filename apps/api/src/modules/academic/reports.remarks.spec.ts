/**
 * Unit tests for the I4 remarks assistant (reports.remarks.ts) — the pure
 * template builder behind GET /academic/reports/remarks-suggestion.
 *
 * The banding must stay locked to the DepEd descriptors (DO 8 s. 2015) the
 * grades themselves are transmuted through, the tone must never shame, and
 * every suggestion must fit the ≤ 320-character card-line budget.
 */

import { AcademicLevelType } from '@prisma/client';
import { buildSf9Remarks, REMARKS_MAX_CHARS, type Sf9RemarksInput } from './reports.remarks';

function base(overrides: Partial<Sf9RemarksInput> = {}): Sf9RemarksInput {
  return {
    learnerName: 'Maria',
    gwa: 88,
    subjectFinals: [
      { subject: 'Mathematics', final: 90 },
      { subject: 'Science', final: 87 },
      { subject: 'Filipino', final: 86 },
    ],
    absences: 0,
    tardies: 0,
    levelType: AcademicLevelType.JHS,
    ...overrides,
  };
}

describe('buildSf9Remarks — DepEd descriptor bands (Basic Ed)', () => {
  it('all 95+ → Outstanding band, no support sentence', () => {
    const text = buildSf9Remarks(
      base({
        gwa: 96,
        subjectFinals: [
          { subject: 'Mathematics', final: 95 },
          { subject: 'Science', final: 97 },
        ],
      }),
    );
    expect(text).toContain('outstanding performance');
    expect(text).not.toContain('Needs support');
    expect(text).toContain('Keep up the excellent work.');
  });

  it('GWA 88 → Very Satisfactory', () => {
    const text = buildSf9Remarks(base({ gwa: 88 }));
    expect(text).toContain('very satisfactory performance');
  });

  it('GWA 82 → Satisfactory', () => {
    const text = buildSf9Remarks(base({ gwa: 82 }));
    expect(text).toContain('satisfactory performance');
    expect(text).not.toContain('very satisfactory');
  });

  it('GWA 77 → Fairly Satisfactory + closing for growth', () => {
    const text = buildSf9Remarks(base({ gwa: 77 }));
    expect(text).toContain('fairly satisfactory performance');
    expect(text).toContain('Sustained effort will lead to further growth.');
  });

  it('GWA below 75 → improvement tone without naming a failure', () => {
    const text = buildSf9Remarks(
      base({
        gwa: 71,
        subjectFinals: [
          { subject: 'Mathematics', final: 70 },
          { subject: 'Science', final: 72 },
        ],
      }),
    );
    expect(text).toContain('working toward the passing standard');
    expect(text).not.toContain('Failed');
    expect(text).not.toContain('Did Not Meet Expectations');
    // The support need is still named, constructively.
    expect(text).toContain('Needs support in Mathematics');
  });
});

describe('buildSf9Remarks — edge cases', () => {
  it('no grades at all → honest ungraded line, no band claim', () => {
    const text = buildSf9Remarks(base({ gwa: null, subjectFinals: [] }));
    expect(text).toContain('no finalized grades recorded');
    expect(text).not.toContain('performance this quarter');
  });

  it('ungraded subject finals only (null grades) → same honest line', () => {
    const text = buildSf9Remarks(
      base({
        gwa: null,
        subjectFinals: [
          { subject: 'Mathematics', final: null },
          { subject: 'Science', final: null },
        ],
      }),
    );
    expect(text).toContain('no finalized grades recorded');
  });

  it('a sub-75 subject is named as a support need', () => {
    const text = buildSf9Remarks(
      base({
        gwa: 84,
        subjectFinals: [
          { subject: 'Mathematics', final: 88 },
          { subject: 'Science', final: 72 },
        ],
      }),
    );
    expect(text).toContain('Needs support in Science.');
  });

  it('more than two sub-75 subjects are capped with "among others"', () => {
    const text = buildSf9Remarks(
      base({
        gwa: 74,
        subjectFinals: [
          { subject: 'Mathematics', final: 70 },
          { subject: 'Science', final: 71 },
          { subject: 'English', final: 72 },
          { subject: 'Araling Panlipunan', final: 73 },
        ],
      }),
    );
    expect(text).toMatch(/Needs support in Mathematics and Science, among others\./);
  });

  it('many absences are mentioned factually, tardies too', () => {
    const text = buildSf9Remarks(base({ absences: 12, tardies: 3 }));
    expect(text).toContain('12 absences');
    expect(text).toContain('3 tardies');
    expect(text).toContain('Attendance');
  });

  it('a single absence reads as one absence', () => {
    const text = buildSf9Remarks(base({ absences: 1 }));
    expect(text).toContain('1 absence recorded');
    expect(text).not.toContain('1 absences');
  });

  it('perfect attendance is acknowledged positively', () => {
    const text = buildSf9Remarks(base({}));
    expect(text).toContain('Attendance has been consistent');
  });

  it('the learner name opens the remark when provided', () => {
    const text = buildSf9Remarks(base({ learnerName: 'Maria' }));
    expect(text.startsWith('Maria demonstrates')).toBe(true);
  });

  it('no name falls back to "The learner"', () => {
    const text = buildSf9Remarks(base({ learnerName: undefined }));
    expect(text.startsWith('The learner demonstrates')).toBe(true);
  });

  it('College levelType uses the CHED equivalent wording, not DepEd bands', () => {
    const text = buildSf9Remarks(
      base({ gwa: 92, levelType: AcademicLevelType.COLLEGE }),
    );
    expect(text).toContain('very good level this term');
    expect(text).not.toContain('Outstanding');
  });

  it('College below passing keeps the improvement tone', () => {
    const text = buildSf9Remarks(
      base({ gwa: 65, levelType: AcademicLevelType.COLLEGE }),
    );
    expect(text).toContain('working toward the passing standard this term');
  });

  it('is deterministic — identical input, identical output', () => {
    const input = base({ absences: 2, tardies: 1 });
    expect(buildSf9Remarks(input)).toBe(buildSf9Remarks(input));
  });
});

describe('buildSf9Remarks — output contract', () => {
  const cases: Sf9RemarksInput[] = [
    base(),
    base({ gwa: 96, subjectFinals: [{ subject: 'Mathematics', final: 98 }] }),
    base({ gwa: 71, subjectFinals: [{ subject: 'Mathematics', final: 70 }] }),
    base({ gwa: null, subjectFinals: [] }),
    base({ absences: 40, tardies: 25 }),
    base({
      gwa: 74,
      subjectFinals: [
        { subject: 'Mathematics', final: 70 },
        { subject: 'Science', final: 71 },
        { subject: 'English', final: 72 },
        { subject: 'Araling Panlipunan', final: 73 },
        { subject: 'Edukasyon sa Pagpapakatao', final: 69 },
      ],
    }),
    base({ levelType: AcademicLevelType.SHS, gwa: 85 }),
    base({ levelType: AcademicLevelType.COLLEGE, gwa: 93 }),
    base({ levelType: AcademicLevelType.COLLEGE, gwa: 58 }),
    base({ learnerName: 'A very long learner first name such as Maria Josefina', absences: 6 }),
  ];

  it.each(cases.map((input) => [describeCase(input), input] as const))(
    '%s → ≤ 320 chars and ends with a period',
    (_label, input) => {
      const text = buildSf9Remarks(input);
      expect(text.length).toBeLessThanOrEqual(REMARKS_MAX_CHARS);
      expect(text.endsWith('.')).toBe(true);
      // Never shaming: the failure vocabulary stays out of the suggestion.
      expect(text).not.toMatch(/\b(fail|failing|failed|lazy|shame)\b/i);
    },
  );
});

function describeCase(input: Sf9RemarksInput): string {
  return `${input.levelType} gwa=${input.gwa === null ? 'null' : input.gwa} abs=${input.absences}`;
}
