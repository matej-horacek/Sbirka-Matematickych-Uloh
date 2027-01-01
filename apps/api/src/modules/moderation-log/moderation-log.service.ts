import { Inject, Injectable } from '@nestjs/common';
import type { CurrentUserData } from '../../common/decorators/current-user.decorator.js';
import type { ModerationLogRow } from '../../database/mock-database.js';
import {
  MODERATION_LOG_REPOSITORY,
  type ModerationLogFilter,
  type ModerationLogRepository,
} from './repositories/moderation-log.repository.js';

/** Facade of the moderation log: every admin action writes one entry, in the same transaction as the action. */
@Injectable()
export class ModerationLogService {
  constructor(@Inject(MODERATION_LOG_REPOSITORY) private readonly repo: ModerationLogRepository) {}

  record(
    actor: CurrentUserData,
    action: ModerationLogRow['action'],
    targetType: ModerationLogRow['targetType'],
    targetId: number,
    reason: string | null,
    snapshot: object | null = null,
  ): Promise<void> {
    return this.repo.insert({
      actorId: actor.id,
      actorRole: actor.dbRole,
      action,
      targetType,
      targetId,
      reason,
      snapshot,
    });
  }

  list(filter: ModerationLogFilter, page: number, limit: number) {
    return this.repo.findMany(filter, page, limit);
  }

  /** The newest entry of this kind for one target. */
  async latest(filter: Required<ModerationLogFilter>): Promise<ModerationLogRow | undefined> {
    return (await this.repo.findMany(filter, 1, 1)).rows[0];
  }
}
