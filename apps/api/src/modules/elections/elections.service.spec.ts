import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { ElectionsService } from './elections.service';

describe('ElectionsService audit transaction', () => {
  it('writes election audit evidence through the caller transaction', async () => {
    const audit = {
      writeInTransaction: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ElectionsService(
      {} as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    const tx = {} as Prisma.TransactionClient;
    const caller = {
      sub: 'actor-1',
      name: 'Election officer',
      email: 'officer@example.test',
    } as unknown as AuthUser;

    const auditIn = (
      service as unknown as {
        auditIn: (
          transaction: Prisma.TransactionClient,
          campusId: string,
          actor: AuthUser,
          action: string,
          entityId: string | null,
          meta?: Record<string, unknown>,
        ) => Promise<void>;
      }
    ).auditIn.bind(service);

    await auditIn(tx, 'campus-1', caller, 'election.ballot_cast', 'election-1', {
      receiptId: 'receipt-1',
    });

    expect(audit.writeInTransaction).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(tx, {
      campusId: 'campus-1',
      userId: 'actor-1',
      actorName: 'Election officer',
      action: 'election.ballot_cast',
      entity: 'Election',
      entityId: 'election-1',
      meta: { receiptId: 'receipt-1' },
    });
  });
});
