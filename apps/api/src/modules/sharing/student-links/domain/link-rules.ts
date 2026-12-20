import { randomBytes } from 'node:crypto';
import type { ShareLinkRow } from '../../../../database/mock-database.js';
import type { StudentLinkStatus } from '@matematika/contracts';

// ---------- code ----------

/** Crockford base32: digits and uppercase letters without I, L, O and U (easy to misread). */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const LINK_CODE_LENGTH = 10;

/**
 * 10 random Crockford base32 characters = 50 bits: the code is the only key (no PIN), and it is short
 * enough for students to type (shown as `XXXXX-XXXXX`). 256 is a multiple of 32, so `byte & 31`
 * is uniform and needs no rejection sampling. Stored and put in the URL without the hyphen.
 */
export function generateLinkCode(): string {
  let code = '';
  for (const byte of randomBytes(LINK_CODE_LENGTH)) code += CODE_ALPHABET[byte & 31];
  return code;
}

/** For display and typing: `K7QM4XPA9R` → `K7QM4-XPA9R`. */
export function formatLinkCode(code: string): string {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/**
 * A typed or pasted code → the stored form, or null if it can't be a code. Case is ignored,
 * hyphens and spaces are dropped, and the Crockford look-alikes are read as digits: O → 0, I and L → 1.
 */
export function normalizeLinkCode(input: string): string | null {
  const code = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (code.length !== LINK_CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

// ---------- expiry ----------

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
export const MAX_EXPIRY_DAYS = 365;

/**
 * Why `expiresAt` is not allowed, or null when it is. Null `expiresAt` = no expiry (allowed).
 * The presets (15 min … 1 week) are computed by the web client; the API only checks the window.
 */
export function expiryProblem(expiresAt: Date | null, now: Date): string | null {
  if (expiresAt === null) return null;
  const ahead = expiresAt.getTime() - now.getTime();
  if (ahead < MINUTE_MS) return 'expiresAt: must be at least 1 minute in the future';
  if (ahead > MAX_EXPIRY_DAYS * DAY_MS) return `expiresAt: must be at most ${MAX_EXPIRY_DAYS} days ahead`;
  return null;
}

// ---------- status ----------

/** Computed, never stored: revoked wins over expired. */
export function linkStatus(row: Pick<ShareLinkRow, 'revokedAt' | 'expiresAt'>, now: Date): StudentLinkStatus {
  if (row.revokedAt !== null) return 'REVOKED';
  if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}
