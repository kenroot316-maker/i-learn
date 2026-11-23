import { PrismaService } from '../../common/prisma.service';
import { RateLimiter } from '../../common/rate-limiter';
import { tenantStorage } from '../../common/tenant-context';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { signMediaToken } from './media-signing';

describe('MediaController signed asset serving', () => {
  beforeEach(() => RateLimiter.reset());

  it('caps signed media downloads before performing tenant reads', async () => {
    const asset = {
      id: 'asset-1',
      campusId: 'campus-1',
      kind: 'AVATAR',
      mimeType: 'image/png',
      storageKey: 'db:asset.png',
    };
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const media = {
      findInTenant: jest.fn().mockResolvedValue(asset),
      readBytes: jest.fn().mockResolvedValue(Buffer.from('image-bytes')),
    };
    const controller = new MediaController(prisma as never, media as never);
    const token = signMediaToken({ assetId: asset.id, campusId: asset.campusId });
    const req = { ip: '198.51.100.42', socket: { remoteAddress: '10.0.0.5' } };
    const res = { set: jest.fn() };

    for (let attempt = 0; attempt < 300; attempt += 1) {
      await controller.serve(asset.id, token, req as never, res as never);
    }

    await expect(
      controller.serve(asset.id, token, req as never, res as never),
    ).rejects.toMatchObject({ status: 429 });

    expect(prisma.$transaction).toHaveBeenCalledTimes(300);
    expect(media.findInTenant).toHaveBeenCalledTimes(300);
    expect(media.readBytes).toHaveBeenCalledTimes(300);
  });
});

describe('MediaController upload transaction compensation', () => {
  const asset = {
    id: 'asset-1',
    kind: 'AVATAR',
    mimeType: 'image/png',
    byteSize: 8,
    width: 1,
    height: 1,
    checksum: 'checksum',
    storageKey: 'asset-1.png',
    createdAt: new Date('2026-11-22T00:00:00.000Z').toISOString(),
  };
  const caller = {
    sub: 'faculty-1',
    role: 'FACULTY',
    campusId: 'campus-1',
    name: 'Faculty member',
    email: 'faculty@example.test',
  };
  const file = {
    buffer: Buffer.from('png-bytes'),
    size: 8,
    mimetype: 'image/png',
    originalname: 'avatar.png',
  };

  it('removes the created asset when the tenant transaction fails at commit', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const failure = new Error('transaction commit failed');
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => {
        await callback(tx);
        throw failure;
      }),
    };
    const media = new MediaService(prisma as unknown as PrismaService);
    jest.spyOn(media, 'createAsset').mockResolvedValue(asset);
    const removeBytes = jest.spyOn(media, 'removeBytes').mockResolvedValue(undefined);
    const controller = new MediaController(prisma as never, media);

    await tenantStorage.run({ campusId: 'campus-1' }, async () => {
      await expect(controller.upload(file as never, undefined, { user: caller as never }))
        .rejects.toBe(failure);
    });

    expect(media.createAsset).toHaveBeenCalledTimes(1);
    expect(removeBytes).toHaveBeenCalledWith([{ campusId: 'campus-1', storageKey: 'asset-1.png' }]);
  });

  it('retains the asset when the tenant transaction commits successfully', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const media = new MediaService(prisma as unknown as PrismaService);
    jest.spyOn(media, 'createAsset').mockResolvedValue(asset);
    const removeBytes = jest.spyOn(media, 'removeBytes').mockResolvedValue(undefined);
    const controller = new MediaController(prisma as never, media);

    await tenantStorage.run({ campusId: 'campus-1' }, async () => {
      await expect(controller.upload(file as never, undefined, { user: caller as never }))
        .resolves.toEqual(asset);
    });

    expect(media.createAsset).toHaveBeenCalledTimes(1);
    expect(removeBytes).not.toHaveBeenCalled();
  });
});
