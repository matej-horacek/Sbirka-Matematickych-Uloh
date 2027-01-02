import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { ModerationLogFilter, ModerationLogRepository, NewModerationLog } from './moderation-log.repository.js';

/** Writes go through `prisma.db`, so an entry is stored together with the action it describes, or not at all. */
@Injectable()
export class PrismaModerationLogRepository implements ModerationLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(data: NewModerationLog): Promise<void> {
    await this.prisma.db.moderation_log.create({
      data: {
        actor_id: data.actorId,
        actor_role: data.actorRole,
        action: data.action,
        target_type: data.targetType,
        target_id: data.targetId,
        reason: data.reason,
        snapshot: (data.snapshot ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async findMany(filter: ModerationLogFilter, page: number, limit: number) {
    const where = { target_type: filter.targetType, target_id: filter.targetId, action: filter.action };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.moderation_log.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.moderation_log.count({ where }),
    ]);
    return {
      rows: rows.map((r) => ({
        id: r.id,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        snapshot: r.snapshot,
        createdAt: r.created_at,
      })),
      total,
    };
  }
}
