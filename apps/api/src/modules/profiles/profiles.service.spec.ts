import { Role } from '@prisma/client';
import { tenantStorage } from '../../common/tenant-context';
import { AuthUser } from '../auth/jwt-auth.guard';
import { ProfilesService } from './profiles.service';

describe('ProfilesService atomic audit writes', () => {
  const campusId = 'campus-1';
  const caller = {
    sub: 'registrar-1',
    email: 'registrar@example.test',
    name: 'Campus Registrar',
    role: Role.REGISTRAR,
    campusId,
    sessionGeneration: 0,
  } as AuthUser;

  it('propagates official-profile audit failures from the mutation transaction', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      person: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'person-1',
          firstName: 'Ari',
          lastName: 'Santos',
          middleName: null,
          sex: null,
          birthDate: null,
          email: null,
          phone: null,
          address: null,
          photoAssetId: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      student: {
        findUnique: jest.fn().mockResolvedValue({ id: 'student-1' }),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      guardian: { findUnique: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new ProfilesService(prisma as never, audit as never);

    await tenantStorage.run({ campusId }, async () => {
      await expect(
        service.updatePerson('person-1', caller, { firstName: 'Ariana' }),
      ).rejects.toThrow('audit insert failed');
    });

    expect(tx.person.update).toHaveBeenCalledWith({
      where: { id: 'person-1' },
      data: { firstName: 'Ariana' },
    });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        campusId,
        userId: caller.sub,
        action: 'profile.official.update',
        entityId: 'person-1',
        meta: { fields: ['firstName'], subject: 'Ariana Santos' },
      }),
    );
    // The mutation and audit append share the same withTenant transaction.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('propagates self-service audit failures from the mutation transaction', async () => {
    const person = {
      id: 'person-2',
      firstName: 'Sam',
      lastName: 'Reyes',
      middleName: null,
      sex: null,
      birthDate: null,
      email: 'sam@example.test',
      phone: null,
      address: null,
      photoAssetId: null,
    };
    const student = {
      id: 'student-2',
      lrn: '123456789012',
      status: 'ENROLLED',
      person,
    };
    const user = {
      id: 'student-user-2',
      email: 'sam@example.test',
      name: 'Sam Reyes',
      role: Role.STUDENT,
      campusId,
      photoAssetId: null,
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: user.id }),
      },
      student: {
        findUnique: jest.fn().mockResolvedValue(student),
        findFirst: jest.fn().mockResolvedValue({ id: student.id }),
      },
      guardian: { findFirst: jest.fn() },
      mediaAsset: { findFirst: jest.fn() },
      person: {
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new ProfilesService(prisma as never, audit as never);
    const studentCaller = {
      ...caller,
      sub: user.id,
      email: user.email,
      name: user.name,
      role: Role.STUDENT,
    } as AuthUser;

    await expect(
      service.updateSelf(studentCaller, { phone: '555-0102' }),
    ).rejects.toThrow('audit insert failed');

    expect(tx.person.update).toHaveBeenCalledWith({
      where: { id: person.id },
      data: { phone: '555-0102' },
    });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        campusId,
        userId: user.id,
        action: 'profile.self.update',
        entityId: person.id,
        meta: { fields: ['phone'] },
      }),
    );
    // One transaction reads the current profile; the next contains both writes.
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
