import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type Asset,
  type ProblemDetail,
  type PublishRequestDetail,
  type PublishRequestItem,
  type WorksheetDetail,
} from '@matematika/contracts';
import { toCurrentUserData, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { encodeId } from '../../../common/utils/ids.js';
import type { PublishRequestRow } from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { AssetsService, type AssetContent } from '../../assets/services/assets.service.js';
import { ModerationLogService } from '../../moderation-log/moderation-log.service.js';
import { ProblemsService } from '../../problems/services/problems.service.js';
import { UsersService } from '../../users/services/users.service.js';
import { WorksheetsService } from '../../worksheets/services/worksheets.service.js';
import { toPublishRequestItem } from '../mappers/publish-request.mapper.js';
import { PublicationService } from './publication.service.js';
import { PublishRequestsService } from './publish-requests.service.js';

/** The admin's side of publish requests (D-64): see what would be published, then approve or reject it. */
@Injectable()
export class ReviewService {
  constructor(
    private readonly requests: PublishRequestsService,
    private readonly publication: PublicationService,
    private readonly problems: ProblemsService,
    private readonly worksheets: WorksheetsService,
    private readonly assets: AssetsService,
    private readonly users: UsersService,
    private readonly log: ModerationLogService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  /**
   * The request with the content as its author sees it now. `outdated`: the author changed it after submitting (or
   * it can't be published any more), so it can only be rejected or submitted again. Once the request is decided or
   * taken back there is no content: the working row is the author's private work again.
   */
  async get(id: number): Promise<PublishRequestDetail> {
    const row = await this.requests.find(id);
    const author = await this.author(row);
    const pending = row.status === 'PENDING';
    const content = pending ? await orMissing(() => this.content(row, author)) : undefined;
    const prepared = pending
      ? await orMissing(() => this.publication.prepare(author, row.targetType, row.targetId, this.body(row)))
      : undefined;
    return {
      ...(await this.item(row)),
      outdated: pending && prepared?.fingerprint !== row.fingerprint,
      problem: content?.problem ?? null,
      worksheet: content?.worksheet ?? null,
      asset: content?.asset ?? null,
    };
  }

  /** An image that the requested content shows (or is), while the request waits. The working images themselves stay private. */
  async image(id: number, assetId: number, ifNoneMatch: string | undefined): Promise<AssetContent> {
    const row = await this.requests.find(id);
    if (row.status !== 'PENDING') throw ApiError.notFound();
    const shown =
      row.targetType === 'ASSET'
        ? row.targetId === assetId
        : row.targetType === 'PROBLEM'
          ? await this.problems.showsImage([row.targetId], assetId)
          : await this.worksheets.showsImage(row.targetId, assetId, { withResults: true });
    if (!shown) throw ApiError.notFound();
    return this.assets.contentUnchecked(assetId, ifNoneMatch);
  }

  /** Publishes exactly what was submitted: 409 REQUEST_OUTDATED when the content changed since. */
  async approve(admin: CurrentUserData, id: number): Promise<PublishRequestItem> {
    const row = await this.requests.find(id);
    if (row.status !== 'PENDING') throw this.resolved();
    const requester = await this.users.findById(row.requesterId);
    if (requester?.status !== 'ACTIVE') throw ApiError.forbidden('The author is banned.');
    const prepared = await this.publication.prepare(
      toCurrentUserData(requester),
      row.targetType,
      row.targetId,
      this.body(row),
    );
    if (prepared.fingerprint !== row.fingerprint) {
      throw ApiError.conflict(
        ErrorCode.REQUEST_OUTDATED,
        'The author changed the content after submitting it. They have to submit it again.',
      );
    }
    await this.tx.run(async () => {
      await this.requests.resolve(id, { status: 'APPROVED', resolvedBy: admin.id, reason: null });
      await prepared.apply(admin.id);
      await this.log.record(admin, 'APPROVED', row.targetType, row.targetId, null, { requestId: id });
    });
    return this.item(await this.requests.find(id));
  }

  async reject(admin: CurrentUserData, id: number, reason: string): Promise<PublishRequestItem> {
    const row = await this.requests.find(id);
    await this.tx.run(async () => {
      await this.requests.resolve(id, { status: 'REJECTED', resolvedBy: admin.id, reason });
      await this.log.record(admin, 'REJECTED', row.targetType, row.targetId, reason, { requestId: id });
    });
    return this.item(await this.requests.find(id));
  }

  // ---------- helpers ----------

  private resolved(): ApiError {
    return ApiError.conflict(ErrorCode.REQUEST_RESOLVED, 'This request is not waiting for review any more.');
  }

  private async item(row: PublishRequestRow): Promise<PublishRequestItem> {
    return toPublishRequestItem(row, await this.users.refsByIds([row.requesterId]));
  }

  private body(row: PublishRequestRow) {
    return row.licenseId === null ? {} : { licenseId: encodeId(row.licenseId) };
  }

  /** The request's author as a caller, so the content is read and checked with the author's own rights. */
  private async author(row: PublishRequestRow): Promise<CurrentUserData> {
    const user = await this.users.findById(row.requesterId);
    if (!user) throw ApiError.notFound();
    return toCurrentUserData(user);
  }

  private async content(
    row: PublishRequestRow,
    author: CurrentUserData,
  ): Promise<{ problem?: ProblemDetail; worksheet?: WorksheetDetail; asset?: Asset }> {
    if (row.targetType === 'PROBLEM') return { problem: await this.problems.detailFor(author, row.targetId) };
    if (row.targetType === 'WORKSHEET') return { worksheet: await this.worksheets.detailFor(author, row.targetId) };
    return { asset: await this.assets.detailFor(author, row.targetId) };
  }
}

/** undefined instead of an expected failure, e.g. the author deleted the content meanwhile. */
async function orMissing<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof ApiError) return undefined;
    throw e;
  }
}
