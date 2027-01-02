import type { Role, TrustLevel } from '../../../database/mock-database.js';

/** Who can publish at all. Registered (unverified) teachers cannot. */
export function mayPublish(trust: TrustLevel, role: Role): boolean {
  return role === 'ADMIN' || trust === 'TRUSTED' || trust === 'VERIFIED';
}

/** D-64: an admin reviews the content before it is public, except for trusted teachers and admins (D-29). */
export function needsReview(trust: TrustLevel, role: Role): boolean {
  return role !== 'ADMIN' && trust !== 'TRUSTED';
}
