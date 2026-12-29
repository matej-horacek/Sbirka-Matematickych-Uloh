import type { Role, TrustLevel } from '../../../database/mock-database.js';

/**
 * D-60 (temporary, while there is no review): verified and trusted teachers and admins publish, and it applies at
 * once. Registered (unverified) teachers cannot publish. When review comes, verified teachers go through it.
 */
export function mayPublish(trust: TrustLevel, role: Role): boolean {
  return role === 'ADMIN' || trust === 'TRUSTED' || trust === 'VERIFIED';
}
