import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDisk, StorageDisk, StorageFileNotFoundError } from '@nestjs/storage';
import type { Asset, AssetPage, Publication } from '@matematika/contracts';
import { ASSETS_REPOSITORY, type AssetsRepository, type NewAssetCopy } from '../repositories/assets.repository.js';
import type { AssetRow, PublishStatus } from '../../../database/mock-database.js';
import { isWorkingRow } from '../../publication-links/domain/working-row.js';
import { toPublication } from '../../publication-links/mappers/publication.mapper.js';
import { PublicationLinksService } from '../../publication-links/publication-links.service.js';
import type { UploadedImage } from '../../../common/pipes/file-type.pipe.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import type { ListAssetsQuery } from '../dto/list-assets.query.js';
import { nameFromFilename, type UpdateAssetBody } from '../dto/asset-name.js';
import { toAsset } from '../mappers/asset.mapper.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { cleanImage } from '../../../common/utils/clean-image.js';
import { encodeId } from '../../../common/utils/ids.js';
import { sourceForCopy } from '../../problems/domain/copy-rules.js';
import { OWN_SOURCE } from '../../publication/domain/source-rules.js';
import { ShareAccessService } from '../../sharing/access/services/share-access.service.js';
import { UsersService } from '../../users/services/users.service.js';

/** What GET /assets/{id}/content sends: either "your cached copy is still good" or the file itself. */
export type AssetContent =
  | { notModified: true; etag: string }
  | {
      notModified: false;
      etag: string;
      body: Readable;
      mimeType: AssetRow['mimeType'];
      sizeBytes: number;
      filename: string;
    };

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepository,
    @InjectDisk() private readonly disk: StorageDisk,
    private readonly links: PublicationLinksService,
    private readonly users: UsersService,
    private readonly shareAccess: ShareAccessService,
  ) {}

  /**
   * Removes hidden data (EXIF), writes the file to the disk, then its DB record. `image` was already checked by
   * FileTypeValidationPipe. The size and hash describe the stored file, not the uploaded one.
   * `name` missing = the uploaded file's name without its extension.
   */
  async upload(image: UploadedImage, userId: number, name?: string): Promise<Asset> {
    const buffer = await cleanImage(image.file.buffer, image.mimeType);
    const storageKey = `assets/${randomUUID()}.${image.ext}`;
    await this.disk.put(storageKey, buffer);
    try {
      const row = await this.repo.insert({
        storageKey,
        name: name ?? nameFromFilename(image.file.originalname),
        mimeType: image.mimeType,
        sizeBytes: buffer.length,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        status: 'READY',
        uploadedBy: userId,
        deletedAt: null,
      });
      return toAsset(row, null); // a new image was never published
    } catch (err) {
      await this.disk.delete(storageKey).catch(() => {}); // don't leave an orphan file
      throw err;
    }
  }

  /**
   * POST /assets/{id}/copy: anyone who can see the image gets a new working image of their own (PRIVATE) that
   * shares the stored file (D-58: files are never duplicated). Same rule as copying a problem: an image without a
   * source counts as OWN; OWN → LICENSED_USE citing the uploader, the licence is inherited. Copying your own image
   * keeps your source (none stays none).
   */
  async copy(user: CurrentUserData, id: number): Promise<Asset> {
    const row = await this.insertLibraryCopy(user.id, await this.findVisible(user, id));
    return toAsset(row, null); // a new working image was never published
  }

  private async insertLibraryCopy(userId: number, original: AssetRow): Promise<AssetRow> {
    const callerOwns = original.uploadedBy === userId;
    let source = original.source;
    if (!callerOwns || source !== null) {
      const uploader = (await this.users.refsByIds([original.uploadedBy])).get(original.uploadedBy);
      source = sourceForCopy(original.source ?? OWN_SOURCE, uploader?.displayName ?? '?', callerOwns);
    }
    return this.repo.insertCopy({
      storageKey: original.storageKey,
      name: original.name,
      mimeType: original.mimeType,
      sizeBytes: original.sizeBytes,
      sha256: original.sha256,
      status: original.status,
      uploadedBy: userId,
      publishStatus: 'PRIVATE',
      source,
      deletedAt: null,
    });
  }

  /** GET /assets: one page of the user's own library (scope=mine) or of the public library (scope=public). */
  async getAllAssets(user: CurrentUserData, q: ListAssetsQuery): Promise<AssetPage> {
    const filter = q.scope === 'public' ? 'public' : { uploadedBy: user.id };
    const { rows, total } = await this.repo.findMany(filter, q.page, q.limit);
    return { items: rows.map((r) => toAsset(r)), meta: { page: q.page, limit: q.limit, total } };
  }

  /** GET /assets/{id}: the uploader, anyone when it is a PUBLISHED public copy, or a share recipient; otherwise 404. */
  async get(user: CurrentUserData, id: number): Promise<Asset> {
    return this.detail(await this.findVisible(user, id), user);
  }

  /** PATCH /assets/{id}: renames a working image; uploader only (404 otherwise), a public copy → 403. */
  async rename(user: CurrentUserData, id: number, body: UpdateAssetBody): Promise<Asset> {
    await this.findOwnWorking(user, id);
    const row = await this.repo.rename(id, user.id, body.name);
    if (!row) throw ApiError.notFound();
    return this.detail(row, user);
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
   * `revocable`: seen only through a teacher share, which can end, so the browser must ask again each time.
   */
  async content(
    user: CurrentUserData,
    id: number,
    ifNoneMatch: string | undefined,
  ): Promise<{ content: AssetContent; revocable: boolean }> {
    const row = await this.findVisible(user, id);
    const revocable = isWorkingRow(row) && row.uploadedBy !== user.id;
    return { content: await this.open(row, ifNoneMatch), revocable };
  }

  private async open(row: AssetRow, ifNoneMatch: string | undefined): Promise<AssetContent> {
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

  // ---------- facade for other modules (problems) ----------

  /** Whether the image is in the caller's own library (GET /assets): uploaded by them, live, not a public copy. */
  async isInLibrary(user: CurrentUserData, id: number): Promise<boolean> {
    const row = await this.repo.findById(id, user.id);
    return row !== undefined && isWorkingRow(row);
  }

  /** Those of `ids` that are in the user's own library (as isInLibrary). */
  async libraryIds(userId: number, ids: number[]): Promise<Set<number>> {
    const rows = [...(await this.rowsByIds(ids)).values()];
    return new Set(rows.filter((r) => r.uploadedBy === userId && isWorkingRow(r)).map((r) => r.id));
  }

  /**
   * The user's own image with the same stored file as `original`, for a copied problem: one they already have, else
   * a new copy, so copying many problems with the same image doesn't fill the library with duplicates.
   * No access check: the caller has already decided that the user may copy the problem.
   */
  async ownCopyOf(userId: number, original: AssetRow): Promise<number> {
    if (original.uploadedBy === userId && isWorkingRow(original)) return original.id;
    const existing = await this.repo.findWorkingByStorageKey(userId, original.storageKey);
    return (existing ?? (await this.insertLibraryCopy(userId, original))).id;
  }

  // ---------- facade for other modules (student links) ----------

  /** The file of a live image, WITHOUT an access check: the caller has already decided who may see it. */
  async contentUnchecked(id: number, ifNoneMatch: string | undefined): Promise<AssetContent> {
    const row = (await this.rowsByIds([id])).get(id);
    if (!row || row.publishStatus === 'BLOCKED') throw ApiError.notFound();
    return this.open(row, ifNoneMatch);
  }

  // ---------- facade for other modules (publication) ----------

  /** The caller's own working image: 404 when missing or foreign, 403 on a public copy. */
  async findOwnWorking(user: CurrentUserData, id: number): Promise<AssetRow> {
    const row = await this.repo.findById(id, user.id);
    if (!row) throw ApiError.notFound();
    if (!isWorkingRow(row)) {
      throw ApiError.forbidden('This is a public copy. Change your own image and publish it again.');
    }
    return row;
  }

  /** Live images by id (no owner check); missing ids are left out. */
  async rowsByIds(ids: number[]): Promise<Map<number, AssetRow>> {
    return new Map((await this.repo.findByIds([...new Set(ids)])).map((a) => [a.id, a]));
  }

  insertCopy(data: NewAssetCopy): Promise<AssetRow> {
    return this.repo.insertCopy(data);
  }

  updateRow(id: number, data: Partial<Pick<AssetRow, 'name' | 'publishStatus'>>): Promise<AssetRow> {
    return this.repo.update(id, data);
  }

  setStatus(id: number, status: PublishStatus): Promise<AssetRow> {
    return this.repo.update(id, { publishStatus: status });
  }

  /** Public copies, newest first (admins; `statuses` picks which). */
  listPublicCopies(statuses: readonly PublishStatus[], page: number, limit: number) {
    return this.repo.findMany({ publicCopies: statuses }, page, limit);
  }

  async detailFor(user: CurrentUserData, id: number): Promise<Asset> {
    return this.get(user, id);
  }

  // ---------- helpers ----------

  /**
   * The uploader's live image, a PUBLISHED public copy, or one shared with the caller, also as a part of a shared
   * problem, set or worksheet (D-70); otherwise 404 (missing and foreign look the same).
   */
  private async findVisible(user: CurrentUserData, id: number): Promise<AssetRow> {
    const row = (await this.rowsByIds([id])).get(id);
    if (!row) throw ApiError.notFound();
    if (row.uploadedBy === user.id) return row;
    if (user.role === 'ADMIN' && !isWorkingRow(row)) return row; // admins see blocked and withdrawn ones too
    if (await this.users.isBanned(row.uploadedBy)) throw ApiError.notFound(); // D-66
    if (row.publishStatus === 'PUBLISHED') return row;
    if (await this.shareAccess.isSharedWithTeacher({ type: 'ASSET', id: row.id }, user.id)) return row;
    throw ApiError.notFound();
  }

  private async detail(row: AssetRow, user: CurrentUserData): Promise<Asset> {
    return toAsset(row, await this.publication(row, user));
  }

  /** The `publication` block: only for the uploader of a working image. Up to date = same name (D-58). */
  private async publication(row: AssetRow, user: CurrentUserData): Promise<Publication | null | undefined> {
    if (row.uploadedBy !== user.id || !isWorkingRow(row)) return undefined;
    const link = await this.links.findByWorkingId('asset', row.id);
    if (!link) return null;
    const publicCopy = (await this.rowsByIds([link.publicId])).get(link.publicId);
    if (!publicCopy) return null;
    // Images have no version (a file never changes): 1 stands for "the only one".
    return toPublication(link, { ...publicCopy, version: 1 }, publicCopy.name === row.name);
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
