import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type PublishRequestPage } from '@matematika/contracts';
import { ApiError } from '../../../common/errors/api-error.js';
import type { PublishRequestRow } from '../../../database/mock-database.js';
import { UsersService } from '../../users/services/users.service.js';
import type { ListPublishRequestsQuery } from '../dto/list-publish-requests.query.js';
import { toPublishRequestItem } from '../mappers/publish-request.mapper.js';
import {
  PUBLISH_REQUESTS_REPOSITORY,
  type NewPublishRequest,
  type PublishRequestsRepository,
  type PublishTargetType,
} from '../repositories/publish-requests.repository.js';

/** The queue of publishes that wait for an admin (D-64). Approving and rejecting is in ReviewService. */
@Injectable()
export class PublishRequestsService {
  constructor(
    @Inject(PUBLISH_REQUESTS_REPOSITORY) private readonly repo: PublishRequestsRepository,
    private readonly users: UsersService,
  ) {}

  /** `requesterId` = only that author's own requests; undefined = everyone's (admins). */
  async list(q: ListPublishRequestsQuery, requesterId?: number): Promise<PublishRequestPage> {
    const { rows, total } = await this.repo.findMany(
      { requesterId, status: q.status, targetType: q.targetType },
      q.page,
      q.limit,
    );
    const users = await this.users.refsByIds(rows.map((r) => r.requesterId));
    return {
      items: rows.map((r) => toPublishRequestItem(r, users)),
      meta: { page: q.page, limit: q.limit, total },
    };
  }

  async find(id: number): Promise<PublishRequestRow> {
    const row = await this.repo.findById(id);
    if (!row) throw ApiError.notFound();
    return row;
  }

  /** The author takes their own waiting request back. Someone else's is a 404. */
  async withdrawOwn(userId: number, id: number): Promise<void> {
    const row = await this.find(id);
    if (row.requesterId !== userId) throw ApiError.notFound();
    await this.resolve(id, { status: 'WITHDRAWN', resolvedBy: null, reason: null });
  }

  submit(data: NewPublishRequest): Promise<PublishRequestRow> {
    return this.repo.insert(data);
  }

  withdrawPending(type: PublishTargetType, targetId: number): Promise<void> {
    return this.repo.withdrawPending(type, targetId);
  }

  /** Atomic, so two admins can't both decide: the second one gets a 409. */
  async resolve(id: number, data: Parameters<PublishRequestsRepository['resolve']>[1]): Promise<void> {
    if (!(await this.repo.resolve(id, data))) {
      throw ApiError.conflict(ErrorCode.REQUEST_RESOLVED, 'This request is not waiting for review any more.');
    }
  }
}
