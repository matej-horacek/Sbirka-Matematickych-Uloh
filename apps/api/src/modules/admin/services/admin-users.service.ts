import { Inject, Injectable } from '@nestjs/common';
import type { AdminUser, AdminUserPage } from '@matematika/contracts';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { encodeId } from '../../../common/utils/ids.js';
import type { UserRow } from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { ModerationLogService } from '../../moderation-log/moderation-log.service.js';
import { UsersService } from '../../users/services/users.service.js';
import { mayAssign, mayManage, roleChangeAction, type AssignableRole } from '../domain/user-rules.js';
import type { ListUsersQuery } from '../dto/admin.queries.js';

/** Accounts: list, ban, unban, change role. A ban or role change applies from the user's next request (A-03). */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly users: UsersService,
    private readonly log: ModerationLogService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  async list(q: ListUsersQuery): Promise<AdminUserPage> {
    const { rows, total } = await this.users.findMany({ search: q.q, role: q.role, status: q.status }, q.page, q.limit);
    return { items: rows.map(toAdminUser), meta: { page: q.page, limit: q.limit, total } };
  }

  /** The user can't log in or call the API, and their content is hidden (D-66). Banning twice changes nothing. */
  async ban(admin: CurrentUserData, id: number, reason: string): Promise<AdminUser> {
    const user = await this.managed(admin, id);
    if (user.status === 'BLOCKED') return toAdminUser(user);
    return this.tx.run(async () => {
      const updated = await this.users.setStatus(id, 'BLOCKED');
      await this.log.record(admin, 'ACCOUNT_BLOCKED', 'USER', id, reason);
      return toAdminUser(updated);
    });
  }

  async unban(admin: CurrentUserData, id: number): Promise<AdminUser> {
    const user = await this.managed(admin, id);
    if (user.status === 'ACTIVE') return toAdminUser(user);
    return this.tx.run(async () => {
      const updated = await this.users.setStatus(id, 'ACTIVE');
      await this.log.record(admin, 'ACCOUNT_UNBLOCKED', 'USER', id, null);
      return toAdminUser(updated);
    });
  }

  async setRole(admin: CurrentUserData, id: number, role: AssignableRole): Promise<AdminUser> {
    const user = await this.managed(admin, id);
    if (!mayAssign(admin, role)) throw ApiError.forbidden('Only a superadmin can make someone an admin.');
    const from = user.dbRole;
    if (from === role) return toAdminUser(user);
    return this.tx.run(async () => {
      const updated = await this.users.setRole(id, role);
      await this.log.record(admin, roleChangeAction(from, role), 'USER', id, null, { from, to: role });
      return toAdminUser(updated);
    });
  }

  private async managed(admin: CurrentUserData, id: number): Promise<UserRow> {
    const user = await this.users.findById(id);
    if (!user) throw ApiError.notFound();
    if (!mayManage(admin, user)) throw ApiError.forbidden('You cannot manage this account.');
    return user;
  }
}

function toAdminUser(u: UserRow): AdminUser {
  return {
    id: encodeId(u.id),
    username: u.username,
    displayName: u.displayName,
    email: u.email,
    role: u.dbRole,
    status: u.status,
  };
}
