import type { ProblemRow } from '../../../database/mock-database.js';

/**
 * The author sees everything of theirs; others see published problems and the ones shared with them
 * (`sharedWithMe`: a recipient of a teacher share of the problem, its set, or a worksheet that holds it; D-70).
 * Seeing is not editing: edit actions check the author on top of this.
 */
export function canView(problem: ProblemRow, userId: number, sharedWithMe: boolean): boolean {
  return problem.authorId === userId || problem.publishStatus === 'PUBLISHED' || sharedWithMe;
}

/** Whether canView depends on the share at all; when not, the caller skips the share lookup (no extra query). */
export function needsShareLookup(problem: ProblemRow, userId: number): boolean {
  return !canView(problem, userId, false);
}
