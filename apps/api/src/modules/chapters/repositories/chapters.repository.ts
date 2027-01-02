import type { ChapterRow } from '../../../database/mock-database.js';

export type NewChapter = { ownerId: number; name: string; parentId: number | null };

export const CHAPTERS_REPOSITORY = Symbol('CHAPTERS_REPOSITORY');

/** Data access for chapters. Only queries, no decisions. Implementations: Mock…, Prisma… */
export interface ChaptersRepository {
  /** Global chapters plus the user's own personal ones, sorted by name. */
  findVisible(userId: number): Promise<ChapterRow[]>;
  findByIds(ids: number[]): Promise<ChapterRow[]>;
  /** Every chapter (the service walks the parent links to find descendants). */
  findAll(): Promise<ChapterRow[]>;
  /** A new personal chapter. */
  insert(data: NewChapter): Promise<ChapterRow>;
  update(id: number, data: { name: string; parentId: number | null }): Promise<ChapterRow>;
  /** Deletes the chapter with its links to problems and worksheets; its children get `childrenTo` as their parent. */
  remove(id: number, childrenTo: number | null): Promise<void>;
}
