import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type AddAttachmentRequest, type Attachment } from '@matematika/contracts';
import type { ProblemRow } from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeId } from '../../../common/utils/ids.js';
import { positionAt } from '../../../common/utils/position.js';
import { toAssetRef, type ContentUrl } from '../../assets/mappers/asset.mapper.js';
import { AssetsService } from '../../assets/services/assets.service.js';
import { PROBLEMS_REPOSITORY, type AttachmentData, type ProblemsRepository } from '../repositories/problems.repository.js';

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

    // Missing = end, null = first, an image id = right after that image.
    let insertAt = existing.length;
    if (body.afterId === null) {
      insertAt = 0;
    } else if (body.afterId !== undefined) {
      const afterId = decodeId(body.afterId);
      const index = existing.findIndex((a) => a.assetId === afterId);
      if (index < 0) throw ApiError.badRequest('afterId is not an image of this problem.');
      insertAt = index + 1;
    }

    const added = { assetId, placement: body.placement ?? 'BELOW', size: body.size ?? 'M' };
    // All attachments are renumbered on every save (see common/utils/position.ts).
    const rows: AttachmentData[] = [...existing.slice(0, insertAt), added, ...existing.slice(insertAt)].map((a, i) => ({
      assetId: a.assetId,
      placement: a.placement,
      size: a.size,
      position: positionAt(i),
    }));

    return this.tx.run(async () => {
      const updated = await this.repo.updateIfLockVersion(problem.id, body.lockVersion, {
        version: problem.version + 1,
      });
      if (!updated) throw this.lockMismatch();
      await this.repo.replaceAttachments(problem.id, rows);
      if (updated.parentId !== null) await this.repo.incrementVersion(updated.parentId);
      return updated;
    });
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

  private lockMismatch(): ApiError {
    return ApiError.conflict(ErrorCode.LOCK_MISMATCH, 'Someone saved this problem in between. Reload and try again.');
  }
}
