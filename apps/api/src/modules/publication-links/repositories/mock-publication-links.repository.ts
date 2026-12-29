import { Injectable } from '@nestjs/common';
import { MockDatabase, type PublicationRow } from '../../../database/mock-database.js';
import type { PublicationKind, PublicationLinksRepository } from './publication-links.repository.js';

@Injectable()
export class MockPublicationLinksRepository implements PublicationLinksRepository {
  constructor(private readonly db: MockDatabase) {}

  private table(kind: PublicationKind): PublicationRow[] {
    if (kind === 'problem') return this.db.problemPublications;
    if (kind === 'worksheet') return this.db.worksheetPublications;
    return this.db.assetPublications;
  }

  async findManyByWorkingIds(kind: PublicationKind, workingIds: number[]): Promise<Map<number, PublicationRow>> {
    const out = new Map<number, PublicationRow>();
    for (const row of this.table(kind)) if (workingIds.includes(row.privateId)) out.set(row.privateId, { ...row });
    return out;
  }

  async findByPublicId(kind: PublicationKind, publicId: number): Promise<PublicationRow | undefined> {
    const row = this.table(kind).find((r) => r.publicId === publicId);
    return row && { ...row };
  }

  async recordFirstPublish(kind: PublicationKind, workingId: number, publicId: number): Promise<PublicationRow> {
    const now = new Date();
    const row: PublicationRow = { privateId: workingId, publicId, publishedAt: now, updatedAt: now };
    this.table(kind).push(row);
    return { ...row };
  }

  async markRepublished(kind: PublicationKind, workingId: number): Promise<void> {
    const row = this.table(kind).find((r) => r.privateId === workingId);
    // Same as Prisma's update (P2025): re-publishing a row that has no link is a bug in the caller.
    if (!row) throw new Error(`No ${kind} publication link for working row ${workingId}`);
    row.updatedAt = new Date();
  }
}
