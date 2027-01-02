import type { UserRole } from '../../../database/mock-database.js';

/** Roles an API call can give. SUPERADMIN is set in the database only. */
export type AssignableRole = Exclude<UserRole, 'SUPERADMIN'>;

/**
 * D-67: admins manage teachers; only a superadmin manages admins. Nobody manages a superadmin or themselves, so the
 * last one can never be locked out.
 */
export function mayManage(actor: { id: number; dbRole: UserRole }, target: { id: number; dbRole: UserRole }): boolean {
  if (actor.id === target.id || target.dbRole === 'SUPERADMIN') return false;
  if (target.dbRole === 'ADMIN') return actor.dbRole === 'SUPERADMIN';
  return actor.dbRole === 'ADMIN' || actor.dbRole === 'SUPERADMIN';
}

/** Only a superadmin makes someone an admin. */
export function mayAssign(actor: { dbRole: UserRole }, role: AssignableRole): boolean {
  return role !== 'ADMIN' || actor.dbRole === 'SUPERADMIN';
}

/** What the moderation log calls a role change. */
export function roleChangeAction(from: UserRole, to: UserRole) {
  if (from === 'ADMIN' || to === 'ADMIN') return 'ROLE_CHANGED' as const;
  if (to === 'TRUSTED_TEACHER') return 'TRUST_GRANTED' as const;
  if (from === 'TRUSTED_TEACHER') return 'TRUST_REVOKED' as const;
  return to === 'VERIFIED_TEACHER' ? ('TEACHER_VERIFIED' as const) : ('ROLE_CHANGED' as const);
}
