import { Injectable } from '@nestjs/common';
import { MockDatabase, type TagRow } from '../../../database/mock-database.js';
import type { TagsRepository } from './tags.repository.js';

@Injectable()
export class MockTagsRepository implements TagsRepository {
  constructor(private readonly db: MockDatabase) {}

  async findVisible(userId: number, q?: string): Promise<TagRow[]> {
    const needle = q?.toLocaleLowerCase('cs');
    return this.db.tags
      .filter((t) => t.isGlobal || t.ownerId === userId)
      .filter((t) => !needle || t.name.toLocaleLowerCase('cs').includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  }

  async findByIds(ids: number[]): Promise<TagRow[]> {
    return this.db.tags.filter((t) => ids.includes(t.id));
  }

  async insert(ownerId: number, name: string): Promise<TagRow> {
    const row: TagRow = { id: this.db.newTagId(), name, isGlobal: false, ownerId };
    this.db.tags.push(row);
    return row;
  }

  async rename(id: number, name: string): Promise<TagRow> {
    const row = this.db.tags.find((t) => t.id === id)!;
    row.name = name;
    this.db.sortAllRelations();
    return row;
  }

  async remove(id: number): Promise<void> {
    this.db.tags = this.db.tags.filter((t) => t.id !== id);
    for (const row of [...this.db.problems, ...this.db.worksheets]) row.tagIds = row.tagIds.filter((t) => t !== id);
  }
}
