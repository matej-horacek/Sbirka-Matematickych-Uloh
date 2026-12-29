import { Injectable } from '@nestjs/common';
import { MockDatabase, type ShareLinkRow } from '../../../../database/mock-database.js';
import type { NewShareLink, StudentLinkFilter, StudentLinksRepository } from './student-links.repository.js';

@Injectable()
export class MockStudentLinksRepository implements StudentLinksRepository {
  constructor(private readonly db: MockDatabase) {}

  async isWorksheetOwned(worksheetId: number, userId: number): Promise<boolean> {
    return this.db.worksheets.some((w) => w.id === worksheetId && w.authorId === userId && w.deletedAt === null);
  }

  async insert(data: NewShareLink): Promise<ShareLinkRow> {
    const row: ShareLinkRow = { ...data, id: this.db.newShareLinkId(), revokedAt: null, createdAt: new Date() };
    this.db.shareLinks.push(row);
    return { ...row };
  }

  async findByCode(code: string): Promise<ShareLinkRow | undefined> {
    const row = this.db.shareLinks.find((s) => s.code === code);
    return row && { ...row };
  }

  async findMany(filter: StudentLinkFilter, page: number, limit: number): Promise<{ rows: ShareLinkRow[]; total: number }> {
    const matching = this.db.shareLinks
      .filter((s) => s.createdBy === filter.createdBy && this.worksheetLive(s))
      .filter((s) => filter.worksheetId === undefined || s.worksheetId === filter.worksheetId)
      .filter((s) => !filter.activeAt || isActiveAt(s, filter.activeAt))
      // Same order as Prisma: newest first, the higher id first when two share a millisecond.
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
    return { rows: matching.slice((page - 1) * limit, page * limit).map((s) => ({ ...s })), total: matching.length };
  }

  async revoke(id: number, userId: number, at: Date): Promise<ShareLinkRow | undefined> {
    const row = this.db.shareLinks.find((s) => s.id === id && s.createdBy === userId && this.worksheetLive(s));
    if (!row) return undefined;
    row.revokedAt ??= at;
    return { ...row };
  }

  /** Same rule as the Prisma `LIVE_WORKSHEET` fragment: the worksheet exists and is not soft-deleted. */
  private worksheetLive(link: ShareLinkRow): boolean {
    return this.db.worksheets.some((w) => w.id === link.worksheetId && w.deletedAt === null);
  }
}

function isActiveAt(link: ShareLinkRow, at: Date): boolean {
  return link.revokedAt === null && (link.expiresAt === null || link.expiresAt.getTime() > at.getTime());
}
