import { campusAdmissionsIntakeControl, campusFeatures } from '@aass/shared';

describe('campus admissions operational control', () => {
  it('keeps existing campuses unpaused when the setting is absent', () => {
    expect(campusAdmissionsIntakeControl(null)).toEqual({ paused: false, message: null });
    expect(campusAdmissionsIntakeControl({ elections: { enabled: true } })).toEqual({
      paused: false,
      message: null,
    });
  });

  it('recognises a literal true and trims the applicant-facing message', () => {
    const flags = {
      operations: {
        admissions: {
          intakePaused: true,
          intakePauseMessage: '  New applications are paused while the office updates its schedule.  ',
        },
      },
    };
    expect(campusAdmissionsIntakeControl(flags)).toEqual({
      paused: true,
      message: 'New applications are paused while the office updates its schedule.',
    });
    expect(campusFeatures(flags).operations?.admissions?.intakePaused).toBe(true);
  });

  it('fails open for malformed values and ignores non-string messages', () => {
    expect(campusAdmissionsIntakeControl({
      operations: { admissions: { intakePaused: 'true', intakePauseMessage: 123 } },
    })).toEqual({ paused: false, message: null });
    expect(campusAdmissionsIntakeControl({ operations: [] })).toEqual({
      paused: false,
      message: null,
    });
  });

  it('caps applicant-facing messages at 240 characters', () => {
    const control = campusAdmissionsIntakeControl({
      operations: { admissions: { intakePaused: true, intakePauseMessage: 'x'.repeat(300) } },
    });
    expect(control.paused).toBe(true);
    expect(control.message).toHaveLength(240);
  });
});
