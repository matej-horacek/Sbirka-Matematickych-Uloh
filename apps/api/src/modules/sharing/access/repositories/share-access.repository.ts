export const SHARE_ACCESS_REPOSITORY = Symbol('SHARE_ACCESS_REPOSITORY');

/** One problem that uses an image. `assignment` tells whether an INLINE image is there or only in the result. */
export interface ImageUse {
  problemId: number;
  placement: 'BELOW' | 'RIGHT' | 'INLINE';
  assignment: string;
}

/** Ids a teacher share can point to. */
export interface ShareTargets {
  assetIds: number[];
  problemIds: number[];
  worksheetIds: number[];
}

/**
 * Read-only queries for ShareAccessService. Deleted rows, blocked rows and rows of banned authors are always left
 * out, so nothing is reached through them. Implementations: Mock…, Prisma…
 */
export interface ShareAccessRepository {
  /** The problems that use this image. */
  findImageUses(assetId: number): Promise<ImageUse[]>;
  /** The sets these problems are parts of. */
  findSetIds(problemIds: number[]): Promise<number[]>;
  /** The worksheets that have one of these problems as an item. */
  findWorksheetIds(problemIds: number[]): Promise<number[]>;
  /** Whether `userId` is a recipient of a teacher share of any of these items. */
  isAnySharedWith(targets: ShareTargets, userId: number): Promise<boolean>;
}
