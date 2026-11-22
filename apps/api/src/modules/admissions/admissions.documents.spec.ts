import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cleanupDocumentBytesOnFailure,
  type WrittenDocument,
} from './admissions.documents';

describe('cleanupDocumentBytesOnFailure', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ilearn-admissions-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function diskUpload(absolutePath: string): WrittenDocument {
    return {
      storageKey: 'applicant.pdf',
      absolutePath,
      checksum: 'test',
      byteSize: 9,
    };
  }

  it('removes a disk upload when a later transactional write fails', async () => {
    const absolutePath = join(directory, 'applicant.pdf');
    await writeFile(absolutePath, Buffer.from('%PDF-test'));
    const written = diskUpload(absolutePath);
    const failure = new Error('admission event insert failed');

    await expect(
      cleanupDocumentBytesOnFailure(async (registerWritten) => {
        registerWritten(written);
        throw failure;
      }),
    ).rejects.toBe(failure);

    await expect(readFile(absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removes a disk upload when the transaction rejects after its callback resolves', async () => {
    const absolutePath = join(directory, 'commit-failure.pdf');
    await writeFile(absolutePath, Buffer.from('%PDF-test'));
    const written = diskUpload(absolutePath);
    const failure = new Error('transaction commit failed');
    const transaction = Promise.resolve('callback completed').then(() => {
      throw failure;
    });

    await expect(
      cleanupDocumentBytesOnFailure(async (registerWritten) => {
        registerWritten(written);
        return transaction;
      }),
    ).rejects.toBe(failure);

    await expect(readFile(absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retains a disk upload when the full transaction succeeds', async () => {
    const absolutePath = join(directory, 'successful.pdf');
    const bytes = Buffer.from('%PDF-test');
    await writeFile(absolutePath, bytes);
    const written = diskUpload(absolutePath);

    await expect(
      cleanupDocumentBytesOnFailure(async (registerWritten) => {
        registerWritten(written);
        return 'committed';
      }),
    ).resolves.toBe('committed');

    await expect(readFile(absolutePath)).resolves.toEqual(bytes);
  });

  it('does not attempt filesystem cleanup for database-backed uploads', async () => {
    const written: WrittenDocument = {
      storageKey: 'db:applicant.pdf',
      absolutePath: null,
      checksum: 'test',
      byteSize: 9,
      bytes: Buffer.from('%PDF-test'),
    };

    await expect(
      cleanupDocumentBytesOnFailure(async (registerWritten) => {
        registerWritten(written);
        throw new Error('database transaction failed');
      }),
    ).rejects.toThrow('database transaction failed');
  });
});
