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

  it('removes a disk upload when a later transactional write fails', async () => {
    const absolutePath = join(directory, 'applicant.pdf');
    await writeFile(absolutePath, Buffer.from('%PDF-test'));
    const written: WrittenDocument = {
      storageKey: 'applicant.pdf',
      absolutePath,
      checksum: 'test',
      byteSize: 9,
    };
    const failure = new Error('admission event insert failed');

    await expect(
      cleanupDocumentBytesOnFailure(written, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    await expect(readFile(absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retains a disk upload when all transactional writes succeed', async () => {
    const absolutePath = join(directory, 'applicant.pdf');
    const bytes = Buffer.from('%PDF-test');
    await writeFile(absolutePath, bytes);
    const written: WrittenDocument = {
      storageKey: 'applicant.pdf',
      absolutePath,
      checksum: 'test',
      byteSize: bytes.length,
    };

    await expect(
      cleanupDocumentBytesOnFailure(written, async () => 'committed'),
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
      cleanupDocumentBytesOnFailure(written, async () => {
        throw new Error('database transaction failed');
      }),
    ).rejects.toThrow('database transaction failed');
  });
});
