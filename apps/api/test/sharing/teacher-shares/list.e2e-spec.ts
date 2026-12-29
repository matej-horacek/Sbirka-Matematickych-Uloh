import { setTimeout as sleep } from 'node:timers/promises';
import { encodeId } from '../../../src/common/utils/ids.js';
import { useTestApp } from '../../support/app.js';
import { expectError } from '../../support/expect.js';
import { seed } from '../../support/seed.js';

// listTeacherShares — GET /teacher-shares (spec 4.2.0), every response checked against openapi.yaml.
// Seed: Jan owns worksheets 1 and 2 and the set (1); Eva owns worksheet 3. Users: jan, eva, petr.
const P = seed.problems;
const JANS_WS = encodeId(1);
const JANS_OTHER_WS = encodeId(2);
const EVAS_WS = encodeId(3);
const EVA = 'eva@example.test';
const PETR = 'petr@example.test';

describe('listTeacherShares GET /teacher-shares', () => {
  const ctx = useTestApp();
  const list = (query = '') => ctx().api.as('jan').get(`/teacher-shares${query}`);

  // Shared in this order, a few ms apart so the times differ. Worksheet 2 is deleted afterwards.
  let first: { sharedAt: string; id: string };
  let last: { sharedAt: string; id: string };
  beforeAll(async () => {
    const share = async (who: 'jan' | 'eva', targetType: string, targetId: string, recipientEmail: string) => {
      const res = await ctx().api.as(who).post('/teacher-shares', { targetType, targetId, recipientEmail }).expect(201);
      await sleep(5);
      return res.body;
    };
    first = await share('jan', 'WORKSHEET', JANS_WS, EVA);
    await share('jan', 'WORKSHEET', JANS_WS, PETR);
    await share('jan', 'WORKSHEET', JANS_OTHER_WS, EVA);
    await share('eva', 'WORKSHEET', EVAS_WS, 'jan@example.test');
    last = await share('jan', 'PROBLEM', P.set, EVA);
    await ctx().api.as('jan').delete(`/worksheets/${JANS_OTHER_WS}`).expect(204);
  });

  const rows = (body: { items: { target: { type: string; id: string }; recipient: { id: string } }[] }) =>
    body.items.map((i) => `${i.target.type}:${i.target.id}→${i.recipient.id}`);

  it('without filters: only your own, one row per item and recipient, newest first, deleted items left out', async () => {
    const res = await list().expect(200);
    expect(rows(res.body)).toEqual([
      `PROBLEM:${P.set}→${seed.users.eva}`,
      `WORKSHEET:${JANS_WS}→${seed.users.petr}`,
      `WORKSHEET:${JANS_WS}→${seed.users.eva}`,
    ]);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 3 });
    expect(res.body.items[0]).toEqual(last);
  });

  it('by type', async () => {
    const res = await list('?targetType=PROBLEM').expect(200);
    expect(rows(res.body)).toEqual([`PROBLEM:${P.set}→${seed.users.eva}`]);
  });

  it('by item (type and id)', async () => {
    const res = await list(`?targetType=WORKSHEET&targetId=${JANS_WS}`).expect(200);
    expect(res.body.meta.total).toBe(2);
    // The deleted worksheet stays out even when asked for by id.
    const deleted = await list(`?targetType=WORKSHEET&targetId=${JANS_OTHER_WS}`).expect(200);
    expect(deleted.body.items).toEqual([]);
  });

  it('by recipient', async () => {
    const res = await list(`?recipientId=${seed.users.petr}`).expect(200);
    expect(rows(res.body)).toEqual([`WORKSHEET:${JANS_WS}→${seed.users.petr}`]);
  });

  it('by date: both bounds inclusive, either can be left out', async () => {
    const until = await list(`?sharedTo=${encodeURIComponent(first.sharedAt)}`).expect(200);
    expect(until.body.items).toEqual([first]);

    const since = await list(`?sharedFrom=${encodeURIComponent(last.sharedAt)}`).expect(200);
    expect(since.body.items).toEqual([last]);

    const between = await list(
      `?sharedFrom=${encodeURIComponent(first.sharedAt)}&sharedTo=${encodeURIComponent(last.sharedAt)}`,
    ).expect(200);
    expect(between.body.meta.total).toBe(3);
  });

  it('filters combine', async () => {
    const res = await list(`?targetType=PROBLEM&recipientId=${seed.users.petr}`).expect(200);
    expect(res.body).toEqual({ items: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('pages', async () => {
    const res = await list('?limit=1&page=2').expect(200);
    expect(rows(res.body)).toEqual([`WORKSHEET:${JANS_WS}→${seed.users.petr}`]);
    expect(res.body.meta).toEqual({ page: 2, limit: 1, total: 3 });
  });

  it('an id that is not a valid Sqid matches nothing', async () => {
    const res = await list('?recipientId=***').expect(200);
    expect(res.body.items).toEqual([]);
  });

  it('refuses with 400: targetId without targetType, a bad type, a bad date', async () => {
    expectError(await list(`?targetId=${JANS_WS}`), 400, 'VALIDATION_FAILED');
    expectError(await list('?targetType=SET'), 400, 'VALIDATION_FAILED');
    expectError(await list('?sharedFrom=yesterday'), 400, 'VALIDATION_FAILED');
  });

  it('without login with 401', async () => {
    await ctx().api.as('none').get('/teacher-shares').expect(401);
  });
});
