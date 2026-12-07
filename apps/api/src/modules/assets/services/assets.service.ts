import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDisk, StorageDisk, StorageFileNotFoundError } from '@nestjs/storage';
import type { Asset, AssetPage } from '@matematika/contracts';
import { ASSETS_REPOSITORY, type AssetsRepository } from '../repositories/assets.repository.js';
import type { AssetRow } from '../../../database/mock-database.js';
import type { UploadedImage } from '../../../common/pipes/file-type.pipe.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import type { ListAssetsQuery } from '../dto/list-assets.query.js';
import { nameFromFilename, type UpdateAssetBody } from '../dto/asset-name.js';
import { toAsset } from '../mappers/asset.mapper.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { encodeId } from '../../../common/utils/ids.js';

/** What GET /assets/{id}/content sends: either "your cached copy is still good" or the file itself. */
export type AssetContent =
  | { notModified: true; etag: string }
  | { notModified: false; etag: string; body: Readable; mimeType: AssetRow['mimeType']; sizeBytes: number; filename: string };

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepository,
    @InjectDisk() private readonly disk: StorageDisk,
  ) {}

  /**
   * Writes the file to the disk, then its DB record. `image` was already checked by FileTypeValidationPipe.
   * `name` missing = the uploaded file's name without its extension.
   */
  async upload(image: UploadedImage, userId: number, name?: string): Promise<Asset> {
    const { buffer, size, originalname } = image.file;
    const storageKey = `assets/${randomUUID()}.${image.ext}`;
    await this.disk.put(storageKey, buffer);
    try {
      const row = await this.repo.insert({
        storageKey,
        name: name ?? nameFromFilename(originalname),
        mimeType: image.mimeType,
        sizeBytes: size,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        status: 'READY',
        uploadedBy: userId,
        deletedAt: null,
      });
      return toAsset(row);
    } catch (err) {
      await this.disk.delete(storageKey).catch(() => {}); // don't leave an orphan file
      throw err;
    }
  }

  /** GET /assets: one page of the user's own library, newest first. */
  async getAllAssets(user: CurrentUserData, q: ListAssetsQuery): Promise<AssetPage> {
    const { rows, total } = await this.repo.findMany(user.id, q.page, q.limit);
    return { items: rows.map(toAsset), meta: { page: q.page, limit: q.limit, total } };
  }

  /** GET /assets/{id}: uploader only, anyone else gets 404. */
  async get(user: CurrentUserData, id: number): Promise<Asset> {
    return toAsset(await this.findOwn(user, id));
  }

  /** PATCH /assets/{id}: renames; uploader only, anyone else gets 404. */
  async rename(user: CurrentUserData, id: number, body: UpdateAssetBody): Promise<Asset> {
    const row = await this.repo.rename(id, user.id, body.name);
    if (!row) throw ApiError.notFound();
    return toAsset(row);
  }

  /**
   * DELETE /assets/{id}: soft delete (deleted_at); uploader only, anyone else gets 404.
   * The file stays on the disk for a later cleanup. Attachments are not handled yet.
   */
  async delete(user: CurrentUserData, id: number): Promise<void> {
    if (!(await this.repo.softDelete(id, user.id))) throw ApiError.notFound();
  }

  /**
   * GET /assets/{id}/content. Same access rule as get(). A stored file never changes, so its sha256
   * is a stable ETag: when the browser already has it (If-None-Match), the file is not opened at all.
   */
  async content(user: CurrentUserData, id: number, ifNoneMatch: string | undefined): Promise<AssetContent> {
    const row = await this.findOwn(user, id);
    const etag = `"${row.sha256}"`;
    if (etagMatches(ifNoneMatch, etag)) return { notModified: true, etag };

    let body: Readable;
    try {
      body = (await this.disk.get(row.storageKey)).body;
    } catch (err) {
      if (!(err instanceof StorageFileNotFoundError)) throw err;
      // The DB says the file exists but the disk does not have it: a bug or a lost volume, worth a log.
      this.logger.error(`Asset ${row.id}: file ${row.storageKey} is missing on the storage disk.`);
      throw ApiError.notFound();
    }

    return {
      notModified: false,
      etag,
      body,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      filename: `${encodeId(row.id)}${path.posix.extname(row.storageKey)}`,
    };
  }

  /** The asset if `user` uploaded it and it is not deleted; otherwise 404 (missing and foreign look the same). */
  private async findOwn(user: CurrentUserData, id: number): Promise<AssetRow> {
    const row = await this.repo.findById(id, user.id);
    if (!row) throw ApiError.notFound();
    return row;
  }
}

/** If-None-Match may list several ETags, use the weak form (W/"…") or be "*". */
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((tag) => {
    const t = tag.trim();
    return t === '*' || t.replace(/^W\//, '') === etag;
  });
}
