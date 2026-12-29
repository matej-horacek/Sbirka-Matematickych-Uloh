import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../support/api.js';
import { useTestApp, type TestContext } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { expectError } from '../support/expect.js';
import { seed } from '../support/seed.js';

// publishAsset / withdrawAsset — POST /assets/{id}/publish, POST /assets/{id}/withdraw (spec 4.0.0)
// D-58: the public copy is a new image row that shares the stored file; only its name can change. Published on its
// own, an image needs a licence (its source's, or licenseId). The uploader only; anyone else gets 404.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
let counter = 0;

describe('publishAsset POST /assets/{id}/publish', () => {
  const ctx = useTestApp();
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'asset-publish-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(app: TestContext, who: Login = 'eva'): Promise<{ id: string; name: string }> {
    const res = await app.api
      .raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders(who))
      .field('name', `image ${++counter}`)
      .attach('file', Buffer.concat([PNG_1X1, Buffer.from(`#${counter}`)]), {
        filename: 'a.png',
        contentType: 'image/png',
      })
      .expect(201);
    expect(res.body.publication).toBeNull();
    return res.body;
  }

  it('makes a public copy that shares the file; anyone can read it, the working image stays private', async () => {
    const app = ctx();
    const { api, store } = app;
    const img = await upload(app);
    const res = await api.as('eva').post(`/assets/${img.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
    expect(res.body).toMatchObject({ id: img.id, publication: { status: 'PUBLISHED', upToDate: true } });
    const publicId = res.body.publication.publicId;
    const working = await store.expectRecord('assets', img.id, { publishStatus: 'PRIVATE' });
    await store.expectRecord('assets', publicId, {
      publishStatus: 'PUBLISHED',
      storageKey: working.storageKey,
      source: { licenseId: 1 },
    });
    await api.as('jan').get(`/assets/${publicId}`).expect(200);
    await api.raw().get(`${API_PREFIX}/assets/${publicId}/content`).set(authHeaders('jan')).expect(200);
    expectError(await api.as('jan').get(`/assets/${img.id}`), 404, 'NOT_FOUND');
  });

  it('rename the working image → not up to date; publish again → the public copy takes the name', async () => {
    const app = ctx();
    const { api, store } = app;
    const img = await upload(app);
    const pub = (await api.as('eva').post(`/assets/${img.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200))
      .body;
    const renamed = await api.as('eva').patch(`/assets/${img.id}`, { name: 'Nový název' }).expect(200);
    expect(renamed.body.publication.upToDate).toBe(false);
    await api.as('eva').post(`/assets/${img.id}/publish`).expect(200);
    await store.expectRecord('assets', pub.publication.publicId, { name: 'Nový název' });
  });

  it('withdraw → the public copy is WITHDRAWN and hidden from others; publish again restores it', async () => {
    const app = ctx();
    const { api, store } = app;
    const img = await upload(app);
    const pub = (await api.as('eva').post(`/assets/${img.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200))
      .body;
    const publicId = pub.publication.publicId;
    await api.as('eva').post(`/assets/${img.id}/withdraw`).expect(200);
    await store.expectRecord('assets', publicId, { publishStatus: 'WITHDRAWN' });
    expectError(await api.as('jan').get(`/assets/${publicId}`), 404, 'NOT_FOUND');
    await api.as('eva').post(`/assets/${img.id}/publish`).expect(200);
    await api.as('jan').get(`/assets/${publicId}`).expect(200);
  });

  it('refused: no licence 409, registered 403, someone else’s 404, public copy 403, never published 409', async () => {
    const app = ctx();
    const { api, store } = app;
    const img = await upload(app);
    const count = await store.countRecords('assets');
    expectError(await api.as('eva').post(`/assets/${img.id}/publish`), 409, 'LICENSE_REQUIRED');
    expect(await store.countRecords('assets')).toBe(count);
    expectError(await api.as('eva').post(`/assets/${img.id}/withdraw`), 409, 'NOT_PUBLISHED');
    expectError(
      await api.as('jan').post(`/assets/${img.id}/publish`, { licenseId: seed.licenses.cc0 }),
      404,
      'NOT_FOUND',
    );

    const petrs = await upload(app, 'petr');
    expectError(
      await api.as('petr').post(`/assets/${petrs.id}/publish`, { licenseId: seed.licenses.cc0 }),
      403,
      'TRUST_TOO_LOW',
    );

    const pub = (await api.as('eva').post(`/assets/${img.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200))
      .body;
    const publicId = pub.publication.publicId;
    expectError(await api.as('eva').post(`/assets/${publicId}/publish`), 403, 'FORBIDDEN');
    expectError(await api.as('eva').patch(`/assets/${publicId}`, { name: 'x' }), 403, 'FORBIDDEN');
  });
});
