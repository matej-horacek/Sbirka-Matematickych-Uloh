import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type ReceivedTeacherSharePage,
  type TeacherShare,
  type TeacherSharePage,
} from '@matematika/contracts';
import type { CurrentUserData } from '../../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../../common/errors/api-error.js';
import { decodeId } from '../../../../common/utils/ids.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../../database/transaction-runner.js';
import { UsersService } from '../../../users/services/users.service.js';
import type { CreateTeacherShareBody } from '../dto/create-teacher-share.body.js';
import type { ListReceivedTeacherSharesQuery } from '../dto/list-received-teacher-shares.query.js';
import type { ListTeacherSharesQuery } from '../dto/list-teacher-shares.query.js';
import { toReceivedTeacherShare, toTeacherShare } from '../mappers/teacher-share.mapper.js';
import { TEACHER_SHARES_REPOSITORY, type TeacherSharesRepository } from '../repositories/teacher-shares.repository.js';

/** Teacher shares: the owner's side (create, list) and the recipient's list. Plan: apps/api/plans/2026-12-13-sharing-split.md. */
@Injectable()
export class TeacherSharesService {
  constructor(
    @Inject(TEACHER_SHARES_REPOSITORY) private readonly repo: TeacherSharesRepository,
    private readonly users: UsersService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  /**
   * POST /teacher-shares. The item must be the caller's own live working row, else 404 (missing and foreign look
   * the same). A set child can be shared on its own. The recipient is an ACTIVE account with exactly this email;
   * a blocked account looks the same as a missing one. Sharing again with the same teacher changes nothing.
   */
  async create(user: CurrentUserData, body: CreateTeacherShareBody): Promise<TeacherShare> {
    const id = decodeId(body.targetId);
    if (id === null) throw ApiError.notFound();
    const target = { type: body.targetType, id };
    const targetName = await this.repo.findOwnedTargetName(target, user.id);
    if (targetName === undefined) throw ApiError.notFound();

    const recipient = await this.users.findByEmail(body.recipientEmail);
    if (recipient?.id === user.id) throw ApiError.badRequest('You cannot share with yourself.');
    if (!recipient || recipient.status !== 'ACTIVE') {
      throw ApiError.notFound('No teacher has an account with this email.', ErrorCode.RECIPIENT_NOT_FOUND);
    }

    const { shareId, sharedAt } = await this.tx.run(async () => {
      const shareId = await this.repo.upsertShare(user.id, target);
      return { shareId, sharedAt: await this.repo.addRecipient(shareId, recipient.id) };
    });
    return toTeacherShare(shareId, target, targetName, recipient, sharedAt);
  }

  /**
   * GET /teacher-shares. Only the caller's own shares, one row per item and recipient, newest first.
   * An id that doesn't decode matches nothing (empty page, not 404).
   */
  async list(user: CurrentUserData, q: ListTeacherSharesQuery): Promise<TeacherSharePage> {
    const empty = { items: [], meta: { page: q.page, limit: q.limit, total: 0 } };
    const targetId = q.targetId === undefined ? undefined : decodeId(q.targetId);
    const recipientId = q.recipientId === undefined ? undefined : decodeId(q.recipientId);
    if (targetId === null || recipientId === null) return empty;

    const { rows, total } = await this.repo.findMany(
      {
        ownerId: user.id,
        targetType: q.targetType,
        targetId,
        recipientId,
        sharedFrom: q.sharedFrom === undefined ? undefined : new Date(q.sharedFrom),
        sharedTo: q.sharedTo === undefined ? undefined : new Date(q.sharedTo),
      },
      q.page,
      q.limit,
    );
    return {
      items: rows.map((r) => toTeacherShare(r.shareId, r.target, r.targetName, r.recipient, r.sharedAt)),
      meta: { page: q.page, limit: q.limit, total },
    };
  }

  /**
   * GET /teacher-shares/received. What others shared with the caller, one row per item, newest first.
   * An ownerId that doesn't decode matches nothing.
   */
  async listReceived(user: CurrentUserData, q: ListReceivedTeacherSharesQuery): Promise<ReceivedTeacherSharePage> {
    const ownerId = q.ownerId === undefined ? undefined : decodeId(q.ownerId);
    if (ownerId === null) return { items: [], meta: { page: q.page, limit: q.limit, total: 0 } };

    const { rows, total } = await this.repo.findMany(
      {
        recipientId: user.id,
        activeOwnersOnly: true,
        ownerId,
        targetType: q.targetType,
        sharedFrom: q.sharedFrom === undefined ? undefined : new Date(q.sharedFrom),
        sharedTo: q.sharedTo === undefined ? undefined : new Date(q.sharedTo),
      },
      q.page,
      q.limit,
    );
    return { items: rows.map(toReceivedTeacherShare), meta: { page: q.page, limit: q.limit, total } };
  }

  /**
   * DELETE /teacher-shares/{id}/recipients/{userId}. Only the share's owner; the teacher loses access at once and
   * keeps the copies they made. 404 when the share is someone else's or the teacher isn't (any more) a recipient.
   * Removing the last recipient deletes the share; sharing the item again starts a new one.
   */
  async removeRecipient(user: CurrentUserData, shareId: number, recipientId: number): Promise<void> {
    const removed = await this.tx.run(async () => {
      if (!(await this.repo.removeRecipient(shareId, user.id, recipientId))) return false;
      await this.repo.deleteShareIfEmpty(shareId);
      return true;
    });
    if (!removed) throw ApiError.notFound();
  }
}
