import { encodeId } from '../../src/common/utils/ids.js';
import { useTestApp } from '../support/app.js';
import { expectError } from '../support/expect.js';
import { seed, unknownId } from '../support/seed.js';

// copyWorksheet — POST /worksheets/{id}/copy (spec 4.2.0), every response checked against openapi.yaml.
// A copy is a new worksheet built from problems in your library: your own working problems are used as they are,
// every other problem (someone else's, or a public copy) is copied first (a set with its parts).
// Seed: Jan's worksheet 1 holds his set (1, two parts) and "Obsah kruhu" (8, its public copy is 4); worksheet 2 is
// empty. Jan publishes worksheet 1 here (with his personal tag on it), so Eva can copy the public copy.
const P = seed.problems;
const U = seed.users;
const LINEAR = encodeId(1);
const EMPTY = encodeId(2);

type Item = { problem: { id: string; author: { id: string }; children?: unknown[] } };

describe('copyWorksheet POST /worksheets/{id}/copy', () => {
  const ctx = useTestApp();
  let publicWs = '';
  beforeAll(async () => {
    const jan = ctx().api.as('jan');
    await jan
      .patch(`/worksheets/${LINEAR}`, { lockVersion: 1, tagIds: [seed.tags.linear, seed.tags.janPersonal] })
      .expect(200);
    const res = await jan.post(`/worksheets/${LINEAR}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
    publicWs = res.body.publication.publicId;
  });

  describe("someone else's published worksheet", () => {
    it('a new private worksheet of yours, same name and order, every problem copied into your library', async () => {
      const { api, store } = ctx();
      const original = (await api.as('eva').get(`/worksheets/${publicWs}`).expect(200)).body;
      const res = await api.as('eva').post(`/worksheets/${publicWs}/copy`).expect(201);

      expect(res.body).toMatchObject({ name: 'Lineární rovnice – opakování', author: { id: U.eva }, status: 'PRIVATE' });
      expect(res.body.id).not.toBe(publicWs);
      const items: Item[] = res.body.items;
      const originalItems: Item[] = original.items;
      expect(items).toHaveLength(2);
      for (const [i, item] of items.entries()) {
        expect(item.problem.id).not.toBe(originalItems[i].problem.id);
        expect(item.problem.author.id).toBe(U.eva);
      }
      // The set came along with both its parts; "Obsah kruhu" second, as in the original.
      expect(items[0].problem.children).toHaveLength(2);
      expect((await api.as('eva').get(`/problems/${items[1].problem.id}`).expect(200)).body.name).toBe('Obsah kruhu');

      await store.expectRecord('worksheets', res.body.id, {
        authorId: 2,
        publishStatus: 'PRIVATE',
        licenseId: null,
        originalWorksheetId: store.toDbId(publicWs),
        version: 1,
        // Only the global tag: Jan's personal one stays with Jan.
        tagIds: [store.toDbId(seed.tags.linear)],
      });
    });

    it('the copied problems are in your library, and stay yours', async () => {
      const { api } = ctx();
      const copy = (await api.as('eva').post(`/worksheets/${publicWs}/copy`).expect(201)).body;
      const mine = await api.as('eva').get('/problems?scope=mine&limit=100').expect(200);
      const myIds = mine.body.items.map((p: { id: string }) => p.id);
      for (const item of copy.items as Item[]) expect(myIds).toContain(item.problem.id);
    });
  });

  describe('your own worksheet', () => {
    it('your working problems are used as they are; tags and chapters are all kept', async () => {
      const { api, store } = ctx();
      const res = await api.as('jan').post(`/worksheets/${LINEAR}/copy`).expect(201);
      expect((res.body.items as Item[]).map((i) => i.problem.id)).toEqual([P.set, P.circleWorking]);
      await store.expectRecord('worksheets', res.body.id, {
        originalWorksheetId: 1,
        tagIds: [store.toDbId(seed.tags.linear), store.toDbId(seed.tags.janPersonal)],
      });
    });

    it('deleted problems are left out', async () => {
      const { api } = ctx();
      const p = (await api.as('jan').post('/problems', { name: 'Na smazání', assignment: 'x' }).expect(201)).body;
      await api.as('jan').post(`/worksheets/${EMPTY}/items`, { lockVersion: 1, problemId: p.id }).expect(200);
      await api.as('jan').delete(`/problems/${p.id}`).expect(204);
      const res = await api.as('jan').post(`/worksheets/${EMPTY}/copy`).expect(201);
      expect(res.body.items).toEqual([]);
    });
  });

  it("someone else's private worksheet, or an unknown id: 404, nothing is created", async () => {
    const { api } = ctx();
    const before = (await api.as('eva').get('/worksheets?scope=mine').expect(200)).body.meta.total;
    expectError(await api.as('eva').post(`/worksheets/${LINEAR}/copy`), 404, 'NOT_FOUND');
    expectError(await api.as('eva').post(`/worksheets/${unknownId}/copy`), 404, 'NOT_FOUND');
    expect((await api.as('eva').get('/worksheets?scope=mine').expect(200)).body.meta.total).toBe(before);
  });

  it('without login with 401', async () => {
    await ctx().api.as('none').post(`/worksheets/${publicWs}/copy`).expect(401);
  });
});
