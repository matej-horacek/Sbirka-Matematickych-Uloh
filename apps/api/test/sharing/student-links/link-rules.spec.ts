import {
  expiryProblem,
  formatLinkCode,
  generateLinkCode,
  LINK_CODE_LENGTH,
  linkStatus,
  normalizeLinkCode,
} from '../../../src/modules/sharing/student-links/domain/link-rules.js';
import { createStudentLinkBody } from '../../../src/modules/sharing/student-links/dto/create-student-link.body.js';
import { listStudentLinksQuery } from '../../../src/modules/sharing/student-links/dto/list-student-links.query.js';

const NOW = new Date('2026-12-05T10:00:00Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('student link rules', () => {
  describe('generateLinkCode', () => {
    it('gives 10 Crockford base32 characters (no I, L, O, U)', () => {
      for (let i = 0; i < 200; i++) expect(generateLinkCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
      expect(LINK_CODE_LENGTH).toBe(10);
    });

    it('does not repeat itself', () => {
      const codes = new Set(Array.from({ length: 1000 }, generateLinkCode));
      expect(codes.size).toBe(1000);
    });

    it('formats as two groups of five', () => {
      expect(formatLinkCode('K7QM4XPA9R')).toBe('K7QM4-XPA9R');
    });
  });

  describe('normalizeLinkCode', () => {
    it('accepts the stored form, the formatted form, lower case and spaces', () => {
      expect(normalizeLinkCode('K7QM4XPA9R')).toBe('K7QM4XPA9R');
      expect(normalizeLinkCode('K7QM4-XPA9R')).toBe('K7QM4XPA9R');
      expect(normalizeLinkCode(' k7qm4 xpa9r ')).toBe('K7QM4XPA9R');
    });

    it('reads the look-alikes O, I and L as 0 and 1', () => {
      expect(normalizeLinkCode('OOIIL-00111')).toBe('0011100111');
    });

    it('refuses a wrong length or a character outside the alphabet', () => {
      expect(normalizeLinkCode('K7QM4XPA9')).toBeNull();
      expect(normalizeLinkCode('K7QM4XPA9RR')).toBeNull();
      expect(normalizeLinkCode('K7QM4XPA9U')).toBeNull();
      expect(normalizeLinkCode('K7QM4XPA9!')).toBeNull();
    });
  });

  describe('expiryProblem', () => {
    it('allows no expiry and anything from 1 minute to 365 days ahead', () => {
      expect(expiryProblem(null, NOW)).toBeNull();
      expect(expiryProblem(at(MINUTE), NOW)).toBeNull();
      expect(expiryProblem(at(60 * MINUTE), NOW)).toBeNull();
      expect(expiryProblem(at(365 * DAY), NOW)).toBeNull();
    });

    it('refuses the past, less than a minute ahead, and more than 365 days ahead', () => {
      expect(expiryProblem(at(-MINUTE), NOW)).toMatch(/at least 1 minute/);
      expect(expiryProblem(at(MINUTE - 1), NOW)).toMatch(/at least 1 minute/);
      expect(expiryProblem(at(365 * DAY + 1), NOW)).toMatch(/365 days/);
    });
  });

  describe('linkStatus', () => {
    it('is ACTIVE without revoke and before expiry', () => {
      expect(linkStatus({ revokedAt: null, expiresAt: null }, NOW)).toBe('ACTIVE');
      expect(linkStatus({ revokedAt: null, expiresAt: at(1) }, NOW)).toBe('ACTIVE');
    });

    it('is EXPIRED from the expiry moment on', () => {
      expect(linkStatus({ revokedAt: null, expiresAt: NOW }, NOW)).toBe('EXPIRED');
    });

    it('REVOKED wins over EXPIRED', () => {
      expect(linkStatus({ revokedAt: at(-DAY), expiresAt: at(-MINUTE) }, NOW)).toBe('REVOKED');
    });
  });

  describe('createStudentLinkBody', () => {
    const base = { worksheetId: 'abcde', expiresAt: null };

    it('stores an empty label as null', () => {
      expect(createStudentLinkBody.parse({ ...base, label: '   ' }).label).toBeNull();
    });

    it('requires expiresAt (null is allowed) and refuses unknown fields, including the old target and PIN fields', () => {
      expect(createStudentLinkBody.safeParse({ worksheetId: 'abcde' }).success).toBe(false);
      expect(createStudentLinkBody.safeParse({ ...base, extra: 1 }).success).toBe(false);
      expect(createStudentLinkBody.safeParse({ ...base, targetType: 'PROBLEM' }).success).toBe(false);
      expect(createStudentLinkBody.safeParse({ ...base, includeSolutions: true }).success).toBe(false);
      expect(createStudentLinkBody.safeParse({ ...base, password: '4821' }).success).toBe(false);
    });
  });

  describe('listStudentLinksQuery', () => {
    it('defaults to ACTIVE and page 1', () => {
      expect(listStudentLinksQuery.parse({})).toMatchObject({ status: 'ACTIVE', page: 1, limit: 20 });
      expect(listStudentLinksQuery.parse({ worksheetId: 'abcde' }).worksheetId).toBe('abcde');
    });
  });
});
