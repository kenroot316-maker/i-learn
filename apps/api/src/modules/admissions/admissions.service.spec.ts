import { AdmissionsService } from './admissions.service';

const caller = {
  sub: 'registrar-1',
  campusId: 'campus-1',
  role: 'REGISTRAR',
  name: 'Test Registrar',
  email: 'registrar@example.test',
} as any;

function fixture(writeInTransaction = jest.fn().mockResolvedValue(undefined)) {
  const opensAt = new Date('2026-06-01T00:00:00.000Z');
  const closesAt = new Date('2026-08-01T00:00:00.000Z');
  const window = {
    id: 'window-1',
    name: 'SY 2026-2027 Intake',
    status: 'OPEN',
    opensAt,
    closesAt,
    levelTypes: ['BASIC_ED'],
    academicYearId: null,
    submissionCap: null,
    submissions: 0,
    blurb: null,
    bannerAssetId: null,
    privacyNoticeVersion: 'v1',
    documentsDeleteAfterDays: 30,
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    admissionWindow: {
      create: jest.fn().mockResolvedValue(window),
    },
  };
  const prisma = {
    $transaction: jest.fn((work: (client: any) => Promise<unknown>) => work(tx)),
  };
  const audit = {
    writeInTransaction,
    write: jest.fn(),
  };
  const service = new AdmissionsService(prisma as any, audit as any, {} as any);

  return { service, tx, prisma, audit, window };
}

describe('AdmissionsService audit atomicity', () => {
  it('creates an intake window and appends governance evidence on the same tenant transaction', async () => {
    const { service, tx, audit, window } = fixture();

    const result = await service.createWindow(
      'campus-1',
      {
        name: 'SY 2026-2027 Intake',
        opensAt: '2026-06-01T00:00:00.000Z',
        closesAt: '2026-08-01T00:00:00.000Z',
        levelTypes: ['BASIC_ED'],
      },
      caller,
    );

    expect(result.id).toBe(window.id);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        campusId: 'campus-1',
        userId: caller.sub,
        action: 'admissions.window_created',
        entity: 'AdmissionWindow',
        entityId: 'window-1',
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('does not resolve intake-window creation when its in-transaction audit append fails', async () => {
    const auditFailure = new Error('audit append unavailable');
    const writeInTransaction = jest.fn().mockRejectedValue(auditFailure);
    const { service, tx, prisma, audit } = fixture(writeInTransaction);

    await expect(
      service.createWindow(
        'campus-1',
        {
          name: 'SY 2026-2027 Intake',
          opensAt: '2026-06-01T00:00:00.000Z',
          closesAt: '2026-08-01T00:00:00.000Z',
          levelTypes: ['BASIC_ED'],
        },
        caller,
      ),
    ).rejects.toBe(auditFailure);

    expect(tx.admissionWindow.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'admissions.window_created', entityId: 'window-1' }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(audit.write).not.toHaveBeenCalled();
  });
});
