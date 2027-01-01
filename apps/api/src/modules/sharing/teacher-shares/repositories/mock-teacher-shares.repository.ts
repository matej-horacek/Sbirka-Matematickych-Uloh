import { Injectable } from '@nestjs/common';
import { MockDatabase, type PublishStatus } from '../../../../database/mock-database.js';
import type {
  ShareTargetKey,
  TeacherShareFilter,
  TeacherShareListRow,
  TeacherSharesRepository,
} from './teacher-shares.repository.js';

/** Working rows only: a public copy is not shared (it is already public). */
const WORKING: readonly PublishStatus[] = ['PRIVATE', 'REVIEWING'];

@Injectable()
export class MockTeacherSharesRepository implements TeacherSharesRepository {
  constructor(private readonly db: MockDatabase) {}

  async findOwnedTargetName(target: ShareTargetKey, ownerId: number): Promise<string | undefined> {
    const live = (r: { deletedAt: Date | null; publishStatus: PublishStatus }) =>
      r.deletedAt === null && WORKING.includes(r.publishStatus);
    if (target.type === 'PROBLEM') {
      return this.db.problems.find((r) => r.id === target.id && r.authorId === ownerId && live(r))?.name;
    }
    if (target.type === 'WORKSHEET') {
      return this.db.worksheets.find((r) => r.id === target.id && r.authorId === ownerId && live(r))?.name;
    }
    return this.db.assets.find((r) => r.id === target.id && r.uploadedBy === ownerId && live(r))?.name;
  }

  async upsertShare(ownerId: number, target: ShareTargetKey): Promise<number> {
    const column = target.type === 'PROBLEM' ? 'problemId' : target.type === 'WORKSHEET' ? 'worksheetId' : 'assetId';
    const existing = this.db.teacherShares.find((s) => s[column] === target.id);
    if (existing) return existing.id;
    const row = {
      id: this.db.newTeacherShareId(),
      ownerId,
      problemId: null,
      worksheetId: null,
      assetId: null,
      [column]: target.id,
      createdAt: new Date(),
    };
    this.db.teacherShares.push(row);
    return row.id;
  }

  async addRecipient(shareId: number, userId: number): Promise<Date> {
    const existing = this.db.shareRecipients.find((r) => r.shareId === shareId && r.userId === userId);
    if (existing) return existing.createdAt;
    const createdAt = new Date();
    this.db.shareRecipients.push({ shareId, userId, createdAt });
    return createdAt;
  }

  async removeRecipient(shareId: number, ownerId: number, userId: number): Promise<boolean> {
    const share = this.db.teacherShares.find((s) => s.id === shareId && s.ownerId === ownerId);
    if (!share) return false;
    const i = this.db.shareRecipients.findIndex((r) => r.shareId === shareId && r.userId === userId);
    if (i === -1) return false;
    this.db.shareRecipients.splice(i, 1);
    return true;
  }

  async deleteShareIfEmpty(shareId: number): Promise<void> {
    if (this.db.shareRecipients.some((r) => r.shareId === shareId)) return;
    this.db.teacherShares = this.db.teacherShares.filter((s) => s.id !== shareId);
  }

  async findMany(
    filter: TeacherShareFilter,
    page: number,
    limit: number,
  ): Promise<{ rows: TeacherShareListRow[]; total: number }> {
    const matching: TeacherShareListRow[] = [];
    for (const share of this.db.teacherShares) {
      if (filter.ownerId !== undefined && share.ownerId !== filter.ownerId) continue;
      const target = this.targetOf(share);
      if (filter.targetType !== undefined && target.type !== filter.targetType) continue;
      if (filter.targetId !== undefined && target.id !== filter.targetId) continue;
      const targetName = this.liveTargetName(target);
      if (targetName === undefined) continue;
      const owner = this.db.users.find((u) => u.id === share.ownerId);
      if (!owner || (filter.activeOwnersOnly && owner.status !== 'ACTIVE')) continue;
      for (const r of this.db.shareRecipients) {
        if (r.shareId !== share.id) continue;
        if (filter.recipientId !== undefined && r.userId !== filter.recipientId) continue;
        if (filter.sharedFrom && r.createdAt < filter.sharedFrom) continue;
        if (filter.sharedTo && r.createdAt > filter.sharedTo) continue;
        const user = this.db.users.find((u) => u.id === r.userId);
        if (!user) continue;
        matching.push({
          shareId: share.id,
          target,
          targetName,
          owner: { id: owner.id, displayName: owner.displayName },
          recipient: { id: user.id, displayName: user.displayName, email: user.email },
          sharedAt: r.createdAt,
        });
      }
    }
    // Newest first, same tie-breaks as the Prisma version.
    matching.sort(
      (a, b) =>
        b.sharedAt.getTime() - a.sharedAt.getTime() || b.shareId - a.shareId || b.recipient.id - a.recipient.id,
    );
    return { rows: matching.slice((page - 1) * limit, page * limit), total: matching.length };
  }

  private targetOf(share: { worksheetId: number | null; problemId: number | null; assetId: number | null }): ShareTargetKey {
    if (share.worksheetId !== null) return { type: 'WORKSHEET', id: share.worksheetId };
    if (share.problemId !== null) return { type: 'PROBLEM', id: share.problemId };
    return { type: 'ASSET', id: share.assetId! };
  }

  /** The item's name unless it is soft-deleted. */
  private liveTargetName(target: ShareTargetKey): string | undefined {
    const rows =
      target.type === 'PROBLEM' ? this.db.problems : target.type === 'WORKSHEET' ? this.db.worksheets : this.db.assets;
    const row = (rows as { id: number; name: string; deletedAt: Date | null }[]).find((r) => r.id === target.id);
    return row && row.deletedAt === null ? row.name : undefined;
  }
}
