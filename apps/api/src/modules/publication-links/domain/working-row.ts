import type { PublishStatus } from '../../../database/mock-database.js';

/**
 * D-55: statuses of a working row (what the author creates and edits). Every other status belongs to a
 * public copy, which changes only through publishing (PUBLISHED, WITHDRAWN, BLOCKED).
 */
export const WORKING_STATUSES: readonly PublishStatus[] = ['PRIVATE', 'REVIEWING'];

/** Statuses of a public copy. */
export const PUBLIC_STATUSES = ['PUBLISHED', 'WITHDRAWN', 'BLOCKED'] as const satisfies readonly PublishStatus[];

export function isWorkingRow(row: { publishStatus: PublishStatus }): boolean {
  return WORKING_STATUSES.includes(row.publishStatus);
}

/**
 * D-25: "up to date" = nothing was saved on the working row after its last publish. Every edit of a problem
 * (a set child's edit raises the set's version too), a worksheet (items included) or an image bumps its
 * updatedAt, and every publish stamps the link's updatedAt after its writes, so a timestamp comparison is enough.
 */
export function isUpToDate(workingUpdatedAt: Date, lastPublishedAt: Date): boolean {
  return workingUpdatedAt.getTime() <= lastPublishedAt.getTime();
}
