/**
 * Document validation + storage for applicant uploads.
 *
 * WHY THIS EXISTS SEPARATELY FROM `media.service.ts`
 * The media pipeline only ever accepts images — `validateImageUpload` rejects a
 * PDF outright, and its `createAsset` kind parameter is a closed union that has
 * no applicant-document member. Admissions must accept PDFs (most DepEd
 * documents arrive as scans of paper forms), so the type gate is widened here.
 * The image half is NOT reimplemented: `sniffImage` and `MAX_IMAGE_BYTES` are
 * imported from the media module, so a JPEG is judged by exactly the same bytes
 * as a student photo. Only the PDF arm is new.
 *
 * Everything is decided from the file's own bytes. The client's Content-Type,
 * the filename, and above all the file EXTENSION are never consulted: renaming
 * `payload.svg` to `payload.jpg` changes nothing here, which is the whole point.
 *
 * SVG is rejected — it is a script-bearing document, not a picture, and this
 * pipeline feeds documents back to families and staff in a browser.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MAX_IMAGE_BYTES, type UploadedImage, sniffImage } from '../media/image-file';

/** Documents share the image ceiling: 5 MiB. */
export const MAX_DOCUMENT_BYTES = MAX_IMAGE_BYTES;

/**
 * The shape multer hands the admissions routes. It is byte-for-byte the media
 * module's `UploadedImage` (same `{ buffer, size, mimetype, originalname }`),
 * re-exported under a name that says what this pipeline stores — a document,
 * not a picture. Aliasing rather than re-declaring keeps the two pipelines
 * validated by the same code path with no second interface to drift.
 */
export type UploadedDocument = UploadedImage;

export type ApplicantDocumentMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

export interface SniffedDocument {
  mimeType: ApplicantDocumentMime;
  /** Canonical extension, derived from the sniffed type — never from the name. */
  extension: string;
  width: number | null;
  height: number | null;
  /** PDFs are served as an attachment and never rendered inline. */
  isPdf: boolean;
}

export type DocumentSniffResult =
  | { ok: true; document: SniffedDocument }
  /** `tooLarge` distinguishes a 413 from a 415 without re-parsing the message. */
  | { ok: false; reason: string; tooLarge?: boolean };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

function hasPdfMagic(buffer: Buffer): boolean {
  if (buffer.length < PDF_MAGIC.length) return false;
  for (let i = 0; i < PDF_MAGIC.length; i += 1) {
    if (buffer[i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

export function sniffDocument(buffer: Buffer): DocumentSniffResult {
  if (buffer.length === 0) return { ok: false, reason: 'The file is empty.' };

  // The PDF header has to be at byte zero. A PDF preceded by HTML or a script
  // tag is a polyglot, and browsers happily sniff the leading tag.
  if (hasPdfMagic(buffer)) {
    return {
      ok: true,
      document: {
        mimeType: 'application/pdf',
        extension: 'pdf',
        width: null,
        height: null,
        isPdf: true,
      },
    };
  }

  const image = sniffImage(buffer);
  if ('image' in image) {
    return {
      ok: true,
      document: {
        mimeType: image.image.mimeType,
        extension: image.image.extension,
        width: image.image.width,
        height: image.image.height,
        isPdf: false,
      },
    };
  }
  return { ok: false, reason: image.reason };
}

/**
 * Size + type gate, failing on the cheapest check first. The declared size is
 * checked before the real one because multer has already streamed the bytes and
 * an early rejection avoids reading a large buffer.
 */
export function validateDocumentUpload(file: UploadedImage | undefined): DocumentSniffResult {
  if (!file) return { ok: false, reason: 'No file was uploaded.' };
  if (file.size > MAX_DOCUMENT_BYTES || file.buffer.length > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      tooLarge: true,
      reason: `Documents must be ${Math.floor(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB or smaller.`,
    };
  }
  return sniffDocument(file.buffer);
}

/** Same `<uuid>.<ext>` layout as the media module, so serving can reuse it. */
const STORAGE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,5}$/;

const DB_KEY_PREFIX = 'db:';

function documentsStorageDriver(): 'disk' | 'db' {
  return (process.env.STORAGE_DRIVER ?? (process.env.NODE_ENV === 'production' ? 'db' : 'disk')).trim().toLowerCase() === 'db' ? 'db' : 'disk';
}

export interface WrittenDocument {
  storageKey: string;
  /** Absolute path, returned so the caller can undo the write if the row fails. */
  absolutePath: string | null;
  /** Present when the production-safe Postgres bytea driver is active. */
  bytes?: Buffer;
  checksum: string;
  byteSize: number;
}

/** Uploads root — identical resolution to `MediaService.root()`. */
export function documentsRoot(): string {
  return resolve(process.env.UPLOAD_DIR ?? 'uploads');
}

/**
 * Writes bytes under `<root>/<campusId>/<uuid>.<ext>`.
 *
 * The caller records the `MediaAsset` row and calls `removeDocumentBytes` if that
 * row fails, so a database error cannot leave a row pointing at nothing. An
 * orphaned file is recoverable; a dangling row is not.
 */
export async function writeDocumentBytes(
  campusId: string,
  buffer: Buffer,
  extension: string,
): Promise<WrittenDocument> {
  const filename = `${randomUUID()}.${extension}`;
  if (!STORAGE_KEY_PATTERN.test(filename)) {
    throw new Error(`Refusing to write an unsafe storage key: ${filename}`);
  }
  const checksum = createHash('sha256').update(buffer).digest('hex');

  // Vercel's serverless filesystem is read-only and ephemeral. In production,
  // keep applicant documents in the existing MediaAsset.bytes bytea column so
  // uploads survive cold starts and deployments. Local/Docker keeps disk mode.
  if (documentsStorageDriver() === 'db') {
    return {
      storageKey: `${DB_KEY_PREFIX}${filename}`,
      absolutePath: null,
      bytes: buffer,
      checksum,
      byteSize: buffer.length,
    };
  }

  const directory = join(documentsRoot(), campusId);
  await mkdir(directory, { recursive: true });
  const absolutePath = join(directory, filename);
  // `wx` — never overwrite. The key is a fresh UUID, so a collision is a bug.
  // A failed write can still leave a partial file behind, before the outer
  // transaction compensation has had a chance to register this path.
  try {
    await writeFile(absolutePath, buffer, { flag: 'wx' });
  } catch (error) {
    // EEXIST means wx never opened our target; it belongs to an existing
    // asset and must not be removed as if it were a partial write.
    if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') {
      await rm(absolutePath, { force: true }).catch(() => undefined);
    }
    throw error;
  }
  return { storageKey: filename, absolutePath, checksum, byteSize: buffer.length };
}


/**
 * Wrap the full transaction promise and remove a disk upload if any part of
 * that transaction fails, including a commit failure after its callback has
 * resolved. The caller registers the written file immediately after the disk
 * write succeeds. Cleanup is best-effort and never replaces the original
 * database error. DB-backed uploads have no filesystem path to compensate.
 */
export async function cleanupDocumentBytesOnFailure<T>(
  operation: (registerWritten: (written: WrittenDocument) => void) => Promise<T>,
): Promise<T> {
  const written: WrittenDocument[] = [];
  try {
    return await operation((document) => {
      written.push(document);
    });
  } catch (error) {
    for (const document of written) {
      if (document.absolutePath) {
        await rm(document.absolutePath, { force: true }).catch(() => undefined);
      }
    }
    throw error;
  }
}
