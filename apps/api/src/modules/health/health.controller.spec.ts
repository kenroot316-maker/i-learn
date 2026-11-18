import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  const queryRaw = jest.fn();

  async function controller() {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
    })
      .useMocker((token) => {
        if (token === PrismaService) return { $queryRaw: queryRaw };
        return jest.fn();
      })
      .compile();
    return moduleRef.get(HealthController);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);
  });

  it('reports ready when the database can answer a probe', async () => {
    const health = await controller();
    const result = await health.check();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('i-learn-api');
    expect(result.db).toBe('up');
  });

  it('returns the same database readiness contract on /ready', async () => {
    const health = await controller();
    expect((await health.ready()).db).toBe('up');
  });

  it('fails readiness with HTTP 503 when the database is unavailable', async () => {
    queryRaw.mockRejectedValueOnce(new Error('database unavailable'));
    const health = await controller();

    await expect(health.check()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(health.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('keeps liveness healthy without attempting a database connection', async () => {
    const health = await controller();
    const result = health.live();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('i-learn-api');
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
