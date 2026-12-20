import { setTimeout as sleep } from 'node:timers/promises';
import { encodeId } from '../../../src/common/utils/ids.js';
import { useTestApp } from '../../support/app.js';
import { expectError } from '../../support/expect.js';
import { seed } from '../../support/seed.js';

// listReceivedTeacherShares — GET /teacher-shares/received (spec 4.2.0), every response checked against openapi.yaml.
// Seed: Jan owns worksheets 1 and 2 and the set (1); Eva owns worksheet 3 and the problem "Soustava rovnic" (6).
// Petr is the recipient here: Jan and Eva both share with him.
const P = seed.problems;
const U = seed.users;
const JANS_WS = encodeId(1);
const JANS_OTHER_WS = encodeId(2);
const EVAS_WS = encodeId(3);
const PETR = 'petr@example.test';

describe('listReceivedTeacherShares GET /teacher-shares/received', () => {
  const ctx = useTestApp();
  const received = (query = '') => ctx().api.as('petr').get(`/teacher-shares/received${query}`);

  // Shared in this order, a few ms apart so the times differ. Jan's worksheet 2 is deleted afterwards.
  let first: { sharedAt: string };
  let last: { sharedAt: string };
  beforeAll(async () => {
    const share = async (who: 'jan' | 'eva', targetType: string, targetId: string, recipientEmail: string) => {
      const res = await ctx().api.as(who).post('/teacher-shares', { targetType, targetId, recipientEmail }).expect(201);
      await sleep(5);
      return res.body;
    };
    first = await share('jan', 'WORKSHEET', JANS_WS, PETR);
    await share('jan', 'WORKSHEET', JANS_OTHER_WS, PETR);
    await share('jan', 'PROBLEM', P.set, 'eva@example.test');
    await share('eva', 'WORKSHEET', EVAS_WS, PETR);
    last = await share('eva', 'PROBLEM', P.evaPrivate, PETR);
    await ctx().api.as('jan').delete(`/worksheets/${JANS_OTHER_WS}`).expect(204);
  });

  const rows = (body: { items: { target: { type: string; id: string }; owner: { id: string } }[] }) =>
    body.items.map((i) => `${i.target.type}:${i.target.id}←${i.owner.id}`);

  it('without filters: what was shared with you, with the owner, newest first, deleted items left out', async () => {
    const res = await received().expect(200);
    expect(rows(res.body)).toEqual([
      `PROBLEM:${P.evaPrivate}←${U.eva}`,
      `WORKSHEET:${EVAS_WS}←${U.eva}`,
      `WORKSHEET:${JANS_WS}←${U.jan}`,
    ]);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 3 });
    expect(res.body.items[0]).toEqual({
      id: expect.any(String),
      target: { type: 'PROBLEM', id: P.evaPrivate, name: 'Soustava rovnic' },
      owner: { id: U.eva, displayName: 'Eva Svobodová' },
      sharedAt: last.sharedAt,
    });
  });

  it('only your own: what Jan shared with Eva is not in your list', async () => {
    const res = await received().expect(200);
    expect(rows(res.body)).not.toContain(`PROBLEM:${P.set}←${U.jan}`);
  });

  it('by type', async () => {
    const res = await received('?targetType=WORKSHEET').expect(200);
    expect(rows(res.body)).toEqual([`WORKSHEET:${EVAS_WS}←${U.eva}`, `WORKSHEET:${JANS_WS}←${U.jan}`]);
  });

  it('by owner', async () => {
    const res = await received(`?ownerId=${U.jan}`).expect(200);
    expect(rows(res.body)).toEqual([`WORKSHEET:${JANS_WS}←${U.jan}`]);
  });

  it('by date: both bounds inclusive, either can be left out', async () => {
    const until = await received(`?sharedTo=${encodeURIComponent(first.sharedAt)}`).expect(200);
    expect(rows(until.body)).toEqual([`WORKSHEET:${JANS_WS}←${U.jan}`]);

    const since = await received(`?sharedFrom=${encodeURIComponent(last.sharedAt)}`).expect(200);
    expect(rows(since.body)).toEqual([`PROBLEM:${P.evaPrivate}←${U.eva}`]);
  });

  it('filters combine', async () => {
    const res = await received(`?targetType=PROBLEM&ownerId=${U.jan}`).expect(200);
    expect(res.body).toEqual({ items: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('pages', async () => {
    const res = await received('?limit=2&page=2').expect(200);
    expect(rows(res.body)).toEqual([`WORKSHEET:${JANS_WS}←${U.jan}`]);
    expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 3 });
  });

  it('nothing shared with you: an empty page', async () => {
    const res = await ctx().api.as('jan').get('/teacher-shares/received').expect(200);
    expect(res.body.items).toEqual([]);
  });

  it('an ownerId that is not a valid Sqid matches nothing', async () => {
    const res = await received('?ownerId=***').expect(200);
    expect(res.body.items).toEqual([]);
  });

  it('refuses with 400: a bad type, a bad date', async () => {
    expectError(await received('?targetType=SET'), 400, 'VALIDATION_FAILED');
    expectError(await received('?sharedTo=tomorrow'), 400, 'VALIDATION_FAILED');
  });

  it('without login with 401', async () => {
    await ctx().api.as('none').get('/teacher-shares/received').expect(401);
  });
});
