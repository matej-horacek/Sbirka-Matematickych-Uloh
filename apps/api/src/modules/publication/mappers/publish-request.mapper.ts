import type { PublishRequestItem, UserRef } from '@matematika/contracts';
import { encodeId } from '../../../common/utils/ids.js';
import type { PublishRequestRow } from '../../../database/mock-database.js';

export function toPublishRequestItem(row: PublishRequestRow, users: Map<number, UserRef>): PublishRequestItem {
  return {
    id: encodeId(row.id),
    targetType: row.targetType,
    targetId: encodeId(row.targetId),
    targetName: row.targetName,
    requester: users.get(row.requesterId) ?? { id: encodeId(row.requesterId), displayName: '?' },
    status: row.status,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}
