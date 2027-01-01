import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { expectError } from '../support/expect.js';
import { buildSet, createProblem, getProblem } from '../support/factory.js';
import { malformedIds, seed, unknownId } from '../support/seed.js';

// updateProblemAttachment — PATCH /problems/{id}/attachments/{assetId}: move (afterId) and/or resize (placement, size).
// removeProblemAttachment — DELETE, the lock in If-Match: unlinks the image, which stays in the library.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('managing the images of a problem', () => {
  const ctx = useTestApp();
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'manage-attachments-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(): Promise<string> {
    const res = await ctx()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders('eva'))
      .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    return res.body.id;
  }
  /** Attaches `count` new images to Eva's problem, in order; returns their ids and the problem's lockVersion. */
  async function withImages(problemId: string, count: number) {
    let { lockVersion } = await getProblem(ctx().api, 'eva', problemId);
    const images: string[] = [];
    for (let i = 0; i < count; i++) {
      const assetId = await upload();
      const res = await ctx().api.as('eva').post(`/problems/${problemId}/attachments`, { lockVersion, assetId }).expect(200);
      lockVersion = res.body.lockVersion;
      images.push(assetId);
    }
    return { id: problemId, images, lockVersion };
  }
  const newProblem = async (count: number) => withImages((await createProblem(ctx().api, 'eva')).id, count);
  const patch = (who: Login, problemId: string, assetId: string, body: object) =>
    ctx().api.as(who).patch(`/problems/${problemId}/attachments/${assetId}`, body);
  const remove = (who: Login, problemId: string, assetId: string, lockVersion: number | null) =>
    ctx()
      .api.withHeaders({ ...authHeaders(who), ...(lockVersion !== null && { 'If-Match': `"${lockVersion}"` }) })
      .delete(`/problems/${problemId}/attachments/${assetId}`);
  const assetIds = (problem: { attachments: { asset: { id: string } }[] }) =>
    problem.attachments.map((a) => a.asset.id);

  describe('updateProblemAttachment', () => {
    it('resizes without moving; what is not sent stays', async () => {
      const { id, images, lockVersion } = await newProblem(2);
      const res = await patch('eva', id, images[0], { lockVersion, size: 'L' }).expect(200);
      expect(assetIds(res.body)).toEqual(images);
      expect(res.body.attachments[0]).toMatchObject({ size: 'L', placement: 'BELOW' });
      expect(res.body.attachments[1]).toMatchObject({ size: 'M', placement: 'BELOW' });
      expect(res.body.lockVersion).toBe(lockVersion + 1);

      const next = await patch('eva', id, images[0], { lockVersion: lockVersion + 1, placement: 'RIGHT' }).expect(200);
      expect(next.body.attachments[0]).toMatchObject({ size: 'L', placement: 'RIGHT' });
    });

    it('moves: null = first, an image = right after it; a move keeps the size, and both can change at once', async () => {
      const { id, images, lockVersion } = await newProblem(3);
      const [a, b, c] = images;
      const first = await patch('eva', id, c, { lockVersion, afterId: null, size: 'S' }).expect(200);
      expect(assetIds(first.body)).toEqual([c, a, b]);
      expect(first.body.attachments[0]).toMatchObject({ size: 'S' });
      const last = await patch('eva', id, c, { lockVersion: lockVersion + 1, afterId: b }).expect(200);
      expect(assetIds(last.body)).toEqual([a, b, c]);
      expect(last.body.attachments[2]).toMatchObject({ size: 'S' });
      expect(assetIds(await getProblem(ctx().api, 'eva', id))).toEqual([a, b, c]);
    });

    it('refuses: nothing to change, after itself or an unknown image → 400; stale lock → 409', async () => {
      const { id, images, lockVersion } = await newProblem(2);
      for (const body of [{}, { afterId: images[0] }, { afterId: unknownId }, { size: 'XL' }]) {
        expectError(await patch('eva', id, images[0], { lockVersion, ...body }), 400, 'VALIDATION_FAILED');
      }
      expectError(await patch('eva', id, images[0], { lockVersion: 1, size: 'L' }), 409, 'LOCK_MISMATCH');
      const after = await getProblem(ctx().api, 'eva', id);
      expect(assetIds(after)).toEqual(images);
      expect(after.lockVersion).toBe(lockVersion);
    });
  });

  describe('removeProblemAttachment', () => {
    it('unlinks the image and keeps the order of the rest; it stays in the library and can be attached again', async () => {
      const { api, store } = ctx();
      const { id, images, lockVersion } = await newProblem(3);
      const [a, b, c] = images;
      const res = await remove('eva', id, b, lockVersion).expect(200);
      expect(assetIds(res.body)).toEqual([a, c]);
      expect(res.body.lockVersion).toBe(lockVersion + 1);
      expect(await store.attachments(id)).toHaveLength(2);
      await api.as('eva').get(`/assets/${b}`).expect(200);
      const again = await api
        .as('eva')
        .post(`/problems/${id}/attachments`, { lockVersion: lockVersion + 1, assetId: b })
        .expect(200);
      expect(assetIds(again.body)).toEqual([a, c, b]);
    });

    it('other problems with the same image keep it', async () => {
      const { api } = ctx();
      const { id, images, lockVersion } = await newProblem(1);
      const other = await createProblem(api, 'eva');
      await api.as('eva').post(`/problems/${other.id}/attachments`, { lockVersion: 1, assetId: images[0] }).expect(200);
      await remove('eva', id, images[0], lockVersion).expect(200);
      expect(assetIds(await getProblem(api, 'eva', other.id))).toEqual(images);
    });

    it('stale lock → 412, no If-Match → 400; nothing changes', async () => {
      const { id, images } = await newProblem(1);
      expectError(await remove('eva', id, images[0], 1), 412, 'LOCK_MISMATCH');
      expectError(await remove('eva', id, images[0], null), 400, 'VALIDATION_FAILED');
      expect(assetIds(await getProblem(ctx().api, 'eva', id))).toEqual(images);
    });

    it('two removals at once with the same lock: exactly one wins', async () => {
      const { id, images, lockVersion } = await newProblem(2);
      const res = await Promise.all(images.map((img) => remove('eva', id, img, lockVersion)));
      expect(res.map((r) => r.status).sort()).toEqual([200, 412]);
      expect(await ctx().store.attachments(id)).toHaveLength(1);
    });
  });

  it('on a set child: the set’s version goes up with every change, its lockVersion does not', async () => {
    const { api } = ctx();
    const { set, children } = await buildSet(api, 'eva', 1);
    const { id, images, lockVersion } = await withImages(children[0], 1);
    const before = await getProblem(api, 'eva', set.id);
    await patch('eva', id, images[0], { lockVersion, size: 'S' }).expect(200);
    await remove('eva', id, images[0], lockVersion + 1).expect(200);
    const after = await getProblem(api, 'eva', set.id);
    expect(after).toMatchObject({ version: before.version + 2, lockVersion: before.lockVersion });
    expect(after.children[0].attachments).toEqual([]);
  });

  it('who and what: not attached → 404, foreign private problem → 404, public copy → 403, no login → 401', async () => {
    const { id, images, lockVersion } = await newProblem(1);
    const body = { lockVersion, size: 'S' };
    for (const assetId of [await upload(), unknownId, encodeURIComponent(malformedIds[0])]) {
      expectError(await patch('eva', id, assetId, body), 404, 'NOT_FOUND');
      expectError(await remove('eva', id, assetId, lockVersion), 404, 'NOT_FOUND');
    }
    for (const [who, problem, status, code] of [
      ['jan', id, 404, 'NOT_FOUND'],
      ['eva', seed.problems.pythagoras, 403, 'FORBIDDEN'],
      ['none', id, 401, 'UNAUTHENTICATED'],
    ] as const) {
      expectError(await patch(who, problem, images[0], body), status, code);
      expectError(await remove(who, problem, images[0], lockVersion), status, code);
    }
  });
});
