import { Injectable } from '@nestjs/common';
import type { PublicationRow } from '../../../database/mock-database.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { PublicationKind, PublicationLinksRepository } from './publication-links.repository.js';

/** The three tables have the same shape; only the column names carry the kind. */
interface DbStamps {
  published_at: Date;
  updated_at: Date;
}

function fromProblem(l: DbStamps & { private_problem_id: number; public_problem_id: number }): PublicationRow {
  return {
    privateId: l.private_problem_id,
    publicId: l.public_problem_id,
    publishedAt: l.published_at,
    updatedAt: l.updated_at,
  };
}

function fromWorksheet(l: DbStamps & { private_worksheet_id: number; public_worksheet_id: number }): PublicationRow {
  return {
    privateId: l.private_worksheet_id,
    publicId: l.public_worksheet_id,
    publishedAt: l.published_at,
    updatedAt: l.updated_at,
  };
}

function fromAsset(l: DbStamps & { private_asset_id: number; public_asset_id: number }): PublicationRow {
  return {
    privateId: l.private_asset_id,
    publicId: l.public_asset_id,
    publishedAt: l.published_at,
    updatedAt: l.updated_at,
  };
}

/** Always through `prisma.db`, so the writes join the publication transaction (see PrismaService). */
@Injectable()
export class PrismaPublicationLinksRepository implements PublicationLinksRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyByWorkingIds(kind: PublicationKind, workingIds: number[]): Promise<Map<number, PublicationRow>> {
    const db = this.prisma.db;
    const rows =
      kind === 'problem'
        ? (await db.problem_publication.findMany({ where: { private_problem_id: { in: workingIds } } })).map(
            fromProblem,
          )
        : kind === 'worksheet'
          ? (await db.worksheet_publication.findMany({ where: { private_worksheet_id: { in: workingIds } } })).map(
              fromWorksheet,
            )
          : (await db.asset_publication.findMany({ where: { private_asset_id: { in: workingIds } } })).map(fromAsset);
    return new Map(rows.map((r) => [r.privateId, r]));
  }

  async findByPublicId(kind: PublicationKind, publicId: number): Promise<PublicationRow | undefined> {
    const db = this.prisma.db;
    if (kind === 'problem') {
      const row = await db.problem_publication.findUnique({ where: { public_problem_id: publicId } });
      return row ? fromProblem(row) : undefined;
    }
    if (kind === 'worksheet') {
      const row = await db.worksheet_publication.findUnique({ where: { public_worksheet_id: publicId } });
      return row ? fromWorksheet(row) : undefined;
    }
    const row = await db.asset_publication.findUnique({ where: { public_asset_id: publicId } });
    return row ? fromAsset(row) : undefined;
  }

  async recordFirstPublish(kind: PublicationKind, workingId: number, publicId: number): Promise<PublicationRow> {
    const db = this.prisma.db;
    if (kind === 'problem') {
      return fromProblem(
        await db.problem_publication.create({ data: { private_problem_id: workingId, public_problem_id: publicId } }),
      );
    }
    if (kind === 'worksheet') {
      return fromWorksheet(
        await db.worksheet_publication.create({
          data: { private_worksheet_id: workingId, public_worksheet_id: publicId },
        }),
      );
    }
    return fromAsset(
      await db.asset_publication.create({ data: { private_asset_id: workingId, public_asset_id: publicId } }),
    );
  }

  /** updated_at is @updatedAt, but set explicitly so the stamp is taken now even when nothing else changes. */
  async markRepublished(kind: PublicationKind, workingId: number): Promise<void> {
    const db = this.prisma.db;
    const data = { updated_at: new Date() };
    if (kind === 'problem') await db.problem_publication.update({ where: { private_problem_id: workingId }, data });
    else if (kind === 'worksheet') {
      await db.worksheet_publication.update({ where: { private_worksheet_id: workingId }, data });
    } else await db.asset_publication.update({ where: { private_asset_id: workingId }, data });
  }
}
