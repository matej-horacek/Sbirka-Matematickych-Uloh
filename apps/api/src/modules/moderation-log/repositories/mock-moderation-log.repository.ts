import { Injectable } from '@nestjs/common';
import { MockDatabase } from '../../../database/mock-database.js';
import type { ModerationLogFilter, ModerationLogRepository, NewModerationLog } from './moderation-log.repository.js';

@Injectable()
export class MockModerationLogRepository implements ModerationLogRepository {
  constructor(private readonly db: MockDatabase) {}

  async insert(data: NewModerationLog): Promise<void> {
    this.db.moderationLog.push({ ...data, id: this.db.newModerationLogId(), createdAt: new Date() });
  }

  async findMany(filter: ModerationLogFilter, page: number, limit: number) {
    const matching = this.db.moderationLog
      .filter((r) => filter.targetType === undefined || r.targetType === filter.targetType)
      .filter((r) => filter.targetId === undefined || r.targetId === filter.targetId)
      .filter((r) => filter.action === undefined || r.action === filter.action)
      .sort((a, b) => b.id - a.id);
    return { rows: matching.slice((page - 1) * limit, page * limit), total: matching.length };
  }
}
