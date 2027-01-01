import type {AssetRow, PublishStatus} from '../../../database/mock-database.js';

/** A new upload is always a PRIVATE working row without a content_source; the repository sets both. */
export type NewAsset = Omit<AssetRow, 'id' | 'createdAt' | 'publishStatus' | 'source'>;

/** A public copy (D-58): everything is given, including its status and its own source. */
export type NewAssetCopy = Omit<AssetRow, 'id' | 'createdAt'>;

export const ASSETS_REPOSITORY = Symbol('ASSETS_REPOSITORY');

/** Which list: one user's own library, or the public library. */
export type AssetListFilter = { uploadedBy: number } | { publicCopies: readonly PublishStatus[] } | 'public';

// export interface AssetFilter {
//   authorId?: number;
//   publishStatus?: ProblemRow['publishStatus'];
//   /** Problem has at least one of these tags. */
//   tagIds?: number[];
//   /** Problem is in at least one of these chapters (already expanded to descendants). */
//   chapterIds?: number[];
//   languageCode?: string;
// }

/** Data access for uploaded images. Only queries, no decisions. Implementations: Mock…, Prisma… */
export interface AssetsRepository {
  /** The asset with this id, only if `userId` uploaded it; otherwise undefined (missing and foreign look the same). */
  findById(id: number, userId: number): Promise<AssetRow | undefined>;
  /** Creates the DB record of an asset. The file itself is written to storage by the service, not here. */
  insert(data: NewAsset): Promise<AssetRow>;
  /** Soft deletes an asset. It stays in the DB with deleted_at and in the storage. File will be deleted by a cleanup process if it is not used.**/
  /** Only an asset `userId` uploaded. False when there was nothing to delete (missing, foreign or already deleted). */
  softDelete(id: number, userId: number): Promise<boolean>;
  /** Renames an asset `userId` uploaded. Undefined when there is no such asset (missing, foreign or deleted). */
  rename(id: number, userId: number, name: string): Promise<AssetRow | undefined>;
  /**
   * One page of live (not soft-deleted) assets, newest first: `{ uploadedBy }` = that user's working assets
   * (D-55: never public copies), `'public'` = the PUBLISHED public copies of everyone who is not banned (D-66),
   * `{ publicCopies }` = everyone's public copies with these statuses (admins).
   */
  findMany(filter: AssetListFilter, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number }>;
  /** The live asset if `userId` uploaded it, it is PUBLISHED, or it is shared with them (teacher share); otherwise undefined. */
  findVisible(id: number, userId: number): Promise<AssetRow | undefined>;
  /** Live assets by id, no owner check (the publication service reads public copies). */
  findByIds(ids: number[]): Promise<AssetRow[]>;
  /** The user's live working asset with this stored file, if they have one. */
  findWorkingByStorageKey(userId: number, storageKey: string): Promise<AssetRow | undefined>;
  /** A public copy: shares the stored file of its working row; its source is a new content_source row. */
  insertCopy(data: NewAssetCopy): Promise<AssetRow>;
  /** Patches a public copy's name and status. */
  update(id: number, data: Partial<Pick<AssetRow, 'name' | 'publishStatus'>>): Promise<AssetRow>;

}
