import { Injectable } from '@nestjs/common';
import { MockDatabase, type PublishRequestRow } from '../../../database/mock-database.js';
import type {
  NewPublishRequest,
  PublishRequestFilter,
  PublishRequestsRepository,
  PublishTargetType,
} from './publish-requests.repository.js';

@Injectable()
export class MockPublishRequestsRepository implements PublishRequestsRepository {
  constructor(private readonly db: MockDatabase) {}

  async findById(id: number): Promise<PublishRequestRow | undefined> {
    const row = this.db.publishRequests.find((r) => r.id === id);
    return row && { ...row };
  }

  async findMany(filter: PublishRequestFilter, page: number, limit: number) {
    const direction = filter.status === 'PENDING' ? 1 : -1;
    const matching = this.db.publishRequests
      .filter((r) => filter.requesterId === undefined || r.requesterId === filter.requesterId)
      .filter((r) => filter.status === undefined || r.status === filter.status)
      .filter((r) => filter.targetType === undefined || r.targetType === filter.targetType)
      .sort((a, b) => direction * (a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id));
    return { rows: matching.slice((page - 1) * limit, page * limit).map((r) => ({ ...r })), total: matching.length };
  }

  async insert(data: NewPublishRequest): Promise<PublishRequestRow> {
    const row: PublishRequestRow = {
      ...data,
      id: this.db.newPublishRequestId(),
      status: 'PENDING',
      reason: null,
      resolvedBy: null,
      createdAt: new Date(),
      resolvedAt: null,
    };
    this.db.publishRequests.push(row);
    return { ...row };
  }

  async resolve(id: number, data: Pick<PublishRequestRow, 'status' | 'resolvedBy' | 'reason'>): Promise<boolean> {
    const row = this.db.publishRequests.find((r) => r.id === id && r.status === 'PENDING');
    if (!row) return false;
    Object.assign(row, data, { resolvedAt: new Date() });
    return true;
  }

  async withdrawPending(targetType: PublishTargetType, targetId: number): Promise<void> {
    for (const r of this.db.publishRequests) {
      if (r.targetType === targetType && r.targetId === targetId && r.status === 'PENDING') {
        r.status = 'WITHDRAWN';
        r.resolvedAt = new Date();
      }
    }
  }
}
