import { buildFaithPayload } from './portal-data';

describe('buildFaithPayload sacramental privacy boundary', () => {
  it('does not query or serialize sacramental records for student self-service', async () => {
    const sacramentFindMany = jest.fn().mockResolvedValue([
      {
        id: 'sacrament-1',
        type: 'BAPTISM',
        churchName: 'Private Parish',
        date: new Date('2012-02-03T00:00:00.000Z'),
        officiant: 'Private Officiant',
        notes: 'Highly sensitive record',
      },
    ]);

    const tx = {
      serviceHourLog: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      sacramentRecord: {
        findMany: sacramentFindMany,
      },
      formationEvent: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      retreatAttendance: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as unknown as Parameters<typeof buildFaithPayload>[0];

    const payload = await buildFaithPayload(tx, 'student-1');

    expect(sacramentFindMany).not.toHaveBeenCalled();
    expect(payload).not.toHaveProperty('sacraments');
    expect(payload).toHaveProperty('serviceHours');
    expect(payload).toHaveProperty('logs');
    expect(payload).toHaveProperty('events');
  });
});
