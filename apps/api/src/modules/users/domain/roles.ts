import type { Role, TrustLevel, UserRole } from '../../../database/mock-database.js';

/** user_role (DB) → the Role + TrustLevel pair the API works with (D-13). */
export const ROLE_MAP = {
  SUPERADMIN: { role: 'ADMIN', trust: 'TRUSTED' },
  ADMIN: { role: 'ADMIN', trust: 'TRUSTED' },
  TRUSTED_TEACHER: { role: 'TEACHER', trust: 'TRUSTED' },
  VERIFIED_TEACHER: { role: 'TEACHER', trust: 'VERIFIED' },
  REGISTERED_TEACHER: { role: 'TEACHER', trust: 'REGISTERED' },
} as const satisfies Record<UserRole, { role: Role; trust: TrustLevel }>;
