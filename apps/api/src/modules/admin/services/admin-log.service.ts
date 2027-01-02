import { Injectable } from '@nestjs/common';
import type { ModerationLogPage } from '@matematika/contracts';
import { decodeId, encodeId } from '../../../common/utils/ids.js';
import { ModerationLogService } from '../../moderation-log/moderation-log.service.js';
import { UsersService } from '../../users/services/users.service.js';
import type { ListModerationLogQuery } from '../dto/admin.queries.js';

@Injectable()
export class AdminLogService {
  constructor(
    private readonly log: ModerationLogService,
    private readonly users: UsersService,
  ) {}

  /** Newest first. A targetId that doesn't decode matches nothing. */
  async list(q: ListModerationLogQuery): Promise<ModerationLogPage> {
    const targetId = q.targetId === undefined ? undefined : decodeId(q.targetId);
    if (targetId === null) return { items: [], meta: { page: q.page, limit: q.limit, total: 0 } };
    const { rows, total } = await this.log.list({ targetType: q.targetType, targetId }, q.page, q.limit);
    const actors = await this.users.refsByIds(rows.map((r) => r.actorId));
    return {
      items: rows.map((r) => ({
        id: encodeId(r.id),
        actor: actors.get(r.actorId) ?? { id: encodeId(r.actorId), displayName: '?' },
        action: r.action,
        targetType: r.targetType,
        targetId: encodeId(r.targetId),
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      })),
      meta: { page: q.page, limit: q.limit, total },
    };
  }
}
