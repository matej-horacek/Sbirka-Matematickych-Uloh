import type { AttachmentRow, ProblemRevisionRow, ProblemRow, PublishStatus } from '../../../database/mock-database.js';

export const PROBLEMS_REPOSITORY = Symbol('PROBLEMS_REPOSITORY');

// Moved to common/utils/position.ts (worksheet items use it too); re-exported so imports here keep working.
export { comparePositions } from '../../../common/utils/position.js';

export type NewProblem = Omit<ProblemRow, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>;
export type NewProblemRevision = Omit<ProblemRevisionRow, 'id' | 'createdAt'>;
/** An attachment without its problem id (the problem is given separately). */
export type AttachmentData = Omit<AttachmentRow, 'problemId'>;

export interface ProblemFilter {
  authorId?: number;
  /** Leave out problems of banned authors (D-66). */
  activeAuthorsOnly?: boolean;
  publishStatus?: ProblemRow['publishStatus'];
  /** Any of these statuses (D-55: "mine" lists working rows only). */
  publishStatuses?: readonly PublishStatus[];
  /** Problem has at least one of these tags. */
  tagIds?: number[];
  /** Problem is in at least one of these chapters (already expanded to descendants). */
  chapterIds?: number[];
  languageCode?: string;
}

/** Data access for problems. Only queries, no decisions. Implementations: Mock…, Prisma… */
export interface ProblemsRepository {
  /** A live (not soft-deleted) problem by id. */
  findById(id: number): Promise<ProblemRow | undefined>;
  /**
   * Whether `userId` is a recipient of a teacher share of this problem or of its parent set (parentId, if any).
   */
  isSharedWith(problemId: number, parentId: number | null, userId: number): Promise<boolean>;
  /** Live children of a set in position order (byte order, see comparePositions). */
  findChildren(parentId: number): Promise<ProblemRow[]>;
  /** Number of live children per parent id; parents without children map to 0. */
  countChildren(parentIds: number[]): Promise<Map<number, number>>;
  /** Top-level problems only (set children never appear in lists), newest first. */
  findMany(filter: ProblemFilter, page: number, limit: number): Promise<{ rows: ProblemRow[]; total: number }>;
  insert(data: NewProblem): Promise<ProblemRow>;
  update(id: number, data: Partial<ProblemRow>): Promise<ProblemRow>;
  /**
   * Optimistic lock as one atomic step: patches `data` and sets lockVersion = expectedLockVersion + 1, but only
   * when the live row still has expectedLockVersion. Returns null (and changes nothing) otherwise.
   * A `lockVersion` key in `data` is ignored.
   */
  updateIfLockVersion(id: number, expectedLockVersion: number, data: Partial<ProblemRow>): Promise<ProblemRow | null>;
  /** version = version + 1 as an atomic increment (no read-modify-write); lockVersion is not touched. */
  incrementVersion(id: number): Promise<void>;
  softDelete(ids: number[]): Promise<void>;
  /**
   * Gives the children of a set the positions positionAt(0), positionAt(1), … in the given order.
   * One call, so the (parent, position) uniqueness never trips over a half-finished renumbering.
   */
  renumberChildren(parentId: number, orderedChildIds: number[]): Promise<void>;
  /** The attachments of these problems, each problem's in position order. */
  findAttachments(problemIds: number[]): Promise<AttachmentRow[]>;
  /** Whether the image is attached to one of these live problems, or to a live child of one of them. */
  isAttachedWithin(assetId: number, problemIds: number[]): Promise<boolean>;
  /** Replaces a problem's attachments with `rows` (their own positions are kept). */
  replaceAttachments(problemId: number, rows: AttachmentData[]): Promise<void>;
  /** Takes the image off every public copy of a problem that shows it; working rows keep it. */
  detachFromPublicCopies(assetId: number): Promise<void>;
  insertRevision(data: NewProblemRevision): Promise<ProblemRevisionRow>;
}
