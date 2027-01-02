import { Injectable } from '@nestjs/common';
import { MockDatabase, type ChapterRow } from '../../../database/mock-database.js';
import type { ChaptersRepository, NewChapter } from './chapters.repository.js';

@Injectable()
export class MockChaptersRepository implements ChaptersRepository {
  constructor(private readonly db: MockDatabase) {}

  async findVisible(userId: number): Promise<ChapterRow[]> {
    return this.db.chapters
      .filter((c) => c.isGlobal || c.ownerId === userId)
      .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  }

  async findByIds(ids: number[]): Promise<ChapterRow[]> {
    return this.db.chapters.filter((c) => ids.includes(c.id));
  }

  async findAll(): Promise<ChapterRow[]> {
    return this.db.chapters;
  }

  async insert(data: NewChapter): Promise<ChapterRow> {
    const row: ChapterRow = { ...data, id: this.db.newChapterId(), isGlobal: false };
    this.db.chapters.push(row);
    return row;
  }

  async update(id: number, data: { name: string; parentId: number | null }): Promise<ChapterRow> {
    const row = this.db.chapters.find((c) => c.id === id)!;
    Object.assign(row, data);
    this.db.sortAllRelations();
    return row;
  }

  async remove(id: number, childrenTo: number | null): Promise<void> {
    this.db.chapters = this.db.chapters.filter((c) => c.id !== id);
    for (const c of this.db.chapters) if (c.parentId === id) c.parentId = childrenTo;
    for (const row of [...this.db.problems, ...this.db.worksheets]) {
      row.chapterIds = row.chapterIds.filter((c) => c !== id);
    }
  }
}
