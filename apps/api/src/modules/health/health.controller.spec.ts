import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('reports ok with db status', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
    })
      .useMocker((token) => {
        if (token === PrismaService) {
          return { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
        }
        return jest.fn();
      })
      .compile();

    const controller = moduleRef.get(HealthController);
    const result = await controller.check();

    expect(result.status).toBe('ok');
    expect(result.db).toBe('up');
  });
});
