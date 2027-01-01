import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AddAttachmentRequest,
  type Attachment,
  type UpdateAttachmentRequest,
} from '@matematika/contracts';
import type { AttachmentRow, ProblemRow } from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeId } from '../../../common/utils/ids.js';
import { positionAt } from '../../../common/utils/position.js';
import { toAssetRef, type ContentUrl } from '../../assets/mappers/asset.mapper.js';
import { AssetsService } from '../../assets/services/assets.service.js';
import { imageIdsIn } from '../domain/problem-text.js';
import {
  PROBLEMS_REPOSITORY,
  type AttachmentData,
  type ProblemsRepository,
} from '../repositories/problems.repository.js';

const INLINE_MESSAGE = 'This image is a part of the text. Change the text instead.';
const LOCK_MESSAGE = 'Someone saved this problem in between. Reload and try again.';

/** The rows in the given order, all renumbered (see common/utils/position.ts). */
export function numbered(rows: Omit<AttachmentData, 'position'>[]): AttachmentData[] {
  return rows.map((a, i) => ({ assetId: a.assetId, placement: a.placement, size: a.size, position: positionAt(i) }));
}

/** Images shown with a problem. */
@Injectable()
export class ProblemAttachmentsService {
  constructor(
    @Inject(PROBLEMS_REPOSITORY) private readonly repo: ProblemsRepository,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
    private readonly assets: AssetsService,
  ) {}

  /**
   * addProblemAttachment: `problem` is already the caller's own working problem (404/403 done by the caller).
   * An attachment is content, so it raises version and lockVersion (and the version of the set the problem is in).
   */
  async add(user: CurrentUserData, problem: ProblemRow, body: AddAttachmentRequest): Promise<ProblemRow> {
    // Fast fail on a stale lock; the real guard is the atomic write below.
    if (body.lockVersion !== problem.lockVersion) throw this.lockMismatch();

    const assetId = decodeId(body.assetId);
    if (assetId === null || !(await this.assets.isInLibrary(user, assetId))) throw ApiError.notFound();

    const existing = await this.repo.findAttachments([problem.id]);
    if (existing.some((a) => a.assetId === assetId)) {
      throw ApiError.conflict(ErrorCode.ALREADY_ATTACHED, 'This image is already attached to the problem.');
    }

    const added = { assetId, placement: body.placement ?? 'BELOW', size: body.size ?? 'M' };
    // Missing = at the end.
    const insertAt = body.afterId === undefined ? existing.length : this.indexAfter(existing, body.afterId);
    const updated = await this.save(problem, [...existing.slice(0, insertAt), added, ...existing.slice(insertAt)]);
    if (!updated) throw this.lockMismatch();
    return updated;
  }

  /** updateProblemAttachment: moves and/or resizes one image. Same preconditions and version rules as add(). */
  async update(problem: ProblemRow, assetId: number, body: UpdateAttachmentRequest): Promise<ProblemRow> {
    const existing = await this.repo.findAttachments([problem.id]);
    const current = existing.find((a) => a.assetId === assetId);
    if (!current) throw ApiError.notFound();
    if (current.placement === 'INLINE') throw ApiError.badRequest(INLINE_MESSAGE);
    if (body.afterId === undefined && body.placement === undefined && body.size === undefined) {
      throw ApiError.badRequest('Send at least one of afterId, placement, size.');
    }

    const changed = {
      ...current,
      placement: body.placement ?? current.placement,
      size: body.size ?? current.size,
    };
    let rows = existing.map((a) => (a === current ? changed : a));
    if (body.afterId !== undefined) {
      const rest = existing.filter((a) => a !== current); // so "after itself" is a 400 as well
      const insertAt = this.indexAfter(rest, body.afterId);
      rows = [...rest.slice(0, insertAt), changed, ...rest.slice(insertAt)];
    }

    const updated = body.lockVersion === problem.lockVersion ? await this.save(problem, rows) : null;
    if (!updated) throw this.lockMismatch();
    return updated;
  }

  /** removeProblemAttachment: unlinks the image, which stays in the library. The lock came in If-Match, so 412. */
  async remove(problem: ProblemRow, assetId: number, lockVersion: number): Promise<ProblemRow> {
    const existing = await this.repo.findAttachments([problem.id]);
    const current = existing.find((a) => a.assetId === assetId);
    if (!current) throw ApiError.notFound();
    if (current.placement === 'INLINE') throw ApiError.badRequest(INLINE_MESSAGE);
    // The text may show the same image: then the link stays, for the text only.
    const inText = imageIdsIn(problem.assignment, problem.result).includes(assetId);
    const rest = existing.flatMap((a) =>
      a !== current ? [a] : inText ? [{ ...a, placement: 'INLINE' as const }] : [],
    );

    const updated = lockVersion === problem.lockVersion ? await this.save(problem, rest) : null;
    if (!updated) throw ApiError.preconditionFailed(ErrorCode.LOCK_MISMATCH, LOCK_MESSAGE);
    return updated;
  }

  /**
   * Links the images that the saved text shows (INLINE) and unlinks the ones it no longer shows. Images attached by
   * hand stay. Everything that follows attachments (publishing, copying, student links) then works for both.
   * Call in the transaction that saves the text.
   */
  async syncText(problem: ProblemRow): Promise<void> {
    const shown = imageIdsIn(problem.assignment, problem.result);
    const existing = await this.repo.findAttachments([problem.id]);
    const own = await this.assets.libraryIds(problem.authorId, shown);
    const kept = existing.filter((a) => a.placement !== 'INLINE' || shown.includes(a.assetId));
    const added = shown.filter((id) => own.has(id) && !existing.some((a) => a.assetId === id));
    if (added.length === 0 && kept.length === existing.length) return;
    const rows = [...kept, ...added.map((assetId) => ({ assetId, placement: 'INLINE' as const, size: 'M' as const }))];
    await this.repo.replaceAttachments(problem.id, numbered(rows));
  }

  /**
   * The images of these problems in display order, for the API: at most two queries. Deleted images are left out.
   * `contentUrl` = where the viewer loads them, when that is not the teachers' route.
   */
  async byProblemIds(problemIds: number[], contentUrl?: ContentUrl): Promise<Map<number, Attachment[]>> {
    const out = new Map<number, Attachment[]>();
    const rows = await this.repo.findAttachments(problemIds);
    if (rows.length === 0) return out;
    const assets = await this.assets.rowsByIds(rows.map((r) => r.assetId));
    for (const r of rows) {
      const asset = assets.get(r.assetId);
      if (!asset) continue;
      const list = out.get(r.problemId) ?? [];
      list.push({ asset: toAssetRef(asset, contentUrl), placement: r.placement, size: r.size });
      out.set(r.problemId, list);
    }
    return out;
  }

  /** Where to insert: null = first, an image id = right after that image; 400 when it is not one of `rows`. */
  private indexAfter(rows: AttachmentRow[], afterId: string | null): number {
    if (afterId === null) return 0;
    const id = decodeId(afterId);
    const index = rows.findIndex((a) => a.assetId === id);
    if (index < 0) throw ApiError.badRequest('afterId is not another image of this problem.');
    return index + 1;
  }

  /**
   * Stores the images in the given order, all renumbered (see common/utils/position.ts), and raises the versions.
   * Null, and nothing stored, when the problem was saved in between.
   */
  private save(problem: ProblemRow, rows: Omit<AttachmentData, 'position'>[]): Promise<ProblemRow | null> {
    return this.tx.run(async () => {
      const updated = await this.repo.updateIfLockVersion(problem.id, problem.lockVersion, {
        version: problem.version + 1,
      });
      if (!updated) return null;
      await this.repo.replaceAttachments(problem.id, numbered(rows));
      if (updated.parentId !== null) await this.repo.incrementVersion(updated.parentId);
      return updated;
    });
  }

  private lockMismatch(): ApiError {
    return ApiError.conflict(ErrorCode.LOCK_MISMATCH, LOCK_MESSAGE);
  }
}
