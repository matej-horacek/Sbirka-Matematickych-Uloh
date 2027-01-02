import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type ChapterList, type ChapterNode, type ChapterRef } from '@matematika/contracts';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeId } from '../../../common/utils/ids.js';
import { sameName } from '../../../common/utils/personal-name.js';
import type { ChapterRow } from '../../../database/mock-database.js';
import type { CreateChapterBody, UpdateChapterBody } from '../dto/chapter.body.js';
import { CHAPTERS_REPOSITORY, type ChaptersRepository } from '../repositories/chapters.repository.js';
import { toChapterNode, toChapterRef } from '../mappers/chapter.mapper.js';

/** Facade of the chapters module. */
@Injectable()
export class ChaptersService {
  constructor(@Inject(CHAPTERS_REPOSITORY) private readonly repo: ChaptersRepository) {}

  /** Flat list; the frontend builds the tree from parentId. */
  async list(userId: number): Promise<ChapterList> {
    return { items: (await this.repo.findVisible(userId)).map(toChapterNode) };
  }

  async create(userId: number, body: CreateChapterBody): Promise<ChapterNode> {
    const visible = await this.repo.findVisible(userId);
    const parentId = this.parentId(visible, body.parentId ?? null);
    this.assertNameFree(visible, body.name, parentId);
    return toChapterNode(await this.repo.insert({ ownerId: userId, name: body.name, parentId }));
  }

  /** Rename and/or move. A field that was not sent keeps its value. */
  async update(userId: number, id: number, body: UpdateChapterBody): Promise<ChapterNode> {
    const row = await this.findOwn(userId, id);
    const visible = await this.repo.findVisible(userId);
    const name = body.name ?? row.name;
    const parentId = body.parentId === undefined ? row.parentId : this.parentId(visible, body.parentId);
    if (parentId !== null && (await this.withDescendants([id])).includes(parentId)) {
      throw ApiError.conflict(ErrorCode.CHAPTER_CYCLE, 'A chapter cannot be moved under itself or its own subchapter.');
    }
    this.assertNameFree(visible, name, parentId, id);
    return toChapterNode(await this.repo.update(id, { name, parentId }));
  }

  /** Subchapters move up to its parent; it is taken off every problem and worksheet, versions don't change (D-69). */
  async remove(userId: number, id: number): Promise<void> {
    const row = await this.findOwn(userId, id);
    await this.repo.remove(id, row.parentId);
  }

  /**
   * For showing chapters on content. Personal ones are their owner's private notes (D-69), so the viewer gets only
   * global ones and their own; the rest is missing from the map and the mappers skip it. null = not logged in.
   */
  async refsByIds(ids: number[], viewerId: number | null): Promise<Map<number, ChapterRef>> {
    const rows = await this.repo.findByIds([...new Set(ids)]);
    return new Map(rows.filter((c) => c.isGlobal || c.ownerId === viewerId).map((c) => [c.id, toChapterRef(c)]));
  }

  /** The given chapters plus all their descendants (filtering by a parent includes its children). */
  async withDescendants(ids: number[]): Promise<number[]> {
    const all = await this.repo.findAll();
    const result = new Set(ids);
    let added = true;
    while (added) {
      added = false;
      for (const c of all) {
        if (c.parentId !== null && result.has(c.parentId) && !result.has(c.id)) {
          result.add(c.id);
          added = true;
        }
      }
    }
    return [...result];
  }

  /** Ids the user may attach: global or their own. Returns the ids that are not allowed. */
  async findNotUsable(userId: number, ids: number[]): Promise<number[]> {
    const usable = new Set((await this.repo.findVisible(userId)).map((c) => c.id));
    return ids.filter((id) => !usable.has(id));
  }

  /** For copies: keeps only global chapters. */
  async onlyGlobal(ids: number[]): Promise<number[]> {
    return (await this.repo.findByIds(ids)).filter((c) => c.isGlobal).map((c) => c.id);
  }

  /** Someone else's personal chapter is a 404 (its existence stays private), a global one a 403. */
  private async findOwn(userId: number, id: number): Promise<ChapterRow> {
    const [row] = await this.repo.findByIds([id]);
    if (!row || (!row.isGlobal && row.ownerId !== userId)) throw ApiError.notFound();
    if (row.isGlobal) throw ApiError.forbidden('Global chapters cannot be changed.');
    return row;
  }

  /** A parent is a global chapter or the user's own. */
  private parentId(visible: ChapterRow[], value: string | null): number | null {
    if (value === null) return null;
    const id = decodeId(value);
    if (id === null || !visible.some((c) => c.id === id)) throw ApiError.badRequest('parentId: unknown chapter');
    return id;
  }

  private assertNameFree(visible: ChapterRow[], name: string, parentId: number | null, exceptId?: number): void {
    if (visible.some((c) => c.id !== exceptId && c.parentId === parentId && sameName(c.name, name))) {
      throw ApiError.conflict(ErrorCode.NAME_TAKEN, 'A chapter with this name already exists here.');
    }
  }
}
