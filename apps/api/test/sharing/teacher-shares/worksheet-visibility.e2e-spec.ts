import { encodeId } from '../../../src/common/utils/ids.js';
import { useTestApp } from '../../support/app.js';
import { expectError } from '../../support/expect.js';
import { seed } from '../../support/seed.js';

// Worksheet visibility for teacher-share recipients (plans/2026-12-13-sharing-split.md, step 5).
// A recipient can open and copy a shared worksheet, but MUST NOT edit it.
// Seed: Jan's private worksheet 1 holds his private set and "circleWorking". Jan shares it with Eva; Petr gets nothing.
const P = seed.problems;
const U = seed.users;
const JANS_WS = encodeId(1);

type Item = { problem: { id: string; author: { id: string } } };

describe('worksheets shared with a teacher', () => {
  const ctx = useTestApp();
  const as = (who: 'jan' | 'eva' | 'petr') => ctx().api.as(who);

  let shareId = '';
  beforeAll(async () => {
    const res = await as('jan')
      .post('/teacher-shares', { targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'eva@example.test' })
      .expect(201);
    shareId = res.body.id;
  });

  it('the recipient opens it, with its problems inside', async () => {
    const res = await as('eva').get(`/worksheets/${JANS_WS}`).expect(200);
    expect(res.body.name).toBe('Lineární rovnice – opakování');
    expect((res.body.items as Item[]).map((i) => i.problem.id)).toEqual([P.set, P.circleWorking]);
  });

  it('another teacher gets 404', async () => {
    expectError(await as('petr').get(`/worksheets/${JANS_WS}`), 404, 'NOT_FOUND');
  });

  it('the recipient copies it: a worksheet of their own, every problem copied', async () => {
    const res = await as('eva').post(`/worksheets/${JANS_WS}/copy`).expect(201);
    expect(res.body.author.id).toBe(U.eva);
    const items: Item[] = res.body.items;
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect([P.set, P.circleWorking]).not.toContain(item.problem.id);
      expect(item.problem.author.id).toBe(U.eva);
    }
  });

  it('the recipient MUST NOT edit it: 403 on every change, nothing changes', async () => {
    const eva = as('eva');
    expectError(await eva.patch(`/worksheets/${JANS_WS}`, { lockVersion: 1, name: 'x' }), 403, 'FORBIDDEN');
    expectError(await eva.delete(`/worksheets/${JANS_WS}`), 403, 'FORBIDDEN');
    expectError(
      await eva.post(`/worksheets/${JANS_WS}/items`, { lockVersion: 1, problemId: P.pythagoras }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await eva.post(`/worksheets/${JANS_WS}/publish`, { licenseId: seed.licenses.cc0 }),
      403,
      'FORBIDDEN',
    );
    const after = await as('jan').get(`/worksheets/${JANS_WS}`).expect(200);
    expect(after.body.name).toBe('Lineární rovnice – opakování');
    expect(after.body.items).toHaveLength(2);
  });

  it('after the share is removed: 404 again, and the copy stays', async () => {
    const copy = (await as('eva').post(`/worksheets/${JANS_WS}/copy`).expect(201)).body;
    await as('jan').delete(`/teacher-shares/${shareId}/recipients/${U.eva}`).expect(204);

    expectError(await as('eva').get(`/worksheets/${JANS_WS}`), 404, 'NOT_FOUND');
    await as('eva').get(`/worksheets/${copy.id}`).expect(200);
  });
});
