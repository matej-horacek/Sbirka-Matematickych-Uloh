import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type AddChildRequest, type ReorderChildRequest } from '@matematika/contracts';
import type { ProblemRow } from '../../../database/mock-database.js';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeId } from '../../../common/utils/ids.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { LicensesService } from '../../licenses/services/licenses.service.js';
import { ShareAccessService } from '../../sharing/access/services/share-access.service.js';
import { UsersService } from '../../users/services/users.service.js';
import { canView, needsShareLookup } from '../domain/visibility.js';
import { PROBLEMS_REPOSITORY, type ProblemsRepository } from '../repositories/problems.repository.js';
import { ProblemCopiesService } from './problem-copies.service.js';

/** Set operations: dissolve, and adding, reordering and removing single children. */
const LOCK_MESSAGE = 'Someone saved this set in between. Reload and try again.';

@Injectable()
export class ProblemSetsService {
  constructor(
    @Inject(PROBLEMS_REPOSITORY) private readonly repo: ProblemsRepository,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
    private readonly copies: ProblemCopiesService,
    private readonly licenses: LicensesService,
    private readonly users: UsersService,
    private readonly shareAccess: ShareAccessService,
  ) {}

  /** Children become standalone PRIVATE problems; the parent is soft-deleted. */
  async dissolve(parent: ProblemRow, children: ProblemRow[]): Promise<ProblemRow[]> {
    const freed: ProblemRow[] = [];
    for (const c of children)
      freed.push(await this.repo.update(c.id, { parentId: null, position: null, publishStatus: 'PRIVATE' }));
    await this.repo.softDelete([parent.id]);
    return freed;
  }

  /**
   * addSetChild: `set` is already the caller's own problem (404/403 done by the caller).
   * Every check runs before the first write, so a refused request changes nothing.
   * Returns `accepted: true` when the change must wait for review (HTTP 202, nothing stored).
   */
  async addChild(user: CurrentUserData, set: ProblemRow, body: AddChildRequest): Promise<{ accepted: boolean }> {
    if ((body.problemId === undefined) === (body.copyFromId === undefined)) {
      throw ApiError.badRequest('Send exactly one of problemId (move) or copyFromId (copy).');
    }
    if (set.parentId !== null) {
      throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'A set child cannot become a set.');
    }
    if (body.lockVersion !== set.lockVersion) throw this.lockMismatch(); // fast fail; the real guard is restructure()
    if (set.result != null) {
      throw ApiError.conflict(ErrorCode.SET_PARENT_HAS_RESULT, 'A set parent must not have a result. Clear it first.');
    }

    const existing = await this.repo.findChildren(set.id);
    const source = await this.findSource(user, body);
    const isMove = body.problemId !== undefined;

    if (source.id === set.id) {
      throw ApiError.conflict(ErrorCode.CANNOT_ADD_TO_SET, 'A set cannot be added to itself.');
    }
    if ((await this.repo.findChildren(source.id)).length > 0) {
      throw ApiError.conflict(ErrorCode.CANNOT_ADD_TO_SET, 'A set cannot be added to another set.');
    }
    if (isMove) {
      // DOMAIN-REVIEW (move): only your own PRIVATE standalone problem moves in (same record, no copy).
      if (source.authorId !== user.id) {
        throw ApiError.conflict(ErrorCode.CANNOT_ADD_TO_SET, 'You can only move your own problems into a set.');
      }
      if (source.parentId !== null) {
        throw ApiError.conflict(ErrorCode.CANNOT_ADD_TO_SET, 'This problem is already in a set.');
      }
      if (source.publishStatus !== 'PRIVATE') {
        throw ApiError.conflict(
          ErrorCode.CANNOT_ADD_TO_SET,
          'Only a private problem can be moved into a set. Copy it instead.',
        );
      }
    }

    // DOMAIN-REVIEW (afterId): missing = end, null = first, a child id = right after that child.
    let insertAt = existing.length;
    if (body.afterId === null) {
      insertAt = 0;
    } else if (body.afterId !== undefined) {
      const afterId = decodeId(body.afterId);
      const index = existing.findIndex((c) => c.id === afterId);
      if (index < 0) throw ApiError.badRequest('afterId is not a child of this set.');
      insertAt = index + 1;
    }

    // DOMAIN-REVIEW (inheritance on add): the child takes the set's status; in a PUBLISHED set a child
    // without a licence takes the set's licence, and a licence that forbids publication is refused.
    const published = set.publishStatus === 'PUBLISHED';
    let licenseId = source.source.licenseId;
    if (published) {
      licenseId = licenseId ?? set.source.licenseId;
      if (licenseId !== null && !(await this.licenses.findById(licenseId))?.allowsPublication) {
        throw ApiError.conflict(
          ErrorCode.LICENSE_REQUIRED,
          `"${source.name}" has a licence that does not allow publication.`,
        );
      }
    }

    if (this.needsReview(user, set)) return { accepted: true };

    await this.restructure(set, this.lockMismatch(), async () => {
      const child = isMove ? source : await this.copies.copy(user.id, source);
      await this.repo.update(child.id, {
        parentId: set.id,
        publishStatus: set.publishStatus,
        source: { ...child.source, licenseId: published ? licenseId : child.source.licenseId },
      });

      // All children are renumbered on every save (see common/utils/position.ts).
      const order = existing.map((c) => c.id);
      order.splice(insertAt, 0, child.id);
      await this.repo.renumberChildren(set.id, order);
    });
    return { accepted: false };
  }

  /**
   * reorderSetChild: `set` is the caller's own problem. Order of checks: child belongs to the set (404),
   * afterId (400), lock (409). Returns `accepted: true` for the 202 path (nothing stored).
   */
  async reorderChild(
    user: CurrentUserData,
    set: ProblemRow,
    childId: number,
    body: ReorderChildRequest,
  ): Promise<{ accepted: boolean }> {
    const children = await this.repo.findChildren(set.id);
    if (!children.some((c) => c.id === childId)) throw ApiError.notFound();

    // DOMAIN-REVIEW (reorder): afterId is required; null = first, a child id = right after that child.
    let rest = children.filter((c) => c.id !== childId).map((c) => c.id);
    let insertAt = 0;
    if (body.afterId !== null) {
      const afterId = decodeId(body.afterId);
      if (afterId === childId) throw ApiError.badRequest('afterId must not be the child itself.');
      const index = afterId === null ? -1 : rest.indexOf(afterId);
      if (index < 0) throw ApiError.badRequest('afterId is not a child of this set.');
      insertAt = index + 1;
    }
    if (body.lockVersion !== set.lockVersion) throw this.lockMismatch();
    if (this.needsReview(user, set)) return { accepted: true };

    rest = [...rest.slice(0, insertAt), childId, ...rest.slice(insertAt)];
    await this.restructure(set, this.lockMismatch(), () => this.repo.renumberChildren(set.id, rest));
    return { accepted: false };
  }

  /**
   * removeSetChild: the set's lockVersion comes from If-Match (412 on a mismatch).
   * The child is not deleted: it becomes a standalone PRIVATE problem.
   */
  async removeChild(
    user: CurrentUserData,
    set: ProblemRow,
    childId: number,
    lockVersion: number,
  ): Promise<{ accepted: boolean }> {
    const child = (await this.repo.findChildren(set.id)).find((c) => c.id === childId);
    if (!child) throw ApiError.notFound();
    const mismatch = ApiError.preconditionFailed(ErrorCode.LOCK_MISMATCH, LOCK_MESSAGE);
    if (lockVersion !== set.lockVersion) throw mismatch;
    if (this.needsReview(user, set)) return { accepted: true };

    // DOMAIN-REVIEW (last child out): the child becomes a standalone PRIVATE problem; when it was the
    // last one, the set is a plain problem again (a set is just a problem with children).
    await this.restructure(set, mismatch, async () => {
      await this.repo.update(child.id, { parentId: null, position: null, publishStatus: 'PRIVATE' });
    });
    return { accepted: false };
  }

  /**
   * Every change of a set's parts: claims the set's lock first, so of two changes at the same time only one goes
   * through, then raises the set's version (Q-004) and makes the change. All in one transaction.
   */
  private restructure(set: ProblemRow, mismatch: ApiError, change: () => Promise<void>): Promise<void> {
    return this.tx.run(async () => {
      if (!(await this.repo.updateIfLockVersion(set.id, set.lockVersion, {}))) throw mismatch;
      await this.repo.incrementVersion(set.id);
      await change();
    });
  }

  private lockMismatch(): ApiError {
    return ApiError.conflict(ErrorCode.LOCK_MISMATCH, LOCK_MESSAGE);
  }

  /** TODO Phase B: store the change as a revision waiting for review. The mock stores nothing. */
  private needsReview(user: CurrentUserData, set: ProblemRow): boolean {
    return set.publishStatus === 'PUBLISHED' && user.trust !== 'TRUSTED' && user.role !== 'ADMIN';
  }

  /** The problem named by problemId / copyFromId; 400 when it doesn't exist or the caller can't see it. */
  private async findSource(user: CurrentUserData, body: AddChildRequest): Promise<ProblemRow> {
    const raw = body.problemId ?? body.copyFromId!;
    const id = decodeId(raw);
    const row = id === null ? undefined : await this.repo.findById(id);
    if (!row) throw ApiError.badRequest('The problem was not found.');
    const shared =
      needsShareLookup(row, user.id) &&
      (await this.shareAccess.isSharedWithTeacher({ type: 'PROBLEM', id: row.id }, user.id));
    const hidden = row.authorId !== user.id && (await this.users.isBanned(row.authorId)); // D-66
    if (hidden || !canView(row, user.id, shared)) throw ApiError.badRequest('The problem was not found.');
    return row;
  }
}
