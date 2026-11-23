import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { type SniffedImage, type UploadedImage, validateImageUpload } from './image-file';

/** Tenant transaction client, matching withTenant()'s callback parameter. */
type Tx = Prisma.TransactionClient;

/** A storage key is always `<uuid>.<ext>` on disk, or `db:<uuid>.<ext>` in db mode. */
const STORAGE_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,5}$/;

const DB_KEY_PREFIX = 'db:';

/**
 * Where uploaded bytes are persisted.
 *
 *  - `disk` (default): files under UPLOAD_DIR as before — the local/docker
 *    development path. The DB row keeps only `storageKey`.
 *  - `db`: the bytes are stored on the MediaAsset row itself (`bytes Bytes?`
 *    column). This exists because Vercel serverless functions have a READ-ONLY
 *    filesystem — `writeFile` under any cwd throws there. Postgres `bytea` is
 *    fine at the 5MB upload cap (see validateImageUpload), and Neon handles
 *    rows that size without issue. The signed-URL, magic-byte-sniffing and
 *    checksum flows are identical under both drivers.
 *
 * Read per call (not frozen at import) so tests and one-off scripts can flip
 * the driver with an env var.
 */
function storageDriver(): 'disk' | 'db' {
  return (process.env.STORAGE_DRIVER ?? (process.env.NODE_ENV === 'production' ? 'db' : 'disk')).trim().toLowerCase() === 'db' ? 'db' : 'disk';
}

export interface StoredAsset {
  id: string;
  kind: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  checksum: string;
  storageKey: string;
  createdAt: string;
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Wrap the full transaction promise so disk bytes are removed if the outer
   * transaction rejects after createAsset() has returned, including at commit.
   * The caller registers the persisted asset as soon as createAsset resolves.
   */
  async withAssetCleanup<T>(
    operation: (registerAsset: (asset: { campusId: string; storageKey: string }) => void) => Promise<T>,
  ): Promise<T> {
    let created: { campusId: string; storageKey: string } | null = null;
    try {
      return await operation((asset) => {
        created = asset;
      });
    } catch (error) {
      if (created) await this.removeBytes([created]).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Absolute path of the uploads root. Defaults to `<cwd>/uploads`; the API is
   * started from apps/api, so bytes land in apps/api/uploads — deliberately
   * OUTSIDE apps/web, so no static handler can ever serve them.
   */
  private root(): string {
    return resolve(process.env.UPLOAD_DIR ?? 'uploads');
  }

  private pathFor(campusId: string, storageKey: string): string {
    if (!STORAGE_KEY_PATTERN.test(storageKey)) {
      // Unreachable while keys are server-generated; kept so a future bug in
      // key construction can never become a path traversal.
      throw new Error(`Refusing to resolve an unsafe storage key: ${storageKey}`);
    }
    return join(this.root(), campusId, storageKey);
  }

  /**
   * Validates the upload, writes the bytes, then records the row.
   *
   * Disk mode writes the file first and removes it if the MediaAsset insert
   * fails. The controller also wraps the full withTenant() promise in
   * withAssetCleanup(), covering a later interactive-transaction commit failure.
   *
   * DB mode is simpler: the bytes are part of the row, so the single `create`
   * is atomic by construction — there is nothing to clean up on failure.
   * `storageKey` still records a unique, path-safe name (`db:<uuid>.<ext>`);
   * the `db:` prefix is a marker, never used to build a filesystem path.
   */
  async createAsset(
    tx: Tx,
    campusId: string,
    file: UploadedImage | undefined,
    kind: 'AVATAR' | 'CANDIDATE_PHOTO' | 'ELECTION_BANNER' | 'TASK_ATTACHMENT' | 'TASK_SUBMISSION',
    uploadedById: string | null,
  ): Promise<StoredAsset> {
    const validation = validateImageUpload(file);
    if ('reason' in validation) {
      throw new BadImageError(validation.reason);
    }
    const image: SniffedImage = validation.image;

    const checksum = createHash('sha256').update(file!.buffer).digest('hex');
    const storageKey =
      storageDriver() === 'db'
        ? `${DB_KEY_PREFIX}${randomUUID()}.${image.extension}`
        : `${randomUUID()}.${image.extension}`;

    const rowData = {
      campusId,
      kind,
      mimeType: image.mimeType,
      byteSize: file!.buffer.length,
      width: image.width,
      height: image.height,
      checksum,
      storageKey,
      // Kept for display only. Never used to build a path.
      originalName: file!.originalname?.slice(0, 255) ?? null,
      uploadedById,
    };

    if (storageDriver() === 'db') {
      // Bytes ride on the row — one write, no filesystem, nothing to undo.
      const asset = await tx.mediaAsset.create({ data: { ...rowData, bytes: file!.buffer } });
      return toStoredAsset(asset);
    }

    const directory = join(this.root(), campusId);

    await mkdir(directory, { recursive: true });
    const absolute = join(directory, storageKey);
    // A failed write may leave a partial file before createAsset() can
    // return the storage key to the controller's outer transaction guard.
    try {
      await writeFile(absolute, file!.buffer, { flag: 'wx' });
    } catch (error) {
      // EEXIST means wx did not open the target; preserve that pre-existing
      // asset instead of treating it as a partial file from this upload.
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        await rm(absolute, { force: true }).catch(() => undefined);
      }
      throw error;
    }

    try {
      const asset = await tx.mediaAsset.create({ data: rowData });
      return toStoredAsset(asset);
    } catch (error) {
      await rm(absolute, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Reads an asset's bytes. Caller has already enforced visibility — the
   * signed-URL route verifies the HMAC token and loads the row inside a
   * tenant transaction BEFORE calling this, so the driver itself re-checks
   * nothing (matching the disk driver, which also reads outside the tenant
   * transaction).
   *
   * The `tx` parameter is not optional, though: under the db driver the bytes
   * live on the MediaAsset row, and RLS hides that row from any client that
   * has not set `app.tenant_id` — a pooled read outside withTenant() would
   * 404 every asset. Reading through the same tenant transaction as the
   * lookup keeps both drivers on one rule: bytes follow the row's tenant.
   */
  async readBytes(
    asset: {
      id: string;
      campusId: string;
      storageKey: string;
    },
    tx: Tx,
  ): Promise<Buffer> {
    if (asset.storageKey.startsWith(DB_KEY_PREFIX)) {
      const row = await tx.mediaAsset.findUnique({
        where: { id: asset.id },
        select: { bytes: true },
      });
      const bytes = row?.bytes;
      if (bytes === null || bytes === undefined) {
        // A row without bytes (seeded demo assets, or an asset uploaded under
        // the other driver) is treated as absent rather than a 500 — same
        // contract as a missing file on disk.
        throw new NotFoundException('Media not found');
      }
      return bytes;
    }
    try {
      return await readFile(this.pathFor(asset.campusId, asset.storageKey));
    } catch {
      // Row without bytes: treat as absent rather than 500.
      throw new NotFoundException('Media not found');
    }
  }

  /**
   * Removes bytes for assets being deleted. Never fails the caller.
   * Under the db driver the bytes die with the row, so there is nothing to do.
   */
  async removeBytes(assets: Array<{ id?: string; campusId: string; storageKey: string }>): Promise<void> {
    await Promise.all(
      assets.map((asset) => {
        if (asset.storageKey.startsWith(DB_KEY_PREFIX)) return Promise.resolve();
        return rm(this.pathFor(asset.campusId, asset.storageKey), { force: true }).catch((error) => {
          this.logger.warn(`Could not remove media ${asset.storageKey}: ${String(error)}`);
        });
      }),
    );
  }

  /** Loads one asset inside a tenant transaction (RLS applies). */
  async findInTenant(tx: Tx, id: string) {
    return tx.mediaAsset.findFirst({ where: { id } });
  }
}

/** Thrown for a rejected upload so the controller can answer 400, not 500. */
export class BadImageError extends Error {}

function toStoredAsset(asset: {
  id: string;
  kind: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  checksum: string;
  storageKey: string;
  createdAt: Date;
}): StoredAsset {
  return {
    id: asset.id,
    kind: asset.kind,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize,
    width: asset.width,
    height: asset.height,
    checksum: asset.checksum,
    storageKey: asset.storageKey,
    createdAt: asset.createdAt.toISOString(),
  };
}
