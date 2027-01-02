import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type TagPage, type TagRef } from '@matematika/contracts';
import { ApiError } from '../../../common/errors/api-error.js';
import { sameName } from '../../../common/utils/personal-name.js';
import type { TagRow } from '../../../database/mock-database.js';
import { TAGS_REPOSITORY, type TagsRepository } from '../repositories/tags.repository.js';
import { toTagRef } from '../mappers/tag.mapper.js';

/** Facade of the tags module. */
@Injectable()
export class TagsService {
  constructor(@Inject(TAGS_REPOSITORY) private readonly repo: TagsRepository) {}

  async list(userId: number, q: string | undefined, page: number, limit: number): Promise<TagPage> {
    const all = await this.repo.findVisible(userId, q);
    const items = all.slice((page - 1) * limit, page * limit).map(toTagRef);
    return { items, meta: { page, limit, total: all.length } };
  }

  async create(userId: number, name: string): Promise<TagRef> {
    await this.assertNameFree(userId, name);
    return toTagRef(await this.repo.insert(userId, name));
  }

  async rename(userId: number, id: number, name: string): Promise<TagRef> {
    await this.findOwn(userId, id);
    await this.assertNameFree(userId, name, id);
    return toTagRef(await this.repo.rename(id, name));
  }

  /** Also takes the tag off every problem and worksheet; their versions don't change (D-69). */
  async remove(userId: number, id: number): Promise<void> {
    await this.findOwn(userId, id);
    await this.repo.remove(id);
  }

  /**
   * For showing tags on content. Personal ones are their owner's private notes (D-69), so the viewer gets only
   * global ones and their own; the rest is missing from the map and the mappers skip it. null = not logged in.
   */
  async refsByIds(ids: number[], viewerId: number | null): Promise<Map<number, TagRef>> {
    const rows = await this.repo.findByIds([...new Set(ids)]);
    return new Map(rows.filter((t) => t.isGlobal || t.ownerId === viewerId).map((t) => [t.id, toTagRef(t)]));
  }

  /** Ids the user may attach: global or their own. Returns the ids that are not allowed. */
  async findNotUsable(userId: number, ids: number[]): Promise<number[]> {
    const usable = new Set((await this.repo.findVisible(userId)).map((t) => t.id));
    return ids.filter((id) => !usable.has(id));
  }

  /** For copies: keeps only global tags. */
  async onlyGlobal(ids: number[]): Promise<number[]> {
    return (await this.repo.findByIds(ids)).filter((t) => t.isGlobal).map((t) => t.id);
  }

  /** Someone else's personal tag is a 404 (its existence stays private), a global one a 403. */
  private async findOwn(userId: number, id: number): Promise<TagRow> {
    const [row] = await this.repo.findByIds([id]);
    if (!row || (!row.isGlobal && row.ownerId !== userId)) throw ApiError.notFound();
    if (row.isGlobal) throw ApiError.forbidden('Global tags cannot be changed.');
    return row;
  }

  private async assertNameFree(userId: number, name: string, exceptId?: number): Promise<void> {
    const taken = (await this.repo.findVisible(userId)).some((t) => t.id !== exceptId && sameName(t.name, name));
    if (taken) throw ApiError.conflict(ErrorCode.NAME_TAKEN, 'A tag with this name already exists.');
  }
}
