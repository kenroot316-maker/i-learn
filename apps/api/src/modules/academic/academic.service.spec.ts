import { AcademicService } from './academic.service';

const caller = {
  sub: 'registrar-1',
  campusId: 'campus-1',
  role: 'REGISTRAR',
  name: 'Test Registrar',
  email: 'registrar@example.test',
} as any;

function fixture(writeInTransaction = jest.fn().mockResolvedValue(undefined)) {
  const year = {
    id: 'year-1',
    campusId: 'campus-1',
    code: '2026-27',
    startsAt: new Date('2026-06-01T00:00:00.000Z'),
    endsAt: new Date('2027-03-31T00:00:00.000Z'),
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    academicYear: {
      create: jest.fn().mockResolvedValue(year),
    },
  };
  const prisma = {
    $transaction: jest.fn((work: (client: any) => Promise<unknown>) => work(tx)),
  };
  const audit = {
    writeInTransaction,
    write: jest.fn(),
  };

  return {
    service: new AcademicService(prisma as any, audit as any),
    tx,
    prisma,
    audit,
    year,
  };
}

describe('AcademicService audit atomicity', () => {
  it('creates an academic year and appends evidence on the same tenant transaction', async () => {
    const { service, tx, audit, year } = fixture();

    const result = await service.createYear(
      'campus-1',
      { code: '2026-27', startsAt: '2026-06-01', endsAt: '2027-03-31' },
      caller,
    );

    expect(result).toEqual(year);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        campusId: 'campus-1',
        userId: caller.sub,
        action: 'academic_year.created',
        entity: 'AcademicYear',
        entityId: 'year-1',
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('does not resolve academic-year creation when the in-transaction audit append fails', async () => {
    const auditFailure = new Error('audit append unavailable');
    const writeInTransaction = jest.fn().mockRejectedValue(auditFailure);
    const { service, tx, prisma, audit } = fixture(writeInTransaction);

    await expect(
      service.createYear(
        'campus-1',
        { code: '2026-27', startsAt: '2026-06-01', endsAt: '2027-03-31' },
        caller,
      ),
    ).rejects.toBe(auditFailure);

    expect(tx.academicYear.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'academic_year.created', entityId: 'year-1' }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(audit.write).not.toHaveBeenCalled();
  });
});
