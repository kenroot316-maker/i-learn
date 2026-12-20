import {
  SECTION_FULL_MESSAGE,
  sectionChoiceRejectionMessage,
  validateSectionChoice,
  type SectionChoiceCandidate,
  type SectionChoiceRequest,
} from './admissions.section-choice';

/** Shared shape: the section the registrar picked, the applicant, the counts. */
function build(overrides?: {
  candidate?: Partial<SectionChoiceCandidate>;
  request?: Partial<SectionChoiceRequest>;
}) {
  const candidate: SectionChoiceCandidate = {
    id: 'sec-1',
    campusId: 'campus-a',
    name: 'Amethyst',
    gradeLevel: 'G7',
    academicYearId: 'ay-2026',
    capacity: 40,
    ...overrides?.candidate,
  };
  const request: SectionChoiceRequest = {
    sectionId: 'sec-1',
    campusId: 'campus-a',
    gradeLevel: 'G7',
    windowAcademicYearId: 'ay-2026',
    enrolledCount: 10,
    ...overrides?.request,
  };
  return { candidate, request };
}

/** Narrows a verdict to its failure shape, failing the test when it is ok. */
function expectReject(result: ReturnType<typeof validateSectionChoice>) {
  if (result.ok) throw new Error('expected the choice to be rejected');
  return result;
}

describe('validateSectionChoice (Wave 6 accept-time section choice)', () => {
  it('accepts a matching section with room', () => {
    const { candidate, request } = build();
    expect(validateSectionChoice(candidate, request)).toEqual({ ok: true });
  });

  it('rejects a section that belongs to another campus', () => {
    const { candidate, request } = build({ request: { campusId: 'campus-b' } });
    expect(expectReject(validateSectionChoice(candidate, request))).toMatchObject({
      ok: false,
      reason: 'NOT_ON_CAMPUS',
    });
  });

  it('rejects a grade mismatch and names the section grade', () => {
    const { candidate, request } = build({ request: { gradeLevel: 'G8' } });
    const result = expectReject(validateSectionChoice(candidate, request));
    expect(result).toMatchObject({ ok: false, reason: 'GRADE_MISMATCH', sectionGrade: 'G7' });
    expect(sectionChoiceRejectionMessage(result)).toContain('G7');
  });

  it('rejects a year mismatch against the window school year', () => {
    const { candidate, request } = build({
      candidate: { academicYearId: 'ay-2025' },
      request: { windowAcademicYearId: 'ay-2026' },
    });
    const result = expectReject(validateSectionChoice(candidate, request));
    expect(result).toMatchObject({ ok: false, reason: 'YEAR_MISMATCH' });
    expect(sectionChoiceRejectionMessage(result)).toContain('different school year');
  });

  it('skips the year wall when the window carries no school year', () => {
    const { candidate, request } = build({
      candidate: { academicYearId: 'ay-2025' },
      request: { windowAcademicYearId: null },
    });
    expect(validateSectionChoice(candidate, request)).toEqual({ ok: true });
  });

  it('trips SECTION_FULL exactly at capacity (count >= capacity)', () => {
    const atCapacity = build({ request: { enrolledCount: 40 } });
    expect(expectReject(validateSectionChoice(atCapacity.candidate, atCapacity.request))).toMatchObject({
      ok: false,
      reason: 'SECTION_FULL',
      capacity: 40,
    });

    const oneOver = build({ request: { enrolledCount: 41 } });
    expect(expectReject(validateSectionChoice(oneOver.candidate, oneOver.request))).toMatchObject({
      ok: false,
      reason: 'SECTION_FULL',
    });

    const lastSeat = build({ request: { enrolledCount: 39 } });
    expect(validateSectionChoice(lastSeat.candidate, lastSeat.request)).toEqual({ ok: true });
  });

  it('the SECTION_FULL message is the desk-matched sentinel, verbatim', () => {
    const full = build({ request: { enrolledCount: 40 } });
    const result = expectReject(validateSectionChoice(full.candidate, full.request));
    expect(sectionChoiceRejectionMessage(result)).toBe(SECTION_FULL_MESSAGE);
  });
});
