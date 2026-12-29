import type { ShareLinkRow } from '../../../../database/mock-database.js';
import { encodeId } from '../../../../common/utils/ids.js';
import { linkStatus } from '../domain/link-rules.js';
import type { StudentLink } from '@matematika/contracts';

/** `now` is passed in so a whole page computes its statuses against the same moment. */
export function toStudentLink(row: ShareLinkRow, now: Date): StudentLink {
  return {
    id: encodeId(row.id),
    code: row.code,
    worksheetId: encodeId(row.worksheetId),
    label: row.label,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    status: linkStatus(row, now),
  };
}
