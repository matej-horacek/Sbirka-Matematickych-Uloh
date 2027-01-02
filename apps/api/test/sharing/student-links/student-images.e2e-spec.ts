import sharp from 'sharp';
import { encodeId } from '../../../src/common/utils/ids.js';
import { API_PREFIX } from '../../support/api.js';
import { useTestApp } from '../../support/app.js';
import { authHeaders } from '../../support/auth.js';
import { expectError } from '../../support/expect.js';
import { createProblem, getProblem } from '../../support/factory.js';
import { malformedIds, seed, unknownId } from '../../support/seed.js';

// Images in the student view: GET /shared/{code} lists them, GET /shared/{code}/assets/{assetId}/content serves them.
// Seed: Jan's worksheet 1 holds the set "Řešte rovnice" (parts a) and b)), then "Obsah kruhu"; worksheet 2 is empty.
const JANS = encodeId(1);
const JANS_EMPTY = encodeId(2);

describe('images in a shared worksheet', () => {
  const ctx = useTestApp();

  let n = 0;
  /** Jan uploads an image, each of another size; `bytes` is the stored file (the server re-encodes uploads). */
  async function upload(): Promise<{ id: string; bytes: Buffer }> {
    const file = await sharp({ create: { width: ++n, height: 1, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    const res = await ctx()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders('jan'))
      .attach('file', file, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    const stored = await ctx().api.raw().get(res.body.contentUrl).set(authHeaders('jan')).expect(200);
    return { id: res.body.id, bytes: stored.body };
  }
  async function attachTo(problemId: string) {
    const img = await upload();
    const { lockVersion } = await getProblem(ctx().api, 'jan', problemId);
    await ctx().api.as('jan').post(`/problems/${problemId}/attachments`, { lockVersion, assetId: img.id }).expect(200);
    return img;
  }
  async function share(worksheetId = JANS): Promise<{ id: string; code: string }> {
    return (await ctx().api.as('jan').post('/student-links', { worksheetId, expiresAt: null }).expect(201)).body;
  }
  const open = async (code: string) => (await ctx().api.as('none').get(`/shared/${code}`).expect(200)).body.worksheet;
  /** What a student's browser does with <img src>: no cookies, no extra headers. */
  const load = (url: string, headers: Record<string, string> = {}) => ctx().api.raw().get(url).set(headers);
  const urlOf = (code: string, assetId: string) => `${API_PREFIX}/shared/${code}/assets/${assetId}/content`;

  it('a student sees the problem, the set with its parts, and every image, without a login', async () => {
    const onSet = await attachTo(seed.problems.set);
    const onPart = await attachTo(seed.problems.childA);
    const onProblem = await attachTo(seed.problems.circleWorking);
    const { code } = await share();

    const [set, problem] = (await open(code)).items;
    expect(set.children).toHaveLength(2);
    expect(set.children[1].attachments).toEqual([]);
    for (const [shown, img] of [
      [set, onSet],
      [set.children[0], onPart],
      [problem, onProblem],
    ] as const) {
      expect(shown.attachments).toEqual([
        {
          asset: { id: img.id, mimeType: 'image/png', contentUrl: urlOf(code, img.id) },
          placement: 'BELOW',
          size: 'M',
        },
      ]);
      const res = await load(shown.attachments[0].asset.contentUrl).expect(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.body.equals(img.bytes)).toBe(true);
    }
  });

  it('the browser asks again each time: 304 while the link is active, 410 once it is revoked', async () => {
    const img = await attachTo(seed.problems.set);
    const link = await share();
    const first = await load(urlOf(link.code, img.id)).expect(200);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const cached = { 'If-None-Match': first.headers.etag };
    await load(urlOf(link.code, img.id), cached).expect(304);

    await ctx().api.as('jan').delete(`/student-links/${link.id}`).expect(204);
    expectError(await load(urlOf(link.code, img.id), cached), 410, 'SHARE_EXPIRED');
  });

  it('serves only images of that worksheet: anything else in the library → 404', async () => {
    const loose = await upload();
    const elsewhere = await attachTo((await createProblem(ctx().api, 'jan')).id);
    const inOther = await attachTo(seed.problems.set); // on worksheet 1
    const { code } = await share();
    const empty = await share(JANS_EMPTY);
    for (const id of [loose.id, elsewhere.id, unknownId, encodeURIComponent(malformedIds[0])]) {
      expectError(await load(urlOf(code, id)), 404, 'NOT_FOUND');
    }
    expectError(await load(urlOf(empty.code, inOther.id)), 404, 'NOT_FOUND');
    expectError(await load(urlOf('ZZZZZZZZZZ', inOther.id)), 404, 'NOT_FOUND');
  });

  it('an image that is only in the result is not listed and not served; one in the assignment is', async () => {
    const [both, resultOnly] = [await upload(), await upload()];
    const { lockVersion } = await getProblem(ctx().api, 'jan', seed.problems.circleWorking);
    await ctx()
      .api.as('jan')
      .patch(`/problems/${seed.problems.circleWorking}`, {
        lockVersion,
        assignment: `Viz ![a](img:${both.id})`,
        result: `![a](img:${both.id}) ![b](img:${resultOnly.id})`,
      })
      .expect(200);
    const { code } = await share();
    const problem = (await open(code)).items[1];
    const listed = problem.attachments.map((a: { asset: { id: string } }) => a.asset.id);
    expect(listed).toContain(both.id);
    expect(listed).not.toContain(resultOnly.id);
    await load(urlOf(code, both.id)).expect(200);
    expectError(await load(urlOf(code, resultOnly.id)), 404, 'NOT_FOUND');
  });

  it('the link does not open the teachers’ image route', async () => {
    const img = await attachTo(seed.problems.set);
    expectError(await load(`${API_PREFIX}/assets/${img.id}/content`), 401, 'UNAUTHENTICATED');
  });

  it('an image, problem or worksheet that is deleted takes its image away', async () => {
    const { api } = ctx();
    const image = await attachTo(seed.problems.childB);
    const p = await createProblem(api, 'jan');
    const onDeletedProblem = await attachTo(p.id);
    const ws = (await api.as('jan').get(`/worksheets/${JANS_EMPTY}`).expect(200)).body;
    await api
      .as('jan')
      .post(`/worksheets/${JANS_EMPTY}/items`, { problemId: p.id, lockVersion: ws.lockVersion })
      .expect(200);
    const full = await share();
    const small = await share(JANS_EMPTY);
    await load(urlOf(full.code, image.id)).expect(200);
    await load(urlOf(small.code, onDeletedProblem.id)).expect(200);

    await api.as('jan').delete(`/assets/${image.id}`).expect(204);
    expectError(await load(urlOf(full.code, image.id)), 404, 'NOT_FOUND');
    expect((await open(full.code)).items[0].children[1].attachments).toEqual([]);

    await api.as('jan').delete(`/problems/${p.id}`).expect(204);
    expectError(await load(urlOf(small.code, onDeletedProblem.id)), 404, 'NOT_FOUND');

    await api.as('jan').delete(`/worksheets/${JANS_EMPTY}`).expect(204);
    expectError(await load(urlOf(small.code, onDeletedProblem.id)), 410, 'SHARE_EXPIRED');
  });
});
