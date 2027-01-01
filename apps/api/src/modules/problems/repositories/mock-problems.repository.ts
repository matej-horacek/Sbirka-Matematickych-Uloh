import { Injectable } from '@nestjs/common';
import { isWorkingRow } from '../../publication-links/domain/working-row.js';
import { positionAt } from '../../../common/utils/position.js';
import {
  MockDatabase,
  type AttachmentRow,
  type ProblemRevisionRow,
  type ProblemRow,
} from '../../../database/mock-database.js';
import {
  comparePositions,
  type AttachmentData,
  type NewProblem,
  type NewProblemRevision,
  type ProblemFilter,
  type ProblemsRepository,
} from './problems.repository.js';

@Injectable()
export class MockProblemsRepository implements ProblemsRepository {
  constructor(private readonly db: MockDatabase) {}

  private get alive() {
    return this.db.problems.filter((p) => p.deletedAt === null);
  }

  async findById(id: number): Promise<ProblemRow | undefined> {
    return this.alive.find((p) => p.id === id);
  }

  async isSharedWith(problemId: number, parentId: number | null, userId: number): Promise<boolean> {
    const shareIds = this.db.teacherShares
      .filter((s) => s.problemId !== null && (s.problemId === problemId || s.problemId === parentId))
      .map((s) => s.id);
    return this.db.shareRecipients.some((r) => shareIds.includes(r.shareId) && r.userId === userId);
  }

  async findChildren(parentId: number): Promise<ProblemRow[]> {
    return this.alive
      .filter((p) => p.parentId === parentId)
      .sort((a, b) => comparePositions(a.position ?? '', b.position ?? ''));
  }

  async countChildren(parentIds: number[]): Promise<Map<number, number>> {
    const counts = new Map(parentIds.map((id) => [id, 0]));
    for (const p of this.alive) {
      if (p.parentId !== null && counts.has(p.parentId)) counts.set(p.parentId, counts.get(p.parentId)! + 1);
    }
    return counts;
  }

  async findMany(filter: ProblemFilter, page: number, limit: number): Promise<{ rows: ProblemRow[]; total: number }> {
    const matching = this.alive
      .filter((p) => p.parentId === null)
      .filter((p) => filter.authorId === undefined || p.authorId === filter.authorId)
      .filter((p) => !filter.activeAuthorsOnly || this.db.isActiveUser(p.authorId))
      .filter((p) => filter.publishStatus === undefined || p.publishStatus === filter.publishStatus)
      .filter((p) => filter.publishStatuses === undefined || filter.publishStatuses.includes(p.publishStatus))
      .filter((p) => !filter.tagIds?.length || p.tagIds.some((t) => filter.tagIds!.includes(t)))
      .filter((p) => !filter.chapterIds?.length || p.chapterIds.some((c) => filter.chapterIds!.includes(c)))
      .filter((p) => filter.languageCode === undefined || p.languageCode === filter.languageCode)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    return { rows: matching.slice((page - 1) * limit, page * limit), total: matching.length };
  }

  async insert(data: NewProblem): Promise<ProblemRow> {
    const now = new Date();
    const row: ProblemRow = { ...data, id: this.db.newProblemId(), createdAt: now, updatedAt: now, deletedAt: null };
    this.db.problems.push(row);
    return this.db.sortRelations(row);
  }

  async update(id: number, data: Partial<ProblemRow>): Promise<ProblemRow> {
    const row = this.db.problems.find((p) => p.id === id)!;
    Object.assign(row, data, { updatedAt: new Date() });
    return this.db.sortRelations(row);
  }

  /** No await between the check and the write, so it is atomic on the event loop. */
  async updateIfLockVersion(
    id: number,
    expectedLockVersion: number,
    data: Partial<ProblemRow>,
  ): Promise<ProblemRow | null> {
    const row = this.alive.find((p) => p.id === id);
    if (!row || row.lockVersion !== expectedLockVersion) return null;
    Object.assign(row, data, { lockVersion: expectedLockVersion + 1, updatedAt: new Date() });
    return this.db.sortRelations(row);
  }

  async incrementVersion(id: number): Promise<void> {
    const row = this.db.problems.find((p) => p.id === id)!;
    row.version += 1;
    row.updatedAt = new Date();
  }

  async softDelete(ids: number[]): Promise<void> {
    const now = new Date();
    for (const p of this.db.problems) if (ids.includes(p.id)) p.deletedAt = now;
  }

  async renumberChildren(_parentId: number, orderedChildIds: number[]): Promise<void> {
    for (const [i, id] of orderedChildIds.entries()) await this.update(id, { position: positionAt(i) });
  }

  async findAttachments(problemIds: number[]): Promise<AttachmentRow[]> {
    return this.db.attachments
      .filter((a) => problemIds.includes(a.problemId))
      .sort((a, b) => a.problemId - b.problemId || comparePositions(a.position, b.position))
      .map((a) => ({ ...a }));
  }

  async isAttachedWithin(assetId: number, problemIds: number[]): Promise<boolean> {
    const roots = this.alive.filter((p) => problemIds.includes(p.id)).map((p) => p.id);
    const shown = this.alive.filter((p) => roots.includes(p.id) || (p.parentId !== null && roots.includes(p.parentId)));
    return this.db.attachments.some((a) => a.assetId === assetId && shown.some((p) => p.id === a.problemId));
  }

  async replaceAttachments(problemId: number, rows: AttachmentData[]): Promise<void> {
    this.db.attachments = [
      ...this.db.attachments.filter((a) => a.problemId !== problemId),
      ...rows.map((r) => ({ ...r, problemId })),
    ];
  }

  async detachFromPublicCopies(assetId: number): Promise<void> {
    const publicIds = new Set(this.db.problems.filter((p) => !isWorkingRow(p)).map((p) => p.id));
    this.db.attachments = this.db.attachments.filter((a) => a.assetId !== assetId || !publicIds.has(a.problemId));
  }

  async insertRevision(data: NewProblemRevision): Promise<ProblemRevisionRow> {
    const row: ProblemRevisionRow = { ...data, id: this.db.newProblemRevisionId(), createdAt: new Date() };
    this.db.problemRevisions.push(row);
    return { ...row };
  }
}
