import { encodeId } from '../../../src/common/utils/ids.js';
import { API_PREFIX } from '../../support/api.js';
import { useTestApp } from '../../support/app.js';
import { authHeaders, type Login } from '../../support/auth.js';
import { expectError } from '../../support/expect.js';
import { createProblem, getProblem, uploadImage } from '../../support/factory.js';
import { seed } from '../../support/seed.js';

// Sharing an item shares everything it shows right now (D-70): worksheet → problems and sets → parts → images.
// Seed: Jan's worksheet 1 holds his private set (parts a and b) and "circleWorking"; worksheet 2 is empty.
const P = seed.problems;
const U = seed.users;
const JANS_WS = encodeId(1);
const JANS_EMPTY = encodeId(2);

describe('what a teacher share opens', () => {
  const ctx = useTestApp();
  const as = (who: 'jan' | 'eva' | 'petr') => ctx().api.as(who);
  const load = (who: Login, id: string) => ctx().api.raw().get(`${API_PREFIX}/assets/${id}/content`).set(authHeaders(who));

  async function shareWithEva(targetType: 'PROBLEM' | 'WORKSHEET', targetId: string): Promise<() => Promise<unknown>> {
    const { body } = await as('jan')
      .post('/teacher-shares', { targetType, targetId, recipientEmail: 'eva@example.test' })
      .expect(201);
    return () => as('jan').delete(`/teacher-shares/${body.id}/recipients/${U.eva}`).expect(204);
  }
  async function attachTo(problemId: string): Promise<string> {
    const { id } = await uploadImage(ctx().api, 'jan');
    const { lockVersion } = await getProblem(ctx().api, 'jan', problemId);
    await as('jan').post(`/problems/${problemId}/attachments`, { lockVersion, assetId: id }).expect(200);
    return id;
  }
  /** Eva can load the image, an unrelated teacher can't. */
  async function expectShown(id: string) {
    expect((await load('eva', id)).status).toBe(200);
    expect((await load('petr', id)).status).toBe(404);
  }
  const expectHidden = async (id: string) => expect((await load('eva', id)).status).toBe(404);

  it('a problem: its images, attached and in the text, also the ones in the result', async () => {
    const [inText, inResult] = [await uploadImage(ctx().api, 'jan'), await uploadImage(ctx().api, 'jan')];
    const p = await createProblem(ctx().api, 'jan', {
      assignment: `Viz ![a](img:${inText.id})`,
      result: `![b](img:${inResult.id})`,
    });
    const attached = await attachTo(p.id);
    const images = [inText.id, inResult.id, attached];
    for (const id of images) await expectHidden(id);

    const stop = await shareWithEva('PROBLEM', p.id);
    for (const id of images) await expectShown(id);

    await stop();
    for (const id of images) await expectHidden(id);
  });

  it('a set: the images of the set and its parts; one part: only its own', async () => {
    const [onSet, onA, onB] = [await attachTo(P.set), await attachTo(P.childA), await attachTo(P.childB)];

    const stopPart = await shareWithEva('PROBLEM', P.childA);
    await expectShown(onA);
    await expectHidden(onSet);
    await expectHidden(onB);
    await as('eva').get(`/problems/${P.childA}`).expect(200);
    for (const id of [P.set, P.childB]) expectError(await as('eva').get(`/problems/${id}`), 404, 'NOT_FOUND');
    await stopPart();

    const stopSet = await shareWithEva('PROBLEM', P.set);
    for (const id of [onSet, onA, onB]) await expectShown(id);
    await stopSet();
  });

  it('a worksheet: its problems, sets, parts and their images; not the rest of the library', async () => {
    const [onPart, onProblem] = [await attachTo(P.childA), await attachTo(P.circleWorking)];
    const loose = (await uploadImage(ctx().api, 'jan')).id;
    const stop = await shareWithEva('WORKSHEET', JANS_WS);

    for (const id of [P.set, P.childA, P.circleWorking]) {
      await as('eva').get(`/problems/${id}`).expect(200);
      expectError(await as('petr').get(`/problems/${id}`), 404, 'NOT_FOUND');
    }
    for (const id of [onPart, onProblem]) await expectShown(id);
    await expectHidden(loose);
    expectError(await as('eva').get(`/problems/${P.textbook}`), 404, 'NOT_FOUND');
    expectError(await as('eva').patch(`/problems/${P.circleWorking}`, { lockVersion: 1, name: 'x' }), 403, 'FORBIDDEN');

    const copy = (await as('eva').post(`/problems/${P.circleWorking}/copy`).expect(201)).body;
    expect(copy.author.id).toBe(U.eva);

    await stop();
    for (const id of [P.set, P.childA, P.circleWorking]) {
      expectError(await as('eva').get(`/problems/${id}`), 404, 'NOT_FOUND');
    }
    await expectHidden(onProblem);
    await as('eva').get(`/problems/${copy.id}`).expect(200);
  });

  it('a problem taken out of a shared worksheet is no longer shared; neither is anything of a deleted one', async () => {
    const p = await createProblem(ctx().api, 'jan');
    const image = await attachTo(p.id);
    const add = async () => {
      const { lockVersion } = (await as('jan').get(`/worksheets/${JANS_EMPTY}`).expect(200)).body;
      const res = await as('jan').post(`/worksheets/${JANS_EMPTY}/items`, { problemId: p.id, lockVersion }).expect(200);
      return res.body.lockVersion as number;
    };
    await shareWithEva('WORKSHEET', JANS_EMPTY);
    await expectHidden(image);

    const lockVersion = await add();
    await expectShown(image);
    await as('jan')
      .delete(`/worksheets/${JANS_EMPTY}/items/${p.id}`)
      .set('If-Match', `"${lockVersion}"`)
      .expect(200);
    await expectHidden(image);
    expectError(await as('eva').get(`/problems/${p.id}`), 404, 'NOT_FOUND');

    await add();
    await as('eva').get(`/problems/${p.id}`).expect(200);
    await as('jan').delete(`/worksheets/${JANS_EMPTY}`).expect(204);
    await expectHidden(image);
    expectError(await as('eva').get(`/problems/${p.id}`), 404, 'NOT_FOUND');
  });

  it('a shared image is asked for again each time; your own is cached', async () => {
    const p = await createProblem(ctx().api, 'jan');
    const image = await attachTo(p.id);
    await shareWithEva('PROBLEM', p.id);
    const res = await load('eva', image).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    await load('eva', image).set('If-None-Match', res.headers.etag).expect(304);
    expect((await load('jan', image)).headers['cache-control']).toContain('immutable');
  });
});
