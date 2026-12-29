import { Injectable } from '@nestjs/common';
import type { ShareLinkRow } from '../../../../database/mock-database.js';
import { PrismaService } from '../../../../database/prisma.service.js';
import type { Prisma, share_link } from '../../../../generated/prisma/client.js';
import type { NewShareLink, StudentLinkFilter, StudentLinksRepository } from './student-links.repository.js';

/** The link's worksheet is not soft-deleted. */
const LIVE_WORKSHEET: Prisma.share_linkWhereInput = { worksheet: { deleted_at: null } };

export function toShareLinkRow(row: share_link): ShareLinkRow {
  return {
    id: row.id,
    code: row.code,
    worksheetId: row.worksheet_id,
    createdBy: row.created_by,
    showResults: row.show_results,
    label: row.label,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

@Injectable()
export class PrismaStudentLinksRepository implements StudentLinksRepository {
  constructor(private readonly prisma: PrismaService) {}

  async isWorksheetOwned(worksheetId: number, userId: number): Promise<boolean> {
    return (await this.prisma.worksheet.count({ where: { id: worksheetId, author_id: userId, deleted_at: null } })) === 1;
  }

  async insert(data: NewShareLink): Promise<ShareLinkRow> {
    const created = await this.prisma.share_link.create({
      data: {
        code: data.code,
        worksheet_id: data.worksheetId,
        created_by: data.createdBy,
        show_results: data.showResults,
        label: data.label,
        expires_at: data.expiresAt,
      },
    });
    return toShareLinkRow(created);
  }

  async findByCode(code: string): Promise<ShareLinkRow | undefined> {
    const row = await this.prisma.share_link.findUnique({ where: { code } });
    return row ? toShareLinkRow(row) : undefined;
  }

  async findMany(filter: StudentLinkFilter, page: number, limit: number): Promise<{ rows: ShareLinkRow[]; total: number }> {
    const where: Prisma.share_linkWhereInput = {
      ...LIVE_WORKSHEET,
      created_by: filter.createdBy,
      worksheet_id: filter.worksheetId,
      ...(filter.activeAt && {
        revoked_at: null,
        OR: [{ expires_at: null }, { expires_at: { gt: filter.activeAt } }],
      }),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.share_link.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.share_link.count({ where }),
    ]);
    return { rows: rows.map(toShareLinkRow), total };
  }

  /**
   * updateMany with the owner and `revoked_at: null` in the WHERE: a second revoke changes nothing
   * (the first revoked_at stays). Then reads the row back with the same owner + live-worksheet filter.
   */
  async revoke(id: number, userId: number, at: Date): Promise<ShareLinkRow | undefined> {
    const where: Prisma.share_linkWhereInput = { id, created_by: userId, ...LIVE_WORKSHEET };
    await this.prisma.share_link.updateMany({ where: { ...where, revoked_at: null }, data: { revoked_at: at } });
    const row = await this.prisma.share_link.findFirst({ where });
    return row ? toShareLinkRow(row) : undefined;
  }
}
