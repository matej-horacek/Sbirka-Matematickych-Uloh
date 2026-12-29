import { encodeId } from '../../src/common/utils/ids.js';
import { useTestApp, type TestContext } from '../support/app.js';
import { createProblem } from '../support/factory.js';
import { seed } from '../support/seed.js';

// A problem that is already a worksheet item can still be moved into a set (addSetChild only checks that it is
// a PRIVATE standalone problem). The worksheet then holds a set child, which addWorksheetItem itself refuses
// (IS_SET_CHILD). These tests show what publishing does with such a worksheet. Each test has its own app,
// because the setup changes the seed's lock versions.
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

    // it.fails: the bug is known and parked (publication is on hold). Change to `it` once it is fixed:
    // vitest flags this test as soon as it starts passing.
    it.fails('publishing the worksheet keeps the public set whole', async () => {
      const { api, store } = ctx();
      await itemMovedIntoSet(ctx(), PLANIMETRY);
      const set = await api.as('jan').post(`/problems/${P.set}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
      const publicSet = set.body.publication.publicId;
      expect(await store.children(publicSet)).toHaveLength(3);

      await api.as('jan').post(`/worksheets/${PLANIMETRY}/publish`, { licenseId: seed.licenses.cc0 });

      // The moved child's public copy must stay in the public set.
      expect(await store.children(publicSet)).toHaveLength(3);
    });
  });

  describe('the worksheet holds both the set and its moved child', () => {
    const ctx = useTestApp();

    it('publishing the worksheet does not fail', async () => {
      const { api } = ctx();
      await itemMovedIntoSet(ctx(), LINEAR);

      const res = await api.as('jan').post(`/worksheets/${LINEAR}/publish`, { licenseId: seed.licenses.cc0 });

      expect(res.status).toBe(200);
    });
  });
});
