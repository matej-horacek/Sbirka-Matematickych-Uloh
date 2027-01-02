import { encodeId } from '../../../src/common/utils/ids.js';
import { useTestApp } from '../../support/app.js';
import { AUTHOR_ONLY_DETAIL_FIELDS, expectError } from '../../support/expect.js';
import { seed } from '../../support/seed.js';

// Problem visibility for teacher-share recipients (plans/2026-12-13-sharing-split.md, step 5).
// A recipient can open and copy a shared problem (or a part of a shared set), but MUST NOT edit it.
// Seed: Jan's private set (lockVersion 3) with parts a) and b), Jan's private "textbook" problem, Jan's worksheet 1
// (the set and "circleWorking"), Eva's worksheet 3. Jan shares the set and "textbook" with Eva; Petr gets nothing.
const P = seed.problems;
const U = seed.users;
const JANS_WS = encodeId(1);
const EVAS_WS = encodeId(3);

describe('problems shared with a teacher', () => {
  const ctx = useTestApp();
  const as = (who: 'jan' | 'eva' | 'petr') => ctx().api.as(who);
  const shareWithEva = (targetId: string) =>
    as('jan')
      .post('/teacher-shares', { targetType: 'PROBLEM', targetId, recipientEmail: 'eva@example.test' })
      .expect(201);

  let textbookShareId = '';
  beforeAll(async () => {
    textbookShareId = (await shareWithEva(P.textbook)).body.id;
    await shareWithEva(P.set);
  });

  describe('the recipient can open it', () => {
    it.each([
      ['a shared problem', P.textbook],
      ['a shared set', P.set],
      ['a part of a shared set (shared through its set)', P.childA],
    ])('%s: the detail, without the author-only fields', async (_, id) => {
      const res = await as('eva').get(`/problems/${id}`).expect(200);
      expect(res.body.id).toBe(id);
      for (const f of AUTHOR_ONLY_DETAIL_FIELDS) expect(res.body).not.toHaveProperty(f);
    });

    it('another teacher gets 404 on all of them', async () => {
      for (const id of [P.textbook, P.set, P.childA]) {
        expectError(await as('petr').get(`/problems/${id}`), 404, 'NOT_FOUND');
      }
    });
  });

  describe('the recipient can copy it', () => {
    it('copy: their own new problem', async () => {
      const res = await as('eva').post(`/problems/${P.textbook}/copy`).expect(201);
      expect(res.body.id).not.toBe(P.textbook);
      expect(res.body.author.id).toBe(U.eva);
    });

    it('add to their own worksheet: a copy goes in, not the original', async () => {
      const ws = (await as('eva').get(`/worksheets/${EVAS_WS}`).expect(200)).body;
      const res = await as('eva')
        .post(`/worksheets/${EVAS_WS}/items`, { lockVersion: ws.lockVersion, problemId: P.textbook })
        .expect(200);
      const added = res.body.items.at(-1);
      expect(added.problem.id).not.toBe(P.textbook);
      expect(added.problem.author.id).toBe(U.eva);
    });

    it('move into their own set: refused (409); only copying is allowed', async () => {
      const set = (await as('eva').post('/problems', { name: 'Evina sada', assignment: 'Úvod' }).expect(201)).body;
      expectError(
        await as('eva').post(`/problems/${set.id}/children`, { lockVersion: set.lockVersion, problemId: P.textbook }),
        409,
        'CANNOT_ADD_TO_SET',
      );
      await as('eva')
        .post(`/problems/${set.id}/children`, { lockVersion: set.lockVersion, copyFromId: P.textbook })
        .expect(200);
    });
  });

  describe('the recipient MUST NOT edit it (403, nothing changes)', () => {
    it('update, delete, publish', async () => {
      expectError(await as('eva').patch(`/problems/${P.textbook}`, { lockVersion: 1, name: 'x' }), 403, 'FORBIDDEN');
      expectError(await as('eva').delete(`/problems/${P.textbook}`), 403, 'FORBIDDEN');
      expectError(
        await as('eva').post(`/problems/${P.textbook}/publish`, { licenseId: seed.licenses.ccBy }),
        403,
        'FORBIDDEN',
      );
      const after = await as('jan').get(`/problems/${P.textbook}`).expect(200);
      expect(after.body.name).not.toBe('x');
    });

    it('the set actions: add a part, reorder parts, dissolve', async () => {
      expectError(
        await as('eva').post(`/problems/${P.set}/children`, { lockVersion: 3, copyFromId: P.textbook }),
        403,
        'FORBIDDEN',
      );
      expectError(
        await as('eva').patch(`/problems/${P.set}/children/${P.childB}`, { lockVersion: 3, afterId: null }),
        403,
        'FORBIDDEN',
      );
      expectError(await as('eva').post(`/problems/${P.set}/dissolve`), 403, 'FORBIDDEN');
    });

    it('a part of the shared set', async () => {
      expectError(await as('eva').patch(`/problems/${P.childA}`, { lockVersion: 1, name: 'x' }), 403, 'FORBIDDEN');
    });
  });

  it('a problem inside a shared worksheet opens on its own too (D-70)', async () => {
    // Worksheet 1 holds Jan's private set and his private "circleWorking". Petr gets only the worksheet.
    await as('jan')
      .post('/teacher-shares', { targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'petr@example.test' })
      .expect(201);
    for (const id of [P.set, P.circleWorking]) {
      await as('petr').get(`/problems/${id}`).expect(200);
    }
    expectError(await as('petr').get(`/problems/${P.textbook}`), 404, 'NOT_FOUND');
  });

  it('after the share is removed: 404 again, and the copy stays', async () => {
    const copy = (await as('eva').post(`/problems/${P.textbook}/copy`).expect(201)).body;
    await as('jan').delete(`/teacher-shares/${textbookShareId}/recipients/${U.eva}`).expect(204);

    expectError(await as('eva').get(`/problems/${P.textbook}`), 404, 'NOT_FOUND');
    await as('eva').get(`/problems/${copy.id}`).expect(200);
  });
});
