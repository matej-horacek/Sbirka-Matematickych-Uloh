import { Injectable } from '@nestjs/common';
import { MockDatabase, type PublishStatus } from '../../../../database/mock-database.js';
import type { ImageUse, ShareAccessRepository, ShareTargets } from './share-access.repository.js';

@Injectable()
export class MockShareAccessRepository implements ShareAccessRepository {
  constructor(private readonly db: MockDatabase) {}

  private visible(row: { deletedAt: Date | null; publishStatus: PublishStatus; authorId: number }): boolean {
    return row.deletedAt === null && row.publishStatus !== 'BLOCKED' && this.db.isActiveUser(row.authorId);
  }

  async findImageUses(assetId: number): Promise<ImageUse[]> {
    return this.db.attachments
      .filter((a) => a.assetId === assetId)
      .flatMap(({ problemId, placement }) => {
        const problem = this.db.problems.find((p) => p.id === problemId);
        return problem && this.visible(problem) ? [{ problemId, placement, assignment: problem.assignment }] : [];
      });
  }

  async findSetIds(problemIds: number[]): Promise<number[]> {
    const parentIds = this.db.problems.filter((p) => problemIds.includes(p.id)).map((p) => p.parentId);
    return this.db.problems.filter((p) => parentIds.includes(p.id) && this.visible(p)).map((p) => p.id);
  }

  async findWorksheetIds(problemIds: number[]): Promise<number[]> {
    const ids = this.db.worksheetProblems.filter((i) => problemIds.includes(i.problemId)).map((i) => i.worksheetId);
    return this.db.worksheets.filter((w) => ids.includes(w.id) && this.visible(w)).map((w) => w.id);
  }

  async isAnySharedWith(targets: ShareTargets, userId: number): Promise<boolean> {
    const has = (ids: number[], id: number | null) => id !== null && ids.includes(id);
    const shareIds = this.db.teacherShares
      .filter(
        (s) =>
          has(targets.assetIds, s.assetId) ||
          has(targets.problemIds, s.problemId) ||
          has(targets.worksheetIds, s.worksheetId),
      )
      .map((s) => s.id);
    return this.db.shareRecipients.some((r) => r.userId === userId && shareIds.includes(r.shareId));
  }
}
