import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../../generated/prisma/client.js';
import { PrismaService } from '../../../../database/prisma.service.js';
import type {
  ShareTargetKey,
  TeacherShareFilter,
  TeacherShareListRow,
  TeacherSharesRepository,
} from './teacher-shares.repository.js';

/** A live working row: not soft-deleted, and not a public copy (those are already public). */
const LIVE_WORKING = { deleted_at: null, publish_status: { in: ['PRIVATE' as const, 'REVIEWING' as const] } };

/** Which column of teacher_share holds the target, per type. */
const TARGET_COLUMN = { WORKSHEET: 'worksheet_id', PROBLEM: 'problem_id', ASSET: 'asset_id' } as const;
/** The relation of teacher_share that holds the target, per type. */
const TARGET_RELATION = { WORKSHEET: 'worksheet', PROBLEM: 'problem', ASSET: 'asset' } as const;

/** Through `prisma.db`, so the share and its recipient are written in one transaction (TransactionRunner). */
@Injectable()
export class PrismaTeacherSharesRepository implements TeacherSharesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findOwnedTargetName(target: ShareTargetKey, ownerId: number): Promise<string | undefined> {
    const db = this.prisma.db;
    const select = { name: true };
    const row =
      target.type === 'PROBLEM'
        ? await db.problem.findFirst({ where: { id: target.id, author_id: ownerId, ...LIVE_WORKING }, select })
        : target.type === 'WORKSHEET'
          ? await db.worksheet.findFirst({ where: { id: target.id, author_id: ownerId, ...LIVE_WORKING }, select })
          : await db.asset.findFirst({ where: { id: target.id, uploaded_by: ownerId, ...LIVE_WORKING }, select });
    return row?.name;
  }

  async upsertShare(ownerId: number, target: ShareTargetKey): Promise<number> {
    const db = this.prisma.db;
    const select = { id: true };
    const share =
      target.type === 'PROBLEM'
        ? await db.teacher_share.upsert({
            where: { problem_id: target.id },
            create: { owner_id: ownerId, problem_id: target.id },
            update: {},
            select,
          })
        : target.type === 'WORKSHEET'
          ? await db.teacher_share.upsert({
              where: { worksheet_id: target.id },
              create: { owner_id: ownerId, worksheet_id: target.id },
              update: {},
              select,
            })
          : await db.teacher_share.upsert({
              where: { asset_id: target.id },
              create: { owner_id: ownerId, asset_id: target.id },
              update: {},
              select,
            });
    return share.id;
  }

  async addRecipient(shareId: number, userId: number): Promise<Date> {
    const row = await this.prisma.db.share_recipient.upsert({
      where: { share_id_user_id: { share_id: shareId, user_id: userId } },
      create: { share_id: shareId, user_id: userId },
      update: {},
      select: { created_at: true },
    });
    return row.created_at;
  }

  async removeRecipient(shareId: number, ownerId: number, userId: number): Promise<boolean> {
    const { count } = await this.prisma.db.share_recipient.deleteMany({
      where: { share_id: shareId, user_id: userId, share: { owner_id: ownerId } },
    });
    return count > 0;
  }

  async deleteShareIfEmpty(shareId: number): Promise<void> {
    await this.prisma.db.teacher_share.deleteMany({ where: { id: shareId, recipients: { none: {} } } });
  }

  async findMany(
    filter: TeacherShareFilter,
    page: number,
    limit: number,
  ): Promise<{ rows: TeacherShareListRow[]; total: number }> {
    const notDeleted = { is: { deleted_at: null } };
    const userRef = { select: { id: true, username: true, display_name: true, email: true } };
    const share: Prisma.teacher_shareWhereInput = {
      owner_id: filter.ownerId,
      ...(filter.activeOwnersOnly && { user: { status: 'ACTIVE' } }),
      // The item must not be soft-deleted. The relation of a missing target is null and never matches `is`.
      ...(filter.targetType
        ? {
            [TARGET_RELATION[filter.targetType]]: notDeleted,
            ...(filter.targetId !== undefined && { [TARGET_COLUMN[filter.targetType]]: filter.targetId }),
          }
        : { OR: [{ worksheet: notDeleted }, { problem: notDeleted }, { asset: notDeleted }] }),
    };
    const where: Prisma.share_recipientWhereInput = {
      share,
      user_id: filter.recipientId,
      ...((filter.sharedFrom || filter.sharedTo) && {
        created_at: { gte: filter.sharedFrom, lte: filter.sharedTo },
      }),
    };

    const name = { select: { name: true } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.share_recipient.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { share_id: 'desc' }, { user_id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          share: { include: { worksheet: name, problem: name, asset: name, user: userRef } },
          user: userRef,
        },
      }),
      this.prisma.share_recipient.count({ where }),
    ]);

    return {
      rows: rows.map((r) => {
        const s = r.share;
        const [target, targetName]: [ShareTargetKey, string] =
          s.worksheet_id !== null
            ? [{ type: 'WORKSHEET', id: s.worksheet_id }, s.worksheet!.name]
            : s.problem_id !== null
              ? [{ type: 'PROBLEM', id: s.problem_id }, s.problem!.name]
              : [{ type: 'ASSET', id: s.asset_id! }, s.asset!.name];
        return {
          shareId: s.id,
          target,
          targetName,
          owner: { id: s.user.id, displayName: s.user.display_name ?? s.user.username },
          recipient: { id: r.user.id, displayName: r.user.display_name ?? r.user.username, email: r.user.email },
          sharedAt: r.created_at,
        };
      }),
      total,
    };
  }
}
