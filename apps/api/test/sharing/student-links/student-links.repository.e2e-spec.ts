import {
  STUDENT_LINKS_REPOSITORY,
  type NewShareLink,
  type StudentLinksRepository,
} from '../../../src/modules/sharing/student-links/repositories/student-links.repository.js';
import { WORKSHEETS_REPOSITORY, type WorksheetsRepository } from '../../../src/modules/worksheets/repositories/worksheets.repository.js';
import { useTestApp } from '../../support/app.js';

// Student links repository against the real store (mock by default, Postgres with DATA_SOURCE=prisma), without HTTP:
// the /student-links endpoints are not in openapi.yaml yet, so the contract-checked client can't call them.
// Seed: user 1 owns worksheets 1–2; user 2 owns worksheet 3.

const JAN = 1;
const EVA = 2;
const MINUTE = 60_000;

describe('student links repository', () => {
  const ctx = useTestApp();
  const repo = () => ctx().app.get<StudentLinksRepository>(STUDENT_LINKS_REPOSITORY);
  const worksheets = () => ctx().app.get<WorksheetsRepository>(WORKSHEETS_REPOSITORY);

  let codeCounter = 0;
  const link = (worksheetId: number, extra: Partial<NewShareLink> = {}) =>
    repo().insert({
      code: `TEST${String(++codeCounter).padStart(6, '0')}`,
      worksheetId,
      createdBy: JAN,
      showResults: false,
      label: null,
      expiresAt: null,
      ...extra,
    });

  describe('isWorksheetOwned', () => {
    it('is true only for your own live worksheet', async () => {
      expect(await repo().isWorksheetOwned(1, JAN)).toBe(true);
      expect(await repo().isWorksheetOwned(3, JAN)).toBe(false); // Eva's
      expect(await repo().isWorksheetOwned(9999, JAN)).toBe(false);
    });
  });

  describe('insert + findMany', () => {
    it('stores every field and lists newest first, filtered by owner, worksheet and status', async () => {
      const now = new Date();
      const old = await link(2, { label: '3.B' });
      const expired = await link(2, { expiresAt: new Date(now.getTime() - MINUTE) });
      const live = await link(2, { expiresAt: new Date(now.getTime() + 60 * MINUTE) });
      await link(1);
      await link(3, { createdBy: EVA });

      expect(old).toMatchObject({
        worksheetId: 2, createdBy: JAN, showResults: false,
        label: '3.B', expiresAt: null, revokedAt: null,
      });

      const all = await repo().findMany({ createdBy: JAN, worksheetId: 2 }, 1, 20);
      expect(all.total).toBe(3);
      expect(all.rows.map((r) => r.id)).toEqual([live.id, expired.id, old.id]);

      const active = await repo().findMany({ createdBy: JAN, worksheetId: 2, activeAt: now }, 1, 20);
      expect(active.rows.map((r) => r.id)).toEqual([live.id, old.id]);

      const evas = await repo().findMany({ createdBy: EVA }, 1, 20);
      expect(evas.rows.every((r) => r.createdBy === EVA)).toBe(true);
    });

    it('pages with skip/limit and keeps the full total', async () => {
      await link(1);
      await link(1);
      const page = await repo().findMany({ createdBy: JAN }, 2, 1);
      const all = await repo().findMany({ createdBy: JAN }, 1, 100);
      expect(page.total).toBe(all.total);
      expect(page.rows).toEqual([all.rows[1]]);
    });

    it('leaves out links whose worksheet was soft-deleted', async () => {
      await link(2);
      await worksheets().softDelete([2]);
      const found = await repo().findMany({ createdBy: JAN, worksheetId: 2 }, 1, 20);
      expect(found.total).toBe(0);
    });
  });

  describe('findByCode', () => {
    it('finds a link by its exact code, also when revoked or its worksheet is deleted', async () => {
      const l = await link(2);
      await repo().revoke(l.id, JAN, new Date());
      await worksheets().softDelete([2]);
      expect(await repo().findByCode(l.code)).toMatchObject({ id: l.id, worksheetId: 2 });
      expect(await repo().findByCode('NOSUCHC0DE')).toBeUndefined();
    });
  });

  describe('revoke', () => {
    it('sets revoked_at once; a second revoke keeps the first time', async () => {
      const l = await link(1);
      const first = new Date(Date.now() - MINUTE);
      expect((await repo().revoke(l.id, JAN, first))?.revokedAt).toEqual(first);
      expect((await repo().revoke(l.id, JAN, new Date()))?.revokedAt).toEqual(first);
    });

    it("refuses someone else's link and a link to a deleted worksheet", async () => {
      const l = await link(1);
      expect(await repo().revoke(l.id, EVA, new Date())).toBeUndefined();

      const onDeleted = await link(2);
      await worksheets().softDelete([2]);
      expect(await repo().revoke(onDeleted.id, JAN, new Date())).toBeUndefined();
    });
  });
});
