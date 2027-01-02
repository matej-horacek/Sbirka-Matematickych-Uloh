import { Inject, Injectable } from '@nestjs/common';
import type {
  AddItemRequest,
  ReorderItemRequest,
  WorksheetCreate,
  WorksheetDetail,
  WorksheetPage,
  WorksheetPatch,
  Publication,
  SharedWorksheet,
} from '@matematika/contracts';
import { ErrorCode } from '@matematika/contracts';
import type { PublishStatus, WorksheetRow } from '../../../database/mock-database.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeFilterIds, decodeId } from '../../../common/utils/ids.js';
import { parseIfMatch } from '../../../common/utils/if-match.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { ChaptersService } from '../../chapters/services/chapters.service.js';
import { ProblemsService } from '../../problems/services/problems.service.js';
import { isUpToDate, isWorkingRow, WORKING_STATUSES } from '../../publication-links/domain/working-row.js';
import { toPublication } from '../../publication-links/mappers/publication.mapper.js';
import { PublicationLinksService } from '../../publication-links/publication-links.service.js';
import { ShareAccessService } from '../../sharing/access/services/share-access.service.js';
import { TagsService } from '../../tags/services/tags.service.js';
import { UsersService } from '../../users/services/users.service.js';
import { canView, needsShareLookup } from '../domain/visibility.js';
import type { ListWorksheetsQuery } from '../dto/list-worksheets.query.js';
import type { ContentUrl } from '../../assets/mappers/asset.mapper.js';
import { toDetail, toListItem, toSharedWorksheet, type WorksheetLookups } from '../mappers/worksheet.mapper.js';
import {
  WORKSHEETS_REPOSITORY,
  type NewWorksheet,
  type WorksheetsRepository,
} from '../repositories/worksheets.repository.js';

/**
 * Facade of the worksheets module. Controllers call exactly one method here per request.
 * Problems are reached only through ProblemsService (the problems module's facade).
 */
@Injectable()
export class WorksheetsService {
  constructor(
    @Inject(WORKSHEETS_REPOSITORY) private readonly repo: WorksheetsRepository,
    private readonly problems: ProblemsService,
    private readonly users: UsersService,
    private readonly tags: TagsService,
    private readonly chapters: ChaptersService,
    private readonly links: PublicationLinksService,
    private readonly shareAccess: ShareAccessService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  // ---------- endpoints ----------

  /** D-55: mine = the caller's working worksheets, public = PUBLISHED public copies. Unknown filter ids are ignored. */
  async list(user: CurrentUserData, q: ListWorksheetsQuery): Promise<WorksheetPage> {
    const tagIds = decodeFilterIds(q.tagId, 'tagId');
    const chapterIds = decodeFilterIds(q.chapterId, 'chapterId');
    const { rows, total } = await this.repo.findMany(
      {
        ...(q.scope === 'mine'
          ? { authorId: user.id, publishStatuses: WORKING_STATUSES }
          : { publishStatus: 'PUBLISHED' as const, activeAuthorsOnly: true }),
        tagIds,
        chapterIds: chapterIds && (await this.chapters.withDescendants(chapterIds)),
        languageCode: q.language,
      },
      q.page,
      q.limit,
    );
    const lk = await this.lookups(rows, user.id);
    return { items: rows.map((r) => toListItem(r, lk)), meta: { page: q.page, limit: q.limit, total } };
  }

  async get(user: CurrentUserData, id: number): Promise<WorksheetDetail> {
    return this.detail(await this.findVisible(user, id), user);
  }

  /** A new worksheet is empty, PRIVATE and has no licence (chosen when publishing). */
  async create(user: CurrentUserData, body: WorksheetCreate): Promise<WorksheetDetail> {
    const row = await this.repo.insert({
      name: body.name,
      languageCode: body.language ?? null,
      difficulty: body.difficulty ?? null,
      authorId: user.id,
      publishStatus: 'PRIVATE',
      citationDisplay: 'INLINE',
      licenseId: null,
      version: 1,
      lockVersion: 1,
      originalWorksheetId: null,
      originalWorksheetVersion: null,
      tagIds: (await this.tagIds(user.id, body.tagIds)) ?? [],
      chapterIds: (await this.chapterIds(user.id, body.chapterIds)) ?? [],
    });
    return this.detail(row, user);
  }

  /**
   * POST /worksheets/{id}/copy. Anyone who can see the worksheet gets their own new worksheet, built from problems
   * in their library: their own working problems are referenced as they are; every other problem (someone else's,
   * or a public copy) is copied first (a set with its parts), as addItem does (D-27). Same order as the original.
   * Problems that moderation hides from the caller are left out, as in the worksheet they see (D-65, D-66).
   * The copy is PRIVATE, has no licence until it is published (D-59), and links to the original and its version.
   * Tags and chapters: only global ones, unless the caller owns the original. All in one transaction.
   */
  async copy(user: CurrentUserData, id: number): Promise<WorksheetDetail> {
    const original = await this.findVisible(user, id);
    const callerOwns = original.authorId === user.id;
    const itemIds = await this.liveItemIds(original.id);
    const problems = await this.problems.itemRowsFor(user, itemIds);

    const row = await this.tx.run(async () => {
      const items: number[] = [];
      for (const problemId of itemIds) {
        const problem = problems.get(problemId);
        if (!problem) continue;
        const reuse = problem.authorId === user.id && isWorkingRow(problem);
        items.push(reuse ? problem.id : await this.problems.copyForWorksheet(user, problem));
      }
      const created = await this.repo.insert({
        name: original.name,
        languageCode: original.languageCode,
        difficulty: original.difficulty,
        authorId: user.id,
        publishStatus: 'PRIVATE',
        citationDisplay: original.citationDisplay,
        licenseId: null,
        version: 1,
        lockVersion: 1,
        originalWorksheetId: original.id,
        originalWorksheetVersion: original.version,
        tagIds: callerOwns ? [...original.tagIds] : await this.tags.onlyGlobal(original.tagIds),
        chapterIds: callerOwns ? [...original.chapterIds] : await this.chapters.onlyGlobal(original.chapterIds),
      });
      await this.repo.replaceItems(created.id, items);
      return created;
    });
    return this.detail(row, user);
  }

  /**
   * Author only. Every PATCH raises lockVersion; version goes up only when name, difficulty or
   * language actually changes, not on tags or chapters alone (D-43).
   */
  async update(user: CurrentUserData, id: number, body: WorksheetPatch): Promise<WorksheetDetail> {
    const row = await this.findOwn(user, id);
    // Fast fail on a stale lock; the real guard is the atomic write below.
    if (body.lockVersion !== row.lockVersion) throw this.lockMismatch();

    const tagIds = await this.tagIds(user.id, body.tagIds);
    const chapterIds = await this.chapterIds(user.id, body.chapterIds);

    // PATCH semantics: a missing field stays unchanged, `null` clears it.
    const content: Partial<WorksheetRow> = {};
    if (body.name !== undefined) content.name = body.name;
    if (body.language !== undefined) content.languageCode = body.language;
    if (body.difficulty !== undefined) content.difficulty = body.difficulty;
    const contentChanged = (Object.keys(content) as (keyof WorksheetRow)[]).some((k) => content[k] !== row[k]);

    const updated = await this.repo.updateIfLockVersion(row.id, body.lockVersion, {
      ...content,
      ...(tagIds && { tagIds }),
      ...(chapterIds && { chapterIds }),
      ...(contentChanged && { version: row.version + 1 }),
    });
    if (!updated) throw this.lockMismatch();
    return this.detail(updated, user);
  }

  /** Author only. Soft delete; the worksheet's problems stay. A published worksheet's public copy is pulled (D-46). */
  async remove(user: CurrentUserData, id: number): Promise<void> {
    const row = await this.findOwn(user, id);
    await this.repo.softDelete([row.id]);
    const link = await this.links.findByWorkingId('worksheet', row.id);
    const publicCopy = link && (await this.repo.findById(link.publicId));
    if (publicCopy?.publishStatus === 'PUBLISHED') await this.repo.update(publicCopy.id, { publishStatus: 'WITHDRAWN' });
  }

  // ---------- items ----------
  // An item is a link (worksheet, problem, position). Every save writes the whole new order
  // (replaceItems), like set children. Raises lockVersion and version (D-43).

  /**
   * addWorksheetItem. Your own top-level problem goes in as a reference (D-32); anyone else's visible
   * problem is copied first and the copy goes in (D-27). afterId: missing = end, null = first.
   */
  async addItem(user: CurrentUserData, id: number, body: AddItemRequest): Promise<WorksheetDetail> {
    const ws = await this.findOwn(user, id);
    if (body.lockVersion !== ws.lockVersion) throw this.lockMismatch();

    const problemId = decodeId(body.problemId);
    if (problemId === null) throw ApiError.notFound();
    const problem = await this.problems.findVisibleRow(user, problemId); // 404 when not visible
    if (problem.parentId !== null) {
      throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'A set child cannot be added on its own. Add its set.');
    }
    const own = problem.authorId === user.id;
    const order = await this.liveItemIds(ws.id);
    if (own && order.includes(problem.id)) {
      throw ApiError.conflict(ErrorCode.ALREADY_IN_WORKSHEET, 'This problem is already in the worksheet.');
    }
    const insertAt = body.afterId === undefined ? order.length : this.indexAfter(order, body.afterId);

    // Claim the lock before copying, so a stale request never leaves an orphan copy behind.
    const updated = await this.claimLock(ws, body.lockVersion, this.lockMismatch());
    const itemId = own ? problem.id : await this.problems.copyForWorksheet(user, problem);
    order.splice(insertAt, 0, itemId);
    await this.repo.replaceItems(ws.id, order);
    return this.detail(updated, user);
  }

  /** reorderWorksheetItem. afterId is required: null = first, an item id = right after it. */
  async reorderItem(
    user: CurrentUserData,
    id: number,
    itemId: number,
    body: ReorderItemRequest,
  ): Promise<WorksheetDetail> {
    const ws = await this.findOwn(user, id);
    const order = await this.liveItemIds(ws.id);
    if (!order.includes(itemId)) throw ApiError.notFound();
    if (body.afterId !== null && decodeId(body.afterId) === itemId) {
      throw ApiError.badRequest('afterId must not be the item itself.');
    }
    const rest = order.filter((i) => i !== itemId);
    const insertAt = this.indexAfter(rest, body.afterId);
    if (body.lockVersion !== ws.lockVersion) throw this.lockMismatch();

    const updated = await this.claimLock(ws, body.lockVersion, this.lockMismatch());
    rest.splice(insertAt, 0, itemId);
    await this.repo.replaceItems(ws.id, rest);
    return this.detail(updated, user);
  }

  /**
   * removeWorksheetItem. Only unlinks: the problem stays in the caller's collection.
   * The lock comes in If-Match because DELETE has no body, so a mismatch is 412, not 409.
   */
  async removeItem(
    user: CurrentUserData,
    id: number,
    itemId: number,
    ifMatch: string | undefined,
  ): Promise<WorksheetDetail> {
    const ws = await this.findOwn(user, id);
    const lockVersion = parseIfMatch(ifMatch); // 400 when missing or malformed
    const order = await this.liveItemIds(ws.id);
    if (!order.includes(itemId)) throw ApiError.notFound();
    if (lockVersion !== ws.lockVersion) throw this.lockPreconditionFailed();

    const updated = await this.claimLock(ws, lockVersion, this.lockPreconditionFailed());
    await this.repo.replaceItems(
      ws.id,
      order.filter((i) => i !== itemId),
    );
    return this.detail(updated, user);
  }

  // ---------- facade for other modules (publication) ----------
  // Data access for the publication service, which makes the decisions (see ProblemsService).

  /** The caller's own working worksheet; 404/403 like the endpoints (a public copy → 403). */
  async findOwnRow(user: CurrentUserData, id: number): Promise<WorksheetRow> {
    return this.findOwn(user, id);
  }

  async rowById(id: number): Promise<WorksheetRow | undefined> {
    return this.repo.findById(id);
  }

  /** The worksheet's live item problem ids, in order. */
  itemIds(worksheetId: number): Promise<number[]> {
    return this.liveItemIds(worksheetId);
  }

  insertRow(data: NewWorksheet): Promise<WorksheetRow> {
    return this.repo.insert(data);
  }

  updateRow(id: number, data: Partial<WorksheetRow>): Promise<WorksheetRow> {
    return this.repo.update(id, data);
  }

  setStatus(id: number, status: PublishStatus): Promise<WorksheetRow> {
    return this.repo.update(id, { publishStatus: status });
  }

  replaceItems(worksheetId: number, problemIds: number[]): Promise<void> {
    return this.repo.replaceItems(worksheetId, problemIds);
  }

  /** Public copies, newest first (admins; `statuses` picks which). */
  listPublicCopies(statuses: readonly PublishStatus[], page: number, limit: number) {
    return this.repo.findMany({ publishStatuses: statuses }, page, limit);
  }

  unlinkFromPublicCopies(problemIds: number[]): Promise<void> {
    return this.repo.unlinkFromPublicCopies(problemIds);
  }

  detailFor(user: CurrentUserData, id: number): Promise<WorksheetDetail> {
    return this.get(user, id);
  }

  // ---------- helpers ----------

  private lockMismatch(): ApiError {
    return ApiError.conflict(ErrorCode.LOCK_MISMATCH, 'Someone saved this worksheet in between. Reload and try again.');
  }

  /** The same mismatch when the lock came in If-Match (412). */
  private lockPreconditionFailed(): ApiError {
    return ApiError.preconditionFailed(
      ErrorCode.LOCK_MISMATCH,
      'Someone saved this worksheet in between. Reload and try again.',
    );
  }

  /**
   * The atomic guard of every item change: raises lockVersion and version only when the lock still
   * matches, otherwise throws `onMismatch`. The checks before it are only fast fails.
   */
  private async claimLock(ws: WorksheetRow, lockVersion: number, onMismatch: ApiError): Promise<WorksheetRow> {
    const updated = await this.repo.updateIfLockVersion(ws.id, lockVersion, { version: ws.version + 1 });
    if (!updated) throw onMismatch;
    return updated;
  }

  /**
   * The worksheet's item problem ids in order, live problems only ("deleted problems are left out").
   * Saving writes back only these, so links to deleted problems disappear on the next item change.
   */
  private async liveItemIds(worksheetId: number): Promise<number[]> {
    const ids = (await this.repo.findItems([worksheetId])).map((i) => i.problemId);
    const live = await this.problems.liveIds(ids);
    return ids.filter((pid) => live.has(pid));
  }

  /** Index to insert at: null = 0 (first), an item id = right after it; an id not in `order` is 400. */
  private indexAfter(order: number[], afterId: string | null): number {
    if (afterId === null) return 0;
    const index = order.indexOf(decodeId(afterId) ?? -1);
    if (index < 0) throw ApiError.badRequest('afterId is not an item of this worksheet.');
    return index + 1;
  }

  /**
   * Student view (anonymous student link): the live worksheet with its live problems, without results,
   * or undefined when the worksheet is deleted or its author is banned. No visibility check: the student link decides access.
   */
  async sharedView(id: number, contentUrl: ContentUrl): Promise<SharedWorksheet | undefined> {
    const row = await this.repo.findById(id);
    if (!row || (await this.users.isBanned(row.authorId))) return undefined;
    const ids = (await this.repo.findItems([row.id])).map((i) => i.problemId);
    const problems = await this.problems.sharedViewsByIds(ids, contentUrl);
    const items = ids.flatMap((pid) => problems.get(pid) ?? []); // deleted problems are left out
    return toSharedWorksheet(row, items, {
      users: await this.users.refsByIds([row.authorId]),
      tags: await this.tags.refsByIds(row.tagIds, null),
      chapters: await this.chapters.refsByIds(row.chapterIds, null),
    });
  }

  /**
   * Whether this worksheet shows the image; undefined when it is deleted or its author is banned. `withResults`
   * false = as sharedView(id) shows it to students, true = with the results too (admin review).
   */
  async showsImage(id: number, assetId: number, options: { withResults: boolean }): Promise<boolean | undefined> {
    const row = await this.repo.findById(id);
    if (!row || (await this.users.isBanned(row.authorId))) return undefined;
    return this.shareAccess.worksheetShowsImage(row.id, assetId, options);
  }

  /**
   * 404 when the worksheet doesn't exist (or is deleted) or the caller can't see it. A banned author's worksheets are
   * hidden from others (D-66). Admins see every public copy, blocked ones too.
   */
  private async findVisible(user: CurrentUserData, id: number): Promise<WorksheetRow> {
    const row = await this.repo.findById(id);
    if (!row) throw ApiError.notFound();
    if (user.role === 'ADMIN' && !isWorkingRow(row)) return row;
    const shared =
      needsShareLookup(row, user.id) &&
      (await this.shareAccess.isSharedWithTeacher({ type: 'WORKSHEET', id: row.id }, user.id));
    if (!canView(row, user.id, shared)) throw ApiError.notFound();
    if (row.authorId !== user.id && (await this.users.isBanned(row.authorId))) throw ApiError.notFound();
    return row;
  }

  /**
   * Author only: others get 403 on a published worksheet and 404 on a private one. Only a working worksheet:
   * a public copy changes only by publishing again (D-25), so it is a 403 for its author too.
   */
  private async findOwn(user: CurrentUserData, id: number): Promise<WorksheetRow> {
    const row = await this.findVisible(user, id);
    if (row.authorId !== user.id) throw ApiError.forbidden();
    if (!isWorkingRow(row)) {
      throw ApiError.forbidden('This is a public copy. Change your own worksheet and publish it again.');
    }
    return row;
  }

  /** The whole worksheet with its live items in order (what every item endpoint returns). */
  private async detail(row: WorksheetRow, user: CurrentUserData): Promise<WorksheetDetail> {
    const ids = (await this.repo.findItems([row.id])).map((i) => i.problemId);
    const details = await this.problems.detailsByIds(user, ids);
    const items = ids.flatMap((pid) => details.get(pid) ?? []); // deleted problems are left out
    return toDetail(row, items, await this.lookups([row], user.id), user.id, await this.publication(row, user));
  }

  /** The `publication` block: only for the author of a working worksheet (undefined otherwise). */
  private async publication(row: WorksheetRow, user: CurrentUserData): Promise<Publication | null | undefined> {
    if (row.authorId !== user.id || !isWorkingRow(row)) return undefined;
    const link = await this.links.findByWorkingId('worksheet', row.id);
    if (!link) return null;
    const publicCopy = await this.repo.findById(link.publicId);
    if (!publicCopy) return null;
    return toPublication(link, publicCopy, isUpToDate(row.updatedAt, link.updatedAt));
  }

  /**
   * Batch-loads everything the mapper needs: one lookup per related table.
   * `viewerId` decides which personal tags and chapters are included.
   */
  private async lookups(rows: WorksheetRow[], viewerId: number): Promise<WorksheetLookups> {
    const links = await this.repo.findItems(rows.map((r) => r.id));
    const live = await this.problems.liveIds(links.map((l) => l.problemId));
    const itemCounts = new Map<number, number>();
    for (const l of links) {
      if (live.has(l.problemId)) itemCounts.set(l.worksheetId, (itemCounts.get(l.worksheetId) ?? 0) + 1);
    }
    return {
      users: await this.users.refsByIds(rows.map((r) => r.authorId)),
      tags: await this.tags.refsByIds(rows.flatMap((r) => r.tagIds), viewerId),
      chapters: await this.chapters.refsByIds(rows.flatMap((r) => r.chapterIds), viewerId),
      itemCounts,
    };
  }

  /** Request tag ids → checked integer ids; undefined when the field was not sent. */
  private async tagIds(userId: number, ids: string[] | undefined): Promise<number[] | undefined> {
    if (ids === undefined) return undefined;
    const decoded = this.decodeAll(ids, 'tagIds');
    if ((await this.tags.findNotUsable(userId, decoded)).length) throw ApiError.badRequest('tagIds: unknown tag');
    return decoded;
  }

  private async chapterIds(userId: number, ids: string[] | undefined): Promise<number[] | undefined> {
    if (ids === undefined) return undefined;
    const decoded = this.decodeAll(ids, 'chapterIds');
    if ((await this.chapters.findNotUsable(userId, decoded)).length) {
      throw ApiError.badRequest('chapterIds: unknown chapter');
    }
    return decoded;
  }

  private decodeAll(ids: string[], field: string): number[] {
    return ids.map((value, i) => {
      const id = decodeId(value);
      if (id === null) throw ApiError.badRequest(`${field}.${i}: invalid id`);
      return id;
    });
  }
}
