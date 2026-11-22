import { RateLimiter } from '../../common/rate-limiter';
import { MediaController } from './media.controller';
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
