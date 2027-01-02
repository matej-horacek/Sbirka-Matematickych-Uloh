import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../database/prisma.service.js';
import type { ImageUse, ShareAccessRepository, ShareTargets } from './share-access.repository.js';

/** Not deleted, not blocked by an admin (D-65), and the author is not banned (D-66). */
const VISIBLE = {
  deleted_at: null,
  publish_status: { not: 'BLOCKED' as const },
  user: { status: 'ACTIVE' as const },
};

@Injectable()
export class PrismaShareAccessRepository implements ShareAccessRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findImageUses(assetId: number): Promise<ImageUse[]> {
    const rows = await this.prisma.db.attachment.findMany({
      where: { asset_id: assetId, problem: VISIBLE },
      select: { problem_id: true, placement: true, problem: { select: { assignment: true } } },
    });
    return rows.map((r) => ({
      problemId: r.problem_id,
      placement: r.placement,
      assignment: r.problem.assignment,
    }));
  }

  async findSetIds(problemIds: number[]): Promise<number[]> {
    const rows = await this.prisma.db.problem_part.findMany({
      where: { child_id: { in: problemIds }, problem_problem_part_parent_idToproblem: VISIBLE },
      select: { parent_id: true },
    });
    return rows.map((r) => r.parent_id);
  }

  async findWorksheetIds(problemIds: number[]): Promise<number[]> {
    const rows = await this.prisma.db.worksheet_problem.findMany({
      where: { problem_id: { in: problemIds }, worksheet: VISIBLE },
      select: { worksheet_id: true },
    });
    return rows.map((r) => r.worksheet_id);
  }

  async isAnySharedWith(targets: ShareTargets, userId: number): Promise<boolean> {
    const share = await this.prisma.db.teacher_share.findFirst({
      where: {
        OR: [
          { asset_id: { in: targets.assetIds } },
          { problem_id: { in: targets.problemIds } },
          { worksheet_id: { in: targets.worksheetIds } },
        ],
        recipients: { some: { user_id: userId } },
      },
      select: { id: true },
    });
    return share !== null;
  }
}
