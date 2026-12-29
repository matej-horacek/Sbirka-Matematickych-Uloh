import type { ReceivedTeacherShare, TeacherShare } from '@matematika/contracts';
import { encodeId } from '../../../../common/utils/ids.js';
import type { UserRow } from '../../../../database/mock-database.js';
import type { ShareTargetKey, TeacherShareListRow } from '../repositories/teacher-shares.repository.js';

/** One item shared with one recipient (what the owner sees). */
export function toTeacherShare(
  shareId: number,
  target: ShareTargetKey,
  targetName: string,
  recipient: Pick<UserRow, 'id' | 'displayName' | 'email'>,
  sharedAt: Date,
): TeacherShare {
  return {
    id: encodeId(shareId),
    target: { type: target.type, id: encodeId(target.id), name: targetName },
    recipient: { id: encodeId(recipient.id), displayName: recipient.displayName, email: recipient.email },
    sharedAt: sharedAt.toISOString(),
  };
}

/** One item another teacher shared with you (what the recipient sees: the owner, not the recipient). */
export function toReceivedTeacherShare(row: TeacherShareListRow): ReceivedTeacherShare {
  return {
    id: encodeId(row.shareId),
    target: { type: row.target.type, id: encodeId(row.target.id), name: row.targetName },
    owner: { id: encodeId(row.owner.id), displayName: row.owner.displayName },
    sharedAt: row.sharedAt.toISOString(),
  };
}
