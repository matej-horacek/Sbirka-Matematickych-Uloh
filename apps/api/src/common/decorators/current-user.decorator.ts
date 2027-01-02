import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Role, TrustLevel, UserRole, UserRow } from '../../database/mock-database.js';

/** The logged-in user, set by the auth guard. */
export interface CurrentUserData {
  id: number;
  displayName: string;
  role: Role;
  trust: TrustLevel;
  /** Raw database role. Tells SUPERADMIN from ADMIN, which `role` does not. */
  dbRole: UserRole;
}

export function toCurrentUserData(user: UserRow): CurrentUserData {
  return { id: user.id, displayName: user.displayName, role: user.role, trust: user.trust, dbRole: user.dbRole };
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): CurrentUserData => ctx.switchToHttp().getRequest().user,
);
