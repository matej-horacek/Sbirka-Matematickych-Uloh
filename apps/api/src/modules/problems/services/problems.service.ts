import { Inject, Injectable } from '@nestjs/common';
import type {
  AddAttachmentRequest,
  AddChildRequest,
  ReorderChildRequest,
  UpdateAttachmentRequest,
  ProblemCreate,
  ProblemDetail,
  ProblemList,
  ProblemPage,
  ProblemPatch,
  Publication,
  SharedProblem,
} from '@matematika/contracts';
import { ErrorCode } from '@matematika/contracts';
import type {
  AttachmentRow,
  ProblemRevisionRow,
  ProblemRow,
  PublishStatus,
} from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeFilterIds, decodeId } from '../../../common/utils/ids.js';
import { parseIfMatch } from '../../../common/utils/if-match.js';
import { ChaptersService } from '../../chapters/services/chapters.service.js';
import { LicensesService } from '../../licenses/services/licenses.service.js';
import { isUpToDate, isWorkingRow, WORKING_STATUSES } from '../../publication-links/domain/working-row.js';
import { toPublication } from '../../publication-links/mappers/publication.mapper.js';
import { PublicationLinksService } from '../../publication-links/publication-links.service.js';
import { ShareAccessService } from '../../sharing/access/services/share-access.service.js';
import { TagsService } from '../../tags/services/tags.service.js';
import { UsersService } from '../../users/services/users.service.js';
import { contentFields } from '../domain/content-fields.js';
import { isShownWithoutResult } from '../domain/problem-text.js';
import { parentMayHaveResult } from '../domain/set-rules.js';
import { canView, needsShareLookup } from '../domain/visibility.js';
import type { ListProblemsQuery } from '../dto/list-problems.query.js';
import type { ContentUrl } from '../../assets/mappers/asset.mapper.js';
import { toDetail, toListItem, toSharedProblem, type ProblemLookups } from '../mappers/problem.mapper.js';
import {
  PROBLEMS_REPOSITORY,
  type AttachmentData,
  type NewProblem,
  type NewProblemRevision,
  type ProblemsRepository,
} from '../repositories/problems.repository.js';
import { ProblemAttachmentsService } from './problem-attachments.service.js';
import { ProblemCopiesService } from './problem-copies.service.js';
import { ProblemRelationsService } from './problem-relations.service.js';
import { ProblemSetsService } from './problem-sets.service.js';
import { ProblemTextService } from './problem-text.service.js';


/**
 * Facade of the problems module: the only service other modules may use.
 * Controllers call exactly one method here per request.
 */
@Injectable()
export class ProblemsService {
  constructor(
    @Inject(PROBLEMS_REPOSITORY) private readonly repo: ProblemsRepository,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
    private readonly text: ProblemTextService,
    private readonly sets: ProblemSetsService,
    private readonly copies: ProblemCopiesService,
    private readonly attachments: ProblemAttachmentsService,
    private readonly relations: ProblemRelationsService,
    private readonly users: UsersService,
    private readonly tags: TagsService,
    private readonly chapters: ChaptersService,
    private readonly licenses: LicensesService,
    private readonly links: PublicationLinksService,
    private readonly shareAccess: ShareAccessService,
  ) {}

  // ---------- endpoints ----------

  async list(user: CurrentUserData, q: ListProblemsQuery): Promise<ProblemPage> {
    const tagIds = decodeFilterIds(q.tagId, 'tagId');
    const chapterIds = decodeFilterIds(q.chapterId, 'chapterId');
    const { rows, total } = await this.repo.findMany(
      {
        // D-55: mine = the caller's working rows, public = public copies that are PUBLISHED.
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

  async get(user: CurrentUserData, id: number): Promise<ProblemDetail> {
    return this.detail(await this.findVisible(user, id), user);
  }

  async create(user: CurrentUserData, body: ProblemCreate): Promise<ProblemDetail> {
    const tagIds = (await this.relations.tagIds(user.id, body.tagIds)) ?? [];
    const chapterIds = (await this.relations.chapterIds(user.id, body.chapterIds)) ?? [];

    const text = await this.text.prepare(user, { assignment: body.assignment, result: body.result });

    const data: NewProblem = {
      name: body.name!,
      assignment: text.assignment!,
      result: text.result ?? null,
      languageCode: body.language ?? null,
      difficulty: body.difficulty ?? null,
      authorId: user.id,
      publishStatus: 'PRIVATE',
      version: 1,
      minorVersion: 0,
      lockVersion: 1,
      parentId: null,
      position: null,
      originalProblemId: null,
      originalProblemVersion: null,
      // New problems start as OWN with no licence; the licence is chosen when publishing.
      source: {
        originType: 'OWN',
        sourceCitationText: null,
        licenseId: null,
        licenseNote: null,
        citationAudience: 'PUBLIC',
        showInWeb: true,
        showInPdf: true,
      },
      tagIds,
      chapterIds,
    };
    const row = await this.tx.run(async () => {
      const created = await this.repo.insert(data);
      await this.attachments.syncText(created);
      return created;
    });
    return this.detail(row, user);
  }

  /**
   * Any own problem, a set child included (spec 2.0.0, R-009), with the problem's own lockVersion.
   * A child edit also raises its set's version, but not the set's lockVersion.
   * Returns `accepted: true` when the change must wait for review (HTTP 202).
   */
  async update(
    user: CurrentUserData,
    id: number,
    body: ProblemPatch,
  ): Promise<{ accepted: boolean; problem: ProblemDetail }> {
    const row = await this.findOwn(user, id);
    // Fast fail on a stale lock; the real guard is the atomic write below.
    if (body.lockVersion !== row.lockVersion) throw this.lockMismatch();

    const childCount = (await this.repo.findChildren(row.id)).length;
    const result = body.result !== undefined ? body.result : row.result;
    if (!parentMayHaveResult(result, childCount)) {
      throw ApiError.conflict(ErrorCode.SET_PARENT_HAS_RESULT, 'A set parent must not have a result.');
    }
    const tagIds = await this.relations.tagIds(user.id, body.tagIds);
    const chapterIds = await this.relations.chapterIds(user.id, body.chapterIds);
    const text = await this.text.prepare(user, { assignment: body.assignment, result: body.result });

    // The problem, or the set it belongs to, is published and the author is not trusted.
    const parent = row.parentId === null ? undefined : await this.repo.findById(row.parentId);
    const published = row.publishStatus === 'PUBLISHED' || parent?.publishStatus === 'PUBLISHED';
    if (published && user.trust !== 'TRUSTED' && user.role !== 'ADMIN') {
      // TODO: store the change as a problem_revision waiting for review.
      return { accepted: true, problem: await this.detail(row, user) };
    }

    // TODO: a trusted user's minor edit bumps minor_version instead of version.
    const updated = await this.tx.run(async () => {
      const saved = await this.repo.updateIfLockVersion(row.id, body.lockVersion, {
        ...contentFields(body),
        ...text,
        ...(tagIds && { tagIds }),
        ...(chapterIds && { chapterIds }),
        version: row.version + 1,
      });
      if (!saved) throw this.lockMismatch();
      await this.attachments.syncText(saved);
      // The set as it is after the write, so a child moved in meanwhile still bumps the right set.
      if (saved.parentId !== null) await this.repo.incrementVersion(saved.parentId);
      return saved;
    });
    return { accepted: false, problem: await this.detail(updated, user) };
  }

  async remove(user: CurrentUserData, id: number): Promise<void> {
    const row = await this.findOwn(user, id);
    if (row.parentId !== null) {
      throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'Delete a set child through its parent.');
    }
    await this.repo.softDelete([row.id, ...(await this.repo.findChildren(row.id)).map((c) => c.id)]);
    await this.withdrawPublicCopy(row.id);
  }

  async copy(user: CurrentUserData, id: number): Promise<ProblemDetail> {
    const original = await this.findVisible(user, id);
    return this.detail(await this.copies.copy(user.id, original), user);
  }

  async dissolve(user: CurrentUserData, id: number): Promise<ProblemList> {
    const row = await this.findOwn(user, id);
    if (row.parentId !== null) {
      throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'A set child cannot be dissolved.');
    }
    const children = await this.repo.findChildren(row.id);
    if (!children.length) throw ApiError.conflict(ErrorCode.NOT_A_SET, 'This problem is not a set.');
    const freed = await this.sets.dissolve(row, children);
    const lk = await this.lookups(freed, user.id);
    return { items: freed.map((r) => toListItem(r, lk)) };
  }

  /** addSetChild – the set's author. Returns the whole set; `accepted` means 202 (waiting for review). */
  async addSetChild(
    user: CurrentUserData,
    id: number,
    body: AddChildRequest,
  ): Promise<{ accepted: boolean; problem: ProblemDetail }> {
    const set = await this.findOwn(user, id);
    const { accepted } = await this.sets.addChild(user, set, body);
    return { accepted, problem: await this.detail((await this.repo.findById(id))!, user) };
  }

  /** reorderSetChild – the set's author. */
  async reorderSetChild(
    user: CurrentUserData,
    id: number,
    childId: number,
    body: ReorderChildRequest,
  ): Promise<{ accepted: boolean; problem: ProblemDetail }> {
    const set = await this.findOwn(user, id);
    const { accepted } = await this.sets.reorderChild(user, set, childId, body);
    return { accepted, problem: await this.detail((await this.repo.findById(id))!, user) };
  }

  /** removeSetChild – the set's author; the lock comes from the If-Match header. */
  async removeSetChild(
    user: CurrentUserData,
    id: number,
    childId: number,
    ifMatch: string | undefined,
  ): Promise<{ accepted: boolean; problem: ProblemDetail }> {
    const set = await this.findOwn(user, id);
    const { accepted } = await this.sets.removeChild(user, set, childId, parseIfMatch(ifMatch));
    return { accepted, problem: await this.detail((await this.repo.findById(id))!, user) };
  }

  /** addProblemAttachment – the author; a set child through its own id. Returns the whole problem. */
  async addAttachment(user: CurrentUserData, id: number, body: AddAttachmentRequest): Promise<ProblemDetail> {
    return this.detail(await this.attachments.add(user, await this.findOwn(user, id), body), user);
  }

  /** updateProblemAttachment – the author: move and/or resize an image. */
  async updateAttachment(
    user: CurrentUserData,
    id: number,
    assetId: number,
    body: UpdateAttachmentRequest,
  ): Promise<ProblemDetail> {
    return this.detail(await this.attachments.update(await this.findOwn(user, id), assetId, body), user);
  }

  /** removeProblemAttachment – the author; the lock comes from the If-Match header. */
  async removeAttachment(
    user: CurrentUserData,
    id: number,
    assetId: number,
    ifMatch: string | undefined,
  ): Promise<ProblemDetail> {
    const problem = await this.findOwn(user, id);
    return this.detail(await this.attachments.remove(problem, assetId, parseIfMatch(ifMatch)), user);
  }

  // ---------- facade for other modules (publication) ----------
  // Data access for the publication service, which makes the decisions. It writes public copies only through
  // these, inside its own transaction (TransactionRunner).

  /** The caller's own WORKING problem with its children; 404/403 like the endpoints (a public copy → 403). */
  async findOwnWithChildren(
    user: CurrentUserData,
    id: number,
  ): Promise<{ problem: ProblemRow; children: ProblemRow[] }> {
    const problem = await this.findOwn(user, id);
    return { problem, children: await this.repo.findChildren(problem.id) };
  }

  /** The caller's own working problem; same rules as findOwn. */
  async findOwnRow(user: CurrentUserData, id: number): Promise<ProblemRow> {
    return this.findOwn(user, id);
  }

  /** Live problems by id (no visibility check); missing ids are left out. */
  async rowsByIds(ids: number[]): Promise<Map<number, ProblemRow>> {
    const out = new Map<number, ProblemRow>();
    for (const id of new Set(ids)) {
      const row = await this.repo.findById(id);
      if (row) out.set(id, row);
    }
    return out;
  }

  childrenOf(id: number): Promise<ProblemRow[]> {
    return this.repo.findChildren(id);
  }

  attachmentsOf(problemIds: number[]): Promise<AttachmentRow[]> {
    return this.repo.findAttachments(problemIds);
  }

  insertRow(data: NewProblem): Promise<ProblemRow> {
    return this.repo.insert(data);
  }

  updateRow(id: number, data: Partial<ProblemRow>): Promise<ProblemRow> {
    return this.repo.update(id, data);
  }

  setStatus(ids: number[], status: PublishStatus): Promise<unknown> {
    return Promise.all(ids.map((id) => this.repo.update(id, { publishStatus: status })));
  }

  renumberChildren(parentId: number, orderedChildIds: number[]): Promise<void> {
    return this.repo.renumberChildren(parentId, orderedChildIds);
  }

  replaceAttachments(problemId: number, rows: AttachmentData[]): Promise<void> {
    return this.repo.replaceAttachments(problemId, rows);
  }

  insertRevision(data: NewProblemRevision): Promise<ProblemRevisionRow> {
    return this.repo.insertRevision(data);
  }

  /** Top-level public copies, newest first (admins; `statuses` picks which). */
  listPublicCopies(statuses: readonly PublishStatus[], page: number, limit: number) {
    return this.repo.findMany({ publishStatuses: statuses }, page, limit);
  }

  detachFromPublicCopies(assetId: number): Promise<void> {
    return this.repo.detachFromPublicCopies(assetId);
  }

  async detailFor(user: CurrentUserData, id: number): Promise<ProblemDetail> {
    return this.get(user, id);
  }

  // ---------- facade for other modules (worksheets) ----------

  /** A live problem the caller can see; 404 otherwise (same rule as getProblem). */
  async findVisibleRow(user: CurrentUserData, id: number): Promise<ProblemRow> {
    return this.findVisible(user, id);
  }

  /**
   * D-27: someone else's problem goes into a worksheet as the caller's own copy (a set with its children).
   * Returns the copy's id.
   * TODO (D-25): copy the original's public copy once public copies exist; until then the visible row itself.
   */
  async copyForWorksheet(user: CurrentUserData, original: ProblemRow): Promise<number> {
    return (await this.copies.copy(user.id, original)).id;
  }

  /**
   * The problems among `ids` that `user` sees as items of a worksheet, by id; deleted or unknown ids are missing.
   * No visibility check: the worksheet decides who may see its items. Only what moderation hides is left out:
   * someone else's problem that is BLOCKED or whose author is banned, for everyone but admins.
   */
  async itemRowsFor(user: CurrentUserData, ids: number[]): Promise<Map<number, ProblemRow>> {
    const rows = await this.rowsByIds(ids);
    for (const row of rows.values()) {
      if (row.authorId !== user.id && user.role !== 'ADMIN' && (await this.isModerated(row))) rows.delete(row.id);
    }
    return rows;
  }

  /**
   * Details of itemRowsFor(user, ids), by id.
   * TODO (D-28): when worksheets can be published, decide what others see of the author's private items.
   */
  async detailsByIds(user: CurrentUserData, ids: number[]): Promise<Map<number, ProblemDetail>> {
    const out = new Map<number, ProblemDetail>();
    for (const [id, row] of await this.itemRowsFor(user, ids)) out.set(id, await this.detail(row, user));
    return out;
  }

  /**
   * Student view (anonymous student link): the live problems among `ids` in the student shape, without
   * results. No visibility check: the student link decides access. `contentUrl` = the link's route for images.
   */
  async sharedViewsByIds(ids: number[], contentUrl: ContentUrl): Promise<Map<number, SharedProblem>> {
    const rows: { row: ProblemRow; children: ProblemRow[] }[] = [];
    for (const id of ids) {
      const row = await this.repo.findById(id);
      if (row && !(await this.isModerated(row))) rows.push({ row, children: await this.repo.findChildren(row.id) });
    }
    const all = rows.flatMap((r) => [r.row, ...r.children]);
    const lk = {
      ...(await this.lookups(all, null)),
      attachments: await this.attachments.byProblemIds(
        all.map((r) => r.id),
        contentUrl,
      ),
    };
    // Students don't get the result, so not the images that are only there either.
    for (const row of all) {
      const shown = lk.attachments.get(row.id)?.filter((a) => {
        const assetId = decodeId(a.asset.id);
        return assetId !== null && isShownWithoutResult(assetId, a.placement, row.assignment);
      });
      if (shown) lk.attachments.set(row.id, shown);
    }
    return new Map(rows.map(({ row, children }) => [row.id, toSharedProblem(row, children, lk)]));
  }

  /** Hidden by an admin: blocked itself (D-65), or its author is banned (D-66). */
  private async isModerated(row: ProblemRow): Promise<boolean> {
    return row.publishStatus === 'BLOCKED' || this.users.isBanned(row.authorId);
  }

  /** Whether one of these problems, or a part of one that is a set, has this image (admin review). */
  async showsImage(ids: number[], assetId: number): Promise<boolean> {
    return this.repo.isAttachedWithin(assetId, ids);
  }

  /** Which of these ids are live problems (for worksheet item counts). */
  async liveIds(ids: number[]): Promise<Set<number>> {
    const live = new Set<number>();
    for (const id of ids) if (await this.repo.findById(id)) live.add(id);
    return live;
  }

  // ---------- helpers ----------

  private lockMismatch(): ApiError {
    return ApiError.conflict(ErrorCode.LOCK_MISMATCH, 'Someone saved this problem in between. Reload and try again.');
  }

  /**
   * 404 when the problem doesn't exist or the caller can't see it (author, published, or shared with them, also as a part of a shared set or worksheet). A banned
   * author's problems are hidden from others (D-66). Admins see every public copy, blocked ones too.
   */
  private async findVisible(user: CurrentUserData, id: number): Promise<ProblemRow> {
    const row = await this.repo.findById(id);
    if (!row) throw ApiError.notFound();
    if (user.role === 'ADMIN' && !isWorkingRow(row)) return row;
    const shared =
      needsShareLookup(row, user.id) &&
      (await this.shareAccess.isSharedWithTeacher({ type: 'PROBLEM', id: row.id }, user.id));
    if (!canView(row, user.id, shared)) throw ApiError.notFound();
    if (row.authorId !== user.id && (await this.users.isBanned(row.authorId))) throw ApiError.notFound();
    return row;
  }

  /**
   * Author only: others get 403 on a published problem and 404 on a private one. Only a working row: a public
   * copy (the author's too) changes only by publishing its working row again (D-25), so it is a 403 as well.
   */
  private async findOwn(user: CurrentUserData, id: number): Promise<ProblemRow> {
    const row = await this.findVisible(user, id);
    if (row.authorId !== user.id) throw ApiError.forbidden();
    if (!isWorkingRow(row)) {
      throw ApiError.forbidden('This is a public copy. Change your own problem and publish it again.');
    }
    return row;
  }

  private async detail(row: ProblemRow, user: CurrentUserData): Promise<ProblemDetail> {
    const children = await this.repo.findChildren(row.id);
    const rows = [row, ...children];
    const lk = {
      ...(await this.lookups(rows, user.id)),
      attachments: await this.attachments.byProblemIds(rows.map((r) => r.id)),
    };
    return toDetail(row, children, lk, user.id, await this.publication(row, user));
  }

  /**
   * D-46: deleting a working row pulls its public copy (and the copy's children): WITHDRAWN, never deleted, so
   * other teachers' copies and worksheets that point at it keep working.
   */
  private async withdrawPublicCopy(workingId: number): Promise<void> {
    const link = await this.links.findByWorkingId('problem', workingId);
    const publicCopy = link && (await this.repo.findById(link.publicId));
    if (publicCopy?.publishStatus !== 'PUBLISHED') return; // never published, already pulled, or BLOCKED
    for (const r of [publicCopy, ...(await this.repo.findChildren(publicCopy.id))]) {
      if (r.publishStatus === 'PUBLISHED') await this.repo.update(r.id, { publishStatus: 'WITHDRAWN' });
    }
  }

  /** The `publication` block: only for the author of a working row (undefined otherwise, so it is left out). */
  private async publication(row: ProblemRow, user: CurrentUserData): Promise<Publication | null | undefined> {
    if (row.authorId !== user.id || !isWorkingRow(row)) return undefined;
    const link = await this.links.findByWorkingId('problem', row.id);
    if (!link) return null;
    const publicCopy = (await this.rowsByIds([link.publicId])).get(link.publicId);
    if (!publicCopy) return null; // public copies are never deleted; a hand-edited database is no reason for a 500
    return toPublication(link, publicCopy, isUpToDate(row.updatedAt, link.updatedAt));
  }

  /**
   * Batch-loads everything the mapper needs: one lookup per related table.
   * `viewerId` decides which personal tags and chapters are included (null = a student).
   */
  private async lookups(rows: ProblemRow[], viewerId: number | null): Promise<ProblemLookups> {
    return {
      users: await this.users.refsByIds(rows.map((r) => r.authorId)),
      tags: await this.tags.refsByIds(rows.flatMap((r) => r.tagIds), viewerId),
      chapters: await this.chapters.refsByIds(rows.flatMap((r) => r.chapterIds), viewerId),
      licenses: await this.licenses.refsByIds(
        rows.flatMap((r) => (r.source.licenseId === null ? [] : [r.source.licenseId])),
      ),
      childCounts: await this.repo.countChildren(rows.map((r) => r.id)),
    };
  }
}
