import type { ShareLinkRow } from '../../../../database/mock-database.js';

/** A new link is never revoked; id and createdAt come from the store. */
export type NewShareLink = Omit<ShareLinkRow, 'id' | 'createdAt' | 'revokedAt'>;

export interface StudentLinkFilter {
  createdBy: number;
  worksheetId?: number;
  /** Only links that are ACTIVE at this moment (not revoked, not expired). */
  activeAt?: Date;
}

export const STUDENT_LINKS_REPOSITORY = Symbol('STUDENT_LINKS_REPOSITORY');

/**
 * Data access for student links (share_link). Only queries, no decisions. Implementations: Mock…, Prisma…
 * A link whose worksheet is soft-deleted counts as gone: no owner-side method returns it.
 */
export interface StudentLinksRepository {
  /** True when `userId` is the author of the worksheet and it is not soft-deleted (one query). */
  isWorksheetOwned(worksheetId: number, userId: number): Promise<boolean>;
  insert(data: NewShareLink): Promise<ShareLinkRow>;
  /**
   * The link with this exact (normalized) code, whatever its status and even when its worksheet is
   * deleted: the student view turns those into 410, not 404.
   */
  findByCode(code: string): Promise<ShareLinkRow | undefined>;
  /** One page of matching links, newest first. */
  findMany(filter: StudentLinkFilter, page: number, limit: number): Promise<{ rows: ShareLinkRow[]; total: number }>;
  /**
   * Sets revoked_at on a link `userId` created, unless it is already revoked (repeating is harmless).
   * Returns the link afterwards, or undefined when there is no such link (missing, foreign, worksheet deleted).
   */
  revoke(id: number, userId: number, at: Date): Promise<ShareLinkRow | undefined>;
}
