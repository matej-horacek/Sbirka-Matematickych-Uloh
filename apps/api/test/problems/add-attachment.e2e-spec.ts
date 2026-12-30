import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { expectError } from '../support/expect.js';
import { buildSet, createProblem, getProblem } from '../support/factory.js';
import { malformedIds, seed, unknownId } from '../support/seed.js';

// addProblemAttachment — POST /problems/{id}/attachments
// The author of a working problem attaches an image from their own library. afterId: missing = end, null = first,
// an assetId = right after it. placement defaults to BELOW, size to M. Raises version and lockVersion.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('addProblemAttachment POST /problems/{id}/attachments', () => {
  const ctx = useTestApp();
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'attach-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(who: Login = 'eva'): Promise<string> {
    const res = await ctx()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders(who))
      .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    return res.body.id;
  }
  const attach = (who: Login, problemId: string, body: object) =>
    ctx().api.as(who).post(`/problems/${problemId}/attachments`, body);
  const assetIds = (problem: { attachments: { asset: { id: string } }[] }) =>
    problem.attachments.map((a) => a.asset.id);

  it('attaches with the defaults and returns the whole problem; a later GET shows the image too', async () => {
    const { api, store } = ctx();
    const p = await createProblem(api, 'eva');
    expect(p.attachments).toEqual([]);
    const img = await upload();

    const res = await attach('eva', p.id, { lockVersion: 1, assetId: img }).expect(200);

    const expected = [
      {
        asset: { id: img, mimeType: 'image/png', contentUrl: `/api/v1/assets/${img}/content` },
        placement: 'BELOW',
        size: 'M',
      },
    ];
    expect(res.body).toMatchObject({ id: p.id, lockVersion: 2, version: p.version + 1 });
    expect(res.body.attachments).toEqual(expected);
    expect((await getProblem(api, 'eva', p.id)).attachments).toEqual(expected);
    await store.expectRecord('problems', p.id, { lockVersion: 2 });
  });

  it('orders by afterId (missing = end, null = first, an image = right after it) and keeps placement and size', async () => {
    const { api } = ctx();
    const p = await createProblem(api, 'eva');
    const [a, b, c, d] = [await upload(), await upload(), await upload(), await upload()];
    await attach('eva', p.id, { lockVersion: 1, assetId: a, placement: 'RIGHT', size: 'S' }).expect(200);
    await attach('eva', p.id, { lockVersion: 2, assetId: b }).expect(200);
    await attach('eva', p.id, { lockVersion: 3, assetId: c, afterId: null }).expect(200);
    const res = await attach('eva', p.id, { lockVersion: 4, assetId: d, afterId: a }).expect(200);
    expect(assetIds(res.body)).toEqual([c, a, d, b]);
    expect(res.body.attachments[1]).toMatchObject({ placement: 'RIGHT', size: 'S' });
  });

  it('a set child gets the image through its own id; the set shows it and its version goes up', async () => {
    const { api } = ctx();
    const { set, children } = await buildSet(api, 'eva', 2);
    const child = await getProblem(api, 'eva', children[0]);
    const img = await upload();
    await attach('eva', child.id, { lockVersion: child.lockVersion, assetId: img }).expect(200);
    const after = await getProblem(api, 'eva', set.id);
    expect(after.children.map(assetIds)).toEqual([[img], []]);
    expect(after.attachments).toEqual([]);
    expect(after).toMatchObject({ version: set.version + 1, lockVersion: set.lockVersion });
  });

  it('one image can be on several problems', async () => {
    const { api } = ctx();
    const img = await upload();
    for (const p of [await createProblem(api, 'eva'), await createProblem(api, 'eva')]) {
      expect(assetIds((await attach('eva', p.id, { lockVersion: 1, assetId: img }).expect(200)).body)).toEqual([img]);
    }
  });

  it('on a published problem: only the working one changes, and it is no longer up to date', async () => {
    const { store } = ctx();
    const working = await getProblem(ctx().api, 'jan', seed.problems.circleWorking);
    const img = await upload('jan');
    const res = await attach('jan', working.id, { lockVersion: working.lockVersion, assetId: img }).expect(200);
    expect(res.body.publication.upToDate).toBe(false);
    expect(await store.attachments(seed.problems.circle)).toEqual([]);
  });

  it('an image deleted from the library is no longer shown', async () => {
    const { api } = ctx();
    const p = await createProblem(api, 'eva');
    const img = await upload();
    await attach('eva', p.id, { lockVersion: 1, assetId: img }).expect(200);
    await api.as('eva').delete(`/assets/${img}`).expect(204);
    expect((await getProblem(api, 'eva', p.id)).attachments).toEqual([]);
  });

  describe('refused, nothing changes', () => {
    it('the same image twice → 409 ALREADY_ATTACHED', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'eva');
      const img = await upload();
      await attach('eva', p.id, { lockVersion: 1, assetId: img }).expect(200);
      expectError(await attach('eva', p.id, { lockVersion: 2, assetId: img }), 409, 'ALREADY_ATTACHED');
      await store.expectRecord('problems', p.id, { lockVersion: 2 });
      expect(await store.attachments(p.id)).toHaveLength(1);
    });

    it('a stale lockVersion → 409 LOCK_MISMATCH', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'eva');
      expectError(await attach('eva', p.id, { lockVersion: 9, assetId: await upload() }), 409, 'LOCK_MISMATCH');
      expect(await store.attachments(p.id)).toEqual([]);
    });

    it('two saves at once with the same lockVersion: exactly one wins', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'eva');
      const [a, b] = [await upload(), await upload()];
      const res = await Promise.all([a, b].map((assetId) => attach('eva', p.id, { lockVersion: 1, assetId })));
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await store.attachments(p.id)).toHaveLength(1);
    });

    it('an image that is not in your library → 404: someone else’s, unknown, malformed, deleted', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'eva');
      const deleted = await upload();
      await api.as('eva').delete(`/assets/${deleted}`).expect(204);
      for (const assetId of [await upload('jan'), unknownId, malformedIds[0], deleted]) {
        expectError(await attach('eva', p.id, { lockVersion: 1, assetId }), 404, 'NOT_FOUND');
      }
      expect(await store.attachments(p.id)).toEqual([]);
    });

    it('your own public copy of an image → 404 (the library lists only working images)', async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'eva');
      const img = await upload();
      const pub = await api.as('eva').post(`/assets/${img}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
      const assetId = pub.body.publication.publicId;
      expectError(await attach('eva', p.id, { lockVersion: 1, assetId }), 404, 'NOT_FOUND');
    });

    it('afterId that is not an image of this problem → 400', async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'eva');
      const body = { lockVersion: 1, assetId: await upload(), afterId: await upload() };
      expectError(await attach('eva', p.id, body), 400, 'VALIDATION_FAILED');
    });

    it.each([
      ['no assetId', { lockVersion: 1 }],
      ['no lockVersion', { assetId: unknownId }],
      ['an unknown size', { lockVersion: 1, assetId: unknownId, size: 'XL' }],
      ['an unknown placement', { lockVersion: 1, assetId: unknownId, placement: 'LEFT' }],
    ])('%s → 400', async (_name, body) => {
      const p = await createProblem(ctx().api, 'eva');
      expectError(await attach('eva', p.id, body), 400, 'VALIDATION_FAILED');
    });

    it('a public copy → 403; someone else’s private problem → 404; not logged in → 401', async () => {
      const body = { lockVersion: 1, assetId: await upload('jan') };
      expectError(await attach('jan', seed.problems.circle, body), 403, 'FORBIDDEN');
      expectError(await attach('jan', seed.problems.evaPrivate, body), 404, 'NOT_FOUND');
      expectError(await attach('none', seed.problems.set, body), 401, 'UNAUTHENTICATED');
    });
  });
});
