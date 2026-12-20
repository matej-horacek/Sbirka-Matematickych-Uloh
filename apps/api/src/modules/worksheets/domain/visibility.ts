import type { WorksheetRow } from '../../../database/mock-database.js';

/**
 * The author sees everything of theirs; others see published worksheets and the ones shared with them
 * (`sharedWithMe`: a recipient of the worksheet's teacher share). Seeing is not editing: edit actions check the
 * author on top of this.
 */
export function canView(worksheet: WorksheetRow, userId: number, sharedWithMe: boolean): boolean {
  return worksheet.authorId === userId || worksheet.publishStatus === 'PUBLISHED' || sharedWithMe;
}

/** Whether canView depends on the share at all; when not, the caller skips the share lookup (no extra query). */
export function needsShareLookup(worksheet: WorksheetRow, userId: number): boolean {
  return !canView(worksheet, userId, false);
}
