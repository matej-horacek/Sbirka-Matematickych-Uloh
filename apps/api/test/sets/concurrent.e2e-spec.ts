import { useTestApp } from '../support/app.js';
import { ids } from '../support/expect.js';
import { buildSet, createProblem, getProblem } from '../support/factory.js';
import { seed } from '../support/seed.js';

// Two changes of a set's parts with the same lockVersion: one goes through, the other changes nothing.
describe('changing a set at the same time', () => {
  const ctx = useTestApp();

  it('two copies added at once → 200 and 409, one part and no stray copy', async () => {
    const { api, store } = ctx();
    const { set, children } = await buildSet(api, 'eva', 1);
    const before = await store.countRecords('problems');
    const add = () =>
      api
        .as('eva')
        .post(`/problems/${set.id}/children`, { lockVersion: set.lockVersion, copyFromId: seed.problems.circle });
    const res = await Promise.all([add(), add()]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await store.children(set.id)).toHaveLength(children.length + 1);
    expect(await store.countRecords('problems')).toBe(before + 1);
    await store.expectRecord('problems', set.id, { lockVersion: set.lockVersion + 1, version: set.version + 1 });
  });

  it('a reorder and a removal at once → only one of them applies', async () => {
    const { api } = ctx();
    const { set, children } = await buildSet(api, 'eva', 3);
    const [reorder, remove] = await Promise.all([
      api
        .as('eva')
        .patch(`/problems/${set.id}/children/${children[2]}`, { lockVersion: set.lockVersion, afterId: null }),
      api.as('eva').delete(`/problems/${set.id}/children/${children[0]}`).set('If-Match', `"${set.lockVersion}"`),
    ]);
    const after = await getProblem(api, 'eva', set.id);
    expect(after).toMatchObject({ lockVersion: set.lockVersion + 1, version: set.version + 1 });
    if (reorder.status === 200) {
      expect(remove.status).toBe(412);
      expect(ids(after.children)).toEqual([children[2], children[0], children[1]]);
    } else {
      expect([reorder.status, remove.status]).toEqual([409, 200]);
      expect(ids(after.children)).toEqual([children[1], children[2]]);
    }
  });

  it('a problem moved in keeps its own lockVersion', async () => {
    const { api, store } = ctx();
    const { set } = await buildSet(api, 'eva', 1);
    const p = await createProblem(api, 'eva');
    await api
      .as('eva')
      .post(`/problems/${set.id}/children`, { lockVersion: set.lockVersion, problemId: p.id })
      .expect(200);
    await store.expectRecord('problems', p.id, { lockVersion: p.lockVersion });
  });
});
