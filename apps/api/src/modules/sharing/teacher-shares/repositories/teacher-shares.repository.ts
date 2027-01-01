export const TEACHER_SHARES_REPOSITORY = Symbol('TEACHER_SHARES_REPOSITORY');

export type ShareTargetType = 'WORKSHEET' | 'PROBLEM' | 'ASSET';

/** One item: which table, which row. */
export interface ShareTargetKey {
  type: ShareTargetType;
  id: number;
}

/**
 * Filter for both lists (the owner's and the recipient's). Undefined fields don't filter; the service always sets
 * ownerId or recipientId. Both date bounds are inclusive.
 */
export interface TeacherShareFilter {
  ownerId?: number;
  targetType?: ShareTargetType;
  /** Only with targetType. */
  targetId?: number;
  recipientId?: number;
  /** Leave out shares of banned owners (D-66). */
  activeOwnersOnly?: boolean;
  sharedFrom?: Date;
  sharedTo?: Date;
}

/** One item shared with one recipient. */
export interface TeacherShareListRow {
  shareId: number;
  target: ShareTargetKey;
  targetName: string;
  owner: { id: number; displayName: string };
  recipient: { id: number; displayName: string; email: string };
  sharedAt: Date;
}

/**
 * Data access for teacher shares (teacher_share + share_recipient). Only queries, no decisions.
 * Implementations: Mock…, Prisma…
 */
export interface TeacherSharesRepository {
  /**
   * The item's name when `ownerId` owns it (author; for an image the uploader), it is not soft-deleted and it is
   * a working row (PRIVATE or REVIEWING, not a public copy). Otherwise undefined.
   */
  findOwnedTargetName(target: ShareTargetKey, ownerId: number): Promise<string | undefined>;
  /** The item's share, created if it has none yet (an item has at most one). Returns its id. */
  upsertShare(ownerId: number, target: ShareTargetKey): Promise<number>;
  /** Adds the recipient unless already there. Returns when they got it (the first time, on a repeat). */
  addRecipient(shareId: number, userId: number): Promise<Date>;
  /**
   * Removes the recipient from the share when `ownerId` owns the share. False when there was nothing to remove
   * (no such share, someone else's, or not a recipient).
   */
  removeRecipient(shareId: number, ownerId: number, userId: number): Promise<boolean>;
  /** Deletes the share when it has no recipients left; otherwise does nothing. */
  deleteShareIfEmpty(shareId: number): Promise<void>;
  /**
   * One page of (share, recipient) rows, newest first. Shares of soft-deleted items are left out.
   */
  findMany(
    filter: TeacherShareFilter,
    page: number,
    limit: number,
  ): Promise<{ rows: TeacherShareListRow[]; total: number }>;
}
