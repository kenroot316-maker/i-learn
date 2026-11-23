import { PrismaService } from '../../common/prisma.service';
import { MediaService } from './media.service';

describe('MediaService transaction upload cleanup', () => {
  it('removes a registered disk asset when the transaction rejects after callback resolution', async () => {
    const service = new MediaService({} as unknown as PrismaService);
    const removeBytes = jest.spyOn(service, 'removeBytes').mockResolvedValue(undefined);
    const asset = { campusId: 'campus-1', storageKey: 'asset-1.png' };
    const failure = new Error('transaction commit failed');
    const transaction = Promise.resolve('callback completed').then(() => {
      throw failure;
    });

    await expect(
      service.withAssetCleanup(async (registerAsset) => {
        registerAsset(asset);
        return transaction;
      }),
    ).rejects.toBe(failure);

    expect(removeBytes).toHaveBeenCalledWith([asset]);
  });

  it('keeps a registered asset when the full transaction succeeds', async () => {
    const service = new MediaService({} as unknown as PrismaService);
    const removeBytes = jest.spyOn(service, 'removeBytes').mockResolvedValue(undefined);
    const asset = { campusId: 'campus-1', storageKey: 'asset-2.png' };

    await expect(
      service.withAssetCleanup(async (registerAsset) => {
        registerAsset(asset);
        return 'committed';
      }),
    ).resolves.toBe('committed');

    expect(removeBytes).not.toHaveBeenCalled();
  });

  it('does not attempt cleanup when failure happens before any asset was written', async () => {
    const service = new MediaService({} as unknown as PrismaService);
    const removeBytes = jest.spyOn(service, 'removeBytes').mockResolvedValue(undefined);
    const failure = new Error('validation failed');

    await expect(
      service.withAssetCleanup(async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(removeBytes).not.toHaveBeenCalled();
  });
});
