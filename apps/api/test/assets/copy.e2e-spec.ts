import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { expectError } from '../support/expect.js';
import { seed, unknownId } from '../support/seed.js';

// copyAsset — POST /assets/{id}/copy (spec 4.2.0), every response checked against openapi.yaml.
// Anyone who can see the image gets their own working image that shares the stored file (D-58).
// Source as for problems: OWN → LICENSED_USE citing the uploader, licence inherited; your own copy keeps yours.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
let counter = 0;

describe('copyAsset POST /assets/{id}/copy', () => {
  const ctx = useTestApp();
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'asset-copy-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(who: Login, name: string): Promise<string> {
    const res = await ctx()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders(who))
      .field('name', name)
      .attach('file', Buffer.concat([PNG_1X1, Buffer.from(`#${++counter}`)]), {
        filename: 'a.png',
        contentType: 'image/png',
      })
      .expect(201);
    return res.body.id;
  }
  /** Jan uploads and publishes under CC BY 4.0; returns the working id and the public copy's id. */
  async function jansPublishedImage(name: string): Promise<{ working: string; publicId: string }> {
    const working = await upload('jan', name);
    const res = await ctx()
      .api.as('jan')
      .post(`/assets/${working}/publish`, { licenseId: seed.licenses.ccBy })
      .expect(200);
    return { working, publicId: res.body.publication.publicId };
  }

  it("a published image: your own new working image, same file, citing the uploader, licence kept", async () => {
    const { api, store } = ctx();
    const { publicId } = await jansPublishedImage('Trojúhelník');
    const res = await api.as('eva').post(`/assets/${publicId}/copy`).expect(201);

    expect(res.body).toMatchObject({ name: 'Trojúhelník', mimeType: 'image/png', publication: null });
    expect(res.body.id).not.toBe(publicId);
    const original = await store.expectRecord('assets', publicId, {});
    await store.expectRecord('assets', res.body.id, {
      uploadedBy: 2,
      publishStatus: 'PRIVATE',
      storageKey: original.storageKey,
      sha256: original.sha256,
      source: { originType: 'LICENSED_USE', sourceCitationText: 'Převzato od: Jan Novák', licenseId: 2 },
    });
    // The file is readable through the copy.
    await api.raw().get(`${API_PREFIX}/assets/${res.body.id}/content`).set(authHeaders('eva')).expect(200);
  });

  it('the copy is in your library, not in the public one', async () => {
    const { api } = ctx();
    const { publicId } = await jansPublishedImage('Kružnice');
    const copy = (await api.as('eva').post(`/assets/${publicId}/copy`).expect(201)).body;

    const mine = await api.as('eva').get('/assets?scope=mine').expect(200);
    expect(mine.body.items.map((i: { id: string }) => i.id)).toContain(copy.id);
    const pub = await api.as('eva').get('/assets?scope=public&limit=100').expect(200);
    expect(pub.body.items.map((i: { id: string }) => i.id)).not.toContain(copy.id);
  });

  it('your own working image: a second working image, still without a source', async () => {
    const { api, store } = ctx();
    const working = await upload('jan', 'Náčrt');
    const res = await api.as('jan').post(`/assets/${working}/copy`).expect(201);
    const original = await store.expectRecord('assets', working, {});
    await store.expectRecord('assets', res.body.id, {
      uploadedBy: 1,
      publishStatus: 'PRIVATE',
      storageKey: original.storageKey,
      source: null,
    });
  });

  it("someone else's private image, or an unknown id: 404", async () => {
    const { api } = ctx();
    const { working } = await jansPublishedImage('Soukromý originál');
    expectError(await api.as('eva').post(`/assets/${working}/copy`), 404, 'NOT_FOUND');
    expectError(await api.as('eva').post(`/assets/${unknownId}/copy`), 404, 'NOT_FOUND');
  });

  it('after the uploader withdraws it: no more copies (404), the copies already made stay', async () => {
    const { api } = ctx();
    const { working, publicId } = await jansPublishedImage('Stažený');
    const copy = (await api.as('eva').post(`/assets/${publicId}/copy`).expect(201)).body;
    await api.as('jan').post(`/assets/${working}/withdraw`).expect(200);

    expectError(await api.as('petr').post(`/assets/${publicId}/copy`), 404, 'NOT_FOUND');
    await api.as('eva').get(`/assets/${copy.id}`).expect(200);
    await api.raw().get(`${API_PREFIX}/assets/${copy.id}/content`).set(authHeaders('eva')).expect(200);
  });

  it('without login with 401', async () => {
    const { publicId } = await jansPublishedImage('Bez přihlášení');
    await ctx().api.as('none').post(`/assets/${publicId}/copy`).expect(401);
  });
});
