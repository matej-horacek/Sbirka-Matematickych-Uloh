import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type ModeratedContent, type ModeratedContentPage, type UserRef } from '@matematika/contracts';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { encodeId } from '../../../common/utils/ids.js';
import type { PublishStatus } from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { AssetsService } from '../../assets/services/assets.service.js';
import { ModerationLogService } from '../../moderation-log/moderation-log.service.js';
import { ProblemsService } from '../../problems/services/problems.service.js';
import { isWorkingRow, PUBLIC_STATUSES } from '../../publication-links/domain/working-row.js';
import { UsersService } from '../../users/services/users.service.js';
import { WorksheetsService } from '../../worksheets/services/worksheets.service.js';
import type { ContentType, ListContentQuery } from '../dto/admin.queries.js';

const TARGET = { problems: 'PROBLEM', worksheets: 'WORKSHEET', assets: 'ASSET' } as const;

/** What the three kinds of public copies have in common. */
interface PublicCopy {
  id: number;
  name: string;
  authorId: number;
  publishStatus: PublishStatus;
  createdAt: Date;
  /** A set's parts change status together with it. */
  childIds: number[];
}

/**
 * Admin actions on public copies (D-65). Nothing is deleted, and the author's working row and other teachers' copies
 * are never touched.
 *  - block:   hidden, and the author can't publish it again until an admin unblocks it.
 *  - remove:  hidden and taken off public worksheets (an image: off public problems); the author may fix it and
 *             publish it again, which goes through review as usual.
 */
@Injectable()
export class ContentModerationService {
  constructor(
    private readonly problems: ProblemsService,
    private readonly worksheets: WorksheetsService,
    private readonly assets: AssetsService,
    private readonly users: UsersService,
    private readonly log: ModerationLogService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  async list(type: ContentType, q: ListContentQuery): Promise<ModeratedContentPage> {
    const statuses = q.status ? [q.status] : PUBLIC_STATUSES;
    const { rows, total } = await this.page(type, statuses, q.page, q.limit);
    const users = await this.users.refsByIds(rows.map((r) => r.authorId));
    return {
      items: rows.map((r) => this.toItem(type, r, users)),
      meta: { page: q.page, limit: q.limit, total },
    };
  }

  async block(admin: CurrentUserData, type: ContentType, id: number, reason: string): Promise<ModeratedContent> {
    const row = await this.publicCopy(type, id);
    this.assertNotBlocked(row);
    await this.tx.run(async () => {
      await this.setStatus(type, row, 'BLOCKED');
      await this.log.record(admin, 'BLOCKED', TARGET[type], id, reason, { previousStatus: row.publishStatus });
    });
    return this.item(type, id);
  }

  /** Back to the status it had before the block, so what its author had withdrawn stays withdrawn. */
  async unblock(admin: CurrentUserData, type: ContentType, id: number): Promise<ModeratedContent> {
    const row = await this.publicCopy(type, id);
    if (row.publishStatus !== 'BLOCKED') {
      throw ApiError.conflict(ErrorCode.NOT_BLOCKED, 'This content is not blocked.');
    }
    const entry = await this.log.latest({ targetType: TARGET[type], targetId: id, action: 'BLOCKED' });
    const before = (entry?.snapshot as { previousStatus?: PublishStatus } | null | undefined)?.previousStatus;
    await this.tx.run(async () => {
      await this.setStatus(type, row, before === 'WITHDRAWN' ? 'WITHDRAWN' : 'PUBLISHED');
      await this.log.record(admin, 'UNBLOCKED', TARGET[type], id, null);
    });
    return this.item(type, id);
  }

  async remove(admin: CurrentUserData, type: ContentType, id: number, reason: string): Promise<ModeratedContent> {
    const row = await this.publicCopy(type, id);
    this.assertNotBlocked(row);
    await this.tx.run(async () => {
      await this.setStatus(type, row, 'WITHDRAWN');
      if (type === 'problems') await this.worksheets.unlinkFromPublicCopies([id, ...row.childIds]);
      if (type === 'assets') await this.problems.detachFromPublicCopies(id);
      await this.log.record(admin, 'WITHDRAWN', TARGET[type], id, reason);
    });
    return this.item(type, id);
  }

  // ---------- helpers ----------

  private assertNotBlocked(row: PublicCopy): void {
    if (row.publishStatus === 'BLOCKED') {
      throw ApiError.conflict(ErrorCode.ALREADY_BLOCKED, 'This content is already blocked.');
    }
  }

  /** 404 for a working row too: admins moderate what is public, never a teacher's private work. */
  private async publicCopy(type: ContentType, id: number): Promise<PublicCopy> {
    const row = await this.find(type, id);
    if (!row || isWorkingRow(row)) throw ApiError.notFound();
    return row;
  }

  private async find(type: ContentType, id: number): Promise<PublicCopy | undefined> {
    if (type === 'problems') {
      const row = (await this.problems.rowsByIds([id])).get(id);
      if (!row) return undefined;
      if (row.parentId !== null) {
        throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'This is a part of a set. Moderate the whole set.');
      }
      return { ...row, childIds: (await this.problems.childrenOf(id)).map((c) => c.id) };
    }
    if (type === 'worksheets') {
      const row = await this.worksheets.rowById(id);
      return row && { ...row, childIds: [] };
    }
    const row = (await this.assets.rowsByIds([id])).get(id);
    return row && { ...row, authorId: row.uploadedBy, childIds: [] };
  }

  private async setStatus(type: ContentType, row: PublicCopy, status: PublishStatus): Promise<void> {
    if (type === 'problems') await this.problems.setStatus([row.id, ...row.childIds], status);
    else if (type === 'worksheets') await this.worksheets.setStatus(row.id, status);
    else await this.assets.setStatus(row.id, status);
  }

  private async page(
    type: ContentType,
    statuses: readonly PublishStatus[],
    page: number,
    limit: number,
  ): Promise<{ rows: Omit<PublicCopy, 'childIds'>[]; total: number }> {
    if (type === 'problems') return this.problems.listPublicCopies(statuses, page, limit);
    if (type === 'worksheets') return this.worksheets.listPublicCopies(statuses, page, limit);
    const { rows, total } = await this.assets.listPublicCopies(statuses, page, limit);
    return { rows: rows.map((r) => ({ ...r, authorId: r.uploadedBy })), total };
  }

  private async item(type: ContentType, id: number): Promise<ModeratedContent> {
    const r = await this.publicCopy(type, id);
    return this.toItem(type, r, await this.users.refsByIds([r.authorId]));
  }

  private toItem(type: ContentType, r: Omit<PublicCopy, 'childIds'>, users: Map<number, UserRef>): ModeratedContent {
    return {
      id: encodeId(r.id),
      targetType: TARGET[type],
      name: r.name,
      status: r.publishStatus as ModeratedContent['status'],
      author: users.get(r.authorId) ?? { id: encodeId(r.authorId), displayName: '?' },
      createdAt: r.createdAt.toISOString(),
    };
  }
}
