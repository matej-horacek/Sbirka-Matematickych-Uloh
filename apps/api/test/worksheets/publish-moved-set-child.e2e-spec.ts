import { encodeId } from '../../src/common/utils/ids.js';
import { useTestApp, type TestContext } from '../support/app.js';
import { buildSet, createProblem, getProblem, publish } from '../support/factory.js';
import { seed } from '../support/seed.js';

// A problem that is already a worksheet item can still be moved into a set, also one in the same worksheet. That is
// allowed: the same problem may be there alone and in a set. Publishing collects the problems first and publishes
// each one once, whatever the order. Each test has its own app, because the setup changes the seed's lock versions.
const P = seed.problems;
/** Jan's "Lineární rovnice – opakování": items [set (1), circleWorking (8)], lockVersion 1. */
const LINEAR = encodeId(1);
/** Jan's empty "Planimetrie – test", lockVersion 1. */
const PLANIMETRY = encodeId(2);
/** Jan's set "Řešte rovnice": lockVersion 3, children a) and b). */
const SET_LOCK = 3;

/** Jan's new standalone problem, added to `worksheetId`, then moved into the set. Returns its id. */
async function itemMovedIntoSet({ api }: TestContext, worksheetId: string): Promise<string> {
  const p = await createProblem(api, 'jan');
  await api.as('jan').post(`/worksheets/${worksheetId}/items`, { lockVersion: 1, problemId: p.id }).expect(200);
  await api.as('jan').post(`/problems/${P.set}/children`, { lockVersion: SET_LOCK, problemId: p.id }).expect(200);
  return p.id;
}

describe('publishWorksheet with an item that was moved into a set', () => {
  describe('the setup', () => {
    const ctx = useTestApp();

    it('is possible: the worksheet keeps the problem as an item after it became a set child', async () => {
      const { store } = ctx();
      const moved = await itemMovedIntoSet(ctx(), PLANIMETRY);
      expect(await store.worksheetItems(PLANIMETRY)).toEqual([store.toDbId(moved)]);
      await store.expectRecord('problems', moved, { parentId: store.toDbId(P.set) });
    });
  });

  describe('the set was published first', () => {
    const ctx = useTestApp();

    it('publishing the worksheet keeps the public set whole', async () => {
      const { api, store } = ctx();
      await itemMovedIntoSet(ctx(), PLANIMETRY);
      const set = await api.as('jan').post(`/problems/${P.set}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
      const publicSet = set.body.publication.publicId;
      expect(await store.children(publicSet)).toHaveLength(3);

      await api.as('jan').post(`/worksheets/${PLANIMETRY}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);

      // The moved child's public copy must stay in the public set.
      expect(await store.children(publicSet)).toHaveLength(3);
    });

    it('a changed part published through the worksheet raises the version of its public set', async () => {
      const { api, store } = ctx();
      const { set, children } = await buildSet(api, 'jan', 2);
      const pub = await publish(api, 'jan', `/problems/${set.id}`, { licenseId: seed.licenses.cc0 });
      const publicSet = pub.publication.publicId;
      const before = await store.expectRecord('problems', publicSet);
      const version = before.version;

      const ws = (await api.as('jan').post('/worksheets', { name: 'Jen část' }).expect(201)).body;
      // The part was an item before the set existed, as in itemMovedIntoSet.
      const loose = await createProblem(api, 'jan');
      await api.as('jan').post(`/worksheets/${ws.id}/items`, { lockVersion: 1, problemId: loose.id }).expect(200);
      const now = await getProblem(api, 'jan', set.id);
      await api
        .as('jan')
        .post(`/problems/${set.id}/children`, { lockVersion: now.lockVersion, problemId: loose.id })
        .expect(200);
      await publish(api, 'jan', `/problems/${set.id}`, { licenseId: seed.licenses.cc0 });
      expect((await store.expectRecord('problems', publicSet)).version).toBe(version + 1);

      const part = await getProblem(api, 'jan', loose.id);
      await api
        .as('jan')
        .patch(`/problems/${loose.id}`, { lockVersion: part.lockVersion, assignment: 'Nové zadání' })
        .expect(200);
      await api.as('jan').post(`/worksheets/${ws.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);

      expect((await store.expectRecord('problems', publicSet)).version).toBe(version + 2);
      expect(await store.children(publicSet)).toHaveLength(children.length + 1);
    });
  });

  describe('the worksheet holds both the set and its moved child', () => {
    const ctx = useTestApp();

    it.each(['after', 'before'] as const)('the part %s its set: each problem is published once', async (where) => {
      const { api, store } = ctx();
      const loose = await createProblem(api, 'jan');
      const { set, children } = await buildSet(api, 'jan', 1);
      const ws = (await api.as('jan').post('/worksheets', { name: 'Obojí' }).expect(201)).body;
      const order = where === 'after' ? [set.id, loose.id] : [loose.id, set.id];
      let lockVersion = ws.lockVersion;
      for (const problemId of order) {
        const res = await api.as('jan').post(`/worksheets/${ws.id}/items`, { lockVersion, problemId }).expect(200);
        lockVersion = res.body.lockVersion;
      }
      const now = await getProblem(api, 'jan', set.id);
      await api
        .as('jan')
        .post(`/problems/${set.id}/children`, { lockVersion: now.lockVersion, problemId: loose.id })
        .expect(200);
      const before = await store.countRecords('problems');

      const res = await api.as('jan').post(`/worksheets/${ws.id}/publish`, { licenseId: seed.licenses.cc0 });

      expect(res.status).toBe(200);
      // The set, its first part and the moved part: one public copy each.
      expect(await store.countRecords('problems')).toBe(before + children.length + 2);
      const publicItems = await store.worksheetItems(res.body.publication.publicId);
      expect(publicItems).toHaveLength(2);
      const publicSet = publicItems[where === 'after' ? 0 : 1];
      const publicPart = publicItems[where === 'after' ? 1 : 0];
      const parts = await store.children(publicSet);
      expect(parts).toHaveLength(2);
      expect(parts.map((c) => c.id)).toContain(publicPart);
      // Publishing again changes nothing.
      await api.as('jan').post(`/worksheets/${ws.id}/publish`).expect(200);
      expect(await store.countRecords('problems')).toBe(before + children.length + 2);
    });

    it('publishing the worksheet does not fail', async () => {
      const { api } = ctx();
      await itemMovedIntoSet(ctx(), LINEAR);

      const res = await api.as('jan').post(`/worksheets/${LINEAR}/publish`, { licenseId: seed.licenses.cc0 });

      expect(res.status).toBe(200);
    });
  });
});
