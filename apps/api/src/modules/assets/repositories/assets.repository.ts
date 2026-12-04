import type {AssetRow} from '../../../database/mock-database.js';

export type NewAsset = Omit<AssetRow, 'id' | 'createdAt'>;

export const ASSETS_REPOSITORY = Symbol('ASSETS_REPOSITORY');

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
  /** One page of the user's assets that are not soft-deleted, newest first. */
  findMany(userId: number, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number }>;

}
