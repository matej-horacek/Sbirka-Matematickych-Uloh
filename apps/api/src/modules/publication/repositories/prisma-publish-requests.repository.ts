import { Injectable } from '@nestjs/common';
import type { PublishRequestRow } from '../../../database/mock-database.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { publish_request } from '../../../generated/prisma/client.js';
import type {
  NewPublishRequest,
  PublishRequestFilter,
  PublishRequestsRepository,
  PublishTargetType,
} from './publish-requests.repository.js';

function toRow(r: publish_request): PublishRequestRow {
  return {
    id: r.id,
    requesterId: r.requester_id,
    targetType: r.target_type,
    targetId: r.target_id,
    targetName: r.target_name,
    licenseId: r.license_id,
    fingerprint: r.fingerprint,
    status: r.status,
    reason: r.reason,
    resolvedBy: r.resolved_by,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  };
}

/** Always through `prisma.db`, so the writes join the publication transaction (see PrismaService). */
@Injectable()
export class PrismaPublishRequestsRepository implements PublishRequestsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: number): Promise<PublishRequestRow | undefined> {
    const row = await this.prisma.db.publish_request.findUnique({ where: { id } });
    return row ? toRow(row) : undefined;
  }

  async findMany(filter: PublishRequestFilter, page: number, limit: number) {
    const where = { requester_id: filter.requesterId, status: filter.status, target_type: filter.targetType };
    const direction = filter.status === 'PENDING' ? 'asc' : 'desc';
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.publish_request.findMany({
        where,
        orderBy: [{ created_at: direction }, { id: direction }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.publish_request.count({ where }),
    ]);
    return { rows: rows.map(toRow), total };
  }

  async insert(data: NewPublishRequest): Promise<PublishRequestRow> {
    return toRow(
      await this.prisma.db.publish_request.create({
        data: {
          requester_id: data.requesterId,
          target_type: data.targetType,
          target_id: data.targetId,
          target_name: data.targetName,
          license_id: data.licenseId,
          fingerprint: data.fingerprint,
        },
      }),
    );
  }

  async resolve(id: number, data: Pick<PublishRequestRow, 'status' | 'resolvedBy' | 'reason'>): Promise<boolean> {
    const { count } = await this.prisma.db.publish_request.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: data.status, resolved_by: data.resolvedBy, reason: data.reason, resolved_at: new Date() },
    });
    return count === 1;
  }

  async withdrawPending(targetType: PublishTargetType, targetId: number): Promise<void> {
    await this.prisma.db.publish_request.updateMany({
      where: { target_type: targetType, target_id: targetId, status: 'PENDING' },
      data: { status: 'WITHDRAWN', resolved_at: new Date() },
    });
  }
}
