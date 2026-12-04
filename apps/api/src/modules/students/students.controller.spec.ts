import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { StudentsController } from './students.controller';

const CAMPUS_ID = 'campus-finance-search';

async function buildController() {
  const findMany = jest.fn().mockResolvedValue([]);
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    student: { findMany },
  };
  const transaction = jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx));
  const moduleRef = await Test.createTestingModule({
    controllers: [StudentsController],
  })
    .useMocker((token) => {
      if (token === PrismaService) return { $transaction: transaction };
      return jest.fn();
    })
    .compile();

  return {
    controller: moduleRef.get(StudentsController),
    findMany,
    transaction,
    executeRaw: tx.$executeRaw,
  };
}

function inCampus<T>(fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run({ campusId: CAMPUS_ID }, fn);
}

describe('StudentsController — finance directory search', () => {
  it('preserves the bounded legacy directory query when q is omitted', async () => {
    const { controller, findMany, executeRaw, transaction } = await buildController();

    await inCampus(() => controller.list());

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(executeRaw.mock.calls[0][0][0]).toContain('SELECT set_config');
    expect(executeRaw.mock.calls[0][1]).toBe(CAMPUS_ID);
    expect(findMany).toHaveBeenCalledWith({
      where: undefined,
      include: { person: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });

  it('searches LRN and one-word first/last names case-insensitively', async () => {
    const { controller, findMany } = await buildController();

    await inCampus(() => controller.list('  136501234567  '));

    expect(findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { lrn: { contains: '136501234567', mode: 'insensitive' } },
          {
            OR: [
              { person: { is: { firstName: { contains: '136501234567', mode: 'insensitive' } } } },
              { person: { is: { lastName: { contains: '136501234567', mode: 'insensitive' } } } },
            ],
          },
        ],
      },
      include: { person: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });

  it('matches every token in a multiword learner name across first and last names', async () => {
    const { controller, findMany } = await buildController();

    await inCampus(() => controller.list('  Maria   Santos  '));

    expect(findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { lrn: { contains: 'Maria   Santos', mode: 'insensitive' } },
          {
            AND: [
              {
                OR: [
                  { person: { is: { firstName: { contains: 'Maria', mode: 'insensitive' } } } },
                  { person: { is: { lastName: { contains: 'Maria', mode: 'insensitive' } } } },
                ],
              },
              {
                OR: [
                  { person: { is: { firstName: { contains: 'Santos', mode: 'insensitive' } } } },
                  { person: { is: { lastName: { contains: 'Santos', mode: 'insensitive' } } } },
                ],
              },
            ],
          },
        ],
      },
      include: { person: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });

  it('truncates oversized search input before constructing the database filter', async () => {
    const { controller, findMany } = await buildController();
    const query = 'A'.repeat(140);
    const bounded = 'A'.repeat(100);

    await inCampus(() => controller.list(query));

    const where = findMany.mock.calls[0][0].where;
    expect(where.OR[0].lrn.contains).toBe(bounded);
    expect(where.OR[1].OR[0].person.is.firstName.contains).toBe(bounded);
    expect(findMany.mock.calls[0][0].take).toBe(100);
  });
});
