import type { Publication } from '@matematika/contracts';
import { encodeId } from '../../../common/utils/ids.js';
import type { PublicationRow, PublishStatus } from '../../../database/mock-database.js';

/** What the mapper needs of the public copy. */
export interface PublicCopyState {
  id: number;
  publishStatus: PublishStatus;
  version: number;
}

/**
 * The `publication` block of a working row's detail (author only). `upToDate` comes from the caller: problems and
 * worksheets compare timestamps (isUpToDate), images compare their name (the only thing that can change).
 */
export function toPublication(link: PublicationRow, publicCopy: PublicCopyState, upToDate: boolean): Publication {
  return {
    publicId: encodeId(publicCopy.id),
    // A public copy is only ever PUBLISHED, WITHDRAWN or BLOCKED (D-55).
    status: publicCopy.publishStatus as Publication['status'],
    version: publicCopy.version,
    publishedAt: link.publishedAt.toISOString(),
    updatedAt: link.updatedAt.toISOString(),
    upToDate,
  };
}
