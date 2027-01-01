import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { expectError } from '../support/expect.js';
import { publish } from '../support/factory.js';
import { seed } from '../support/seed.js';

// listAssets with scope — GET /assets?scope=mine|public (spec 4.2.0), every response checked against openapi.yaml.
// scope=public is the public library: the PUBLISHED public copies of everyone. scope=mine (default) is unchanged.
// The seed has no images: Jan and Eva upload and publish their own here.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
let counter = 0;

describe('listAssets GET /assets?scope=', () => {
  const ctx = useTestApp();
  let storageRoot = '';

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
  /** Publishes the working image; returns its public copy's id. */
  async function publishImage(who: 'jan' | 'eva', id: string): Promise<string> {
    return (await publish(ctx().api, who, `/assets/${id}`, { licenseId: seed.licenses.cc0 })).publication.publicId;
  }

  // Jan: "Trojúhelník" (published) and "Náčrt" (private). Eva: "Kružnice" (published, the newest public copy).
  let jansTriangle = '';
  let jansSketch = '';
  let jansPublic = '';
  let evasPublic = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'asset-list-public-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
    jansTriangle = await upload('jan', 'Trojúhelník');
    jansSketch = await upload('jan', 'Náčrt');
    jansPublic = await publishImage('jan', jansTriangle);
    evasPublic = await publishImage('eva', await upload('eva', 'Kružnice'));
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  const ids = (body: { items: { id: string }[] }) => body.items.map((i) => i.id);

  it('scope=public: the published images of everyone, newest first, only public copies', async () => {
    const res = await ctx().api.as('petr').get('/assets?scope=public').expect(200);
    expect(ids(res.body)).toEqual([evasPublic, jansPublic]);
    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual(['Kružnice', 'Trojúhelník']);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2 });
  });

  it('scope=public includes your own public copies', async () => {
    const res = await ctx().api.as('jan').get('/assets?scope=public').expect(200);
    expect(ids(res.body)).toContain(jansPublic);
  });

  it('scope=mine and no scope: your own working images, as before (no public copies, nobody else)', async () => {
    const mine = await ctx().api.as('jan').get('/assets?scope=mine').expect(200);
    expect(ids(mine.body)).toEqual([jansSketch, jansTriangle]);
    const byDefault = await ctx().api.as('jan').get('/assets').expect(200);
    expect(byDefault.body).toEqual(mine.body);
  });

  it('pages', async () => {
    const res = await ctx().api.as('petr').get('/assets?scope=public&limit=1&page=2').expect(200);
    expect(ids(res.body)).toEqual([jansPublic]);
    expect(res.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
  });

  it('a withdrawn image leaves the public library', async () => {
    const eva = await upload('eva', 'Stažený');
    const evaPublic = await publishImage('eva', eva);
    await ctx().api.as('eva').post(`/assets/${eva}/withdraw`).expect(200);
    const res = await ctx().api.as('petr').get('/assets?scope=public').expect(200);
    expect(ids(res.body)).not.toContain(evaPublic);
  });

  it('refuses with 400: an unknown scope', async () => {
    expectError(await ctx().api.as('jan').get('/assets?scope=everyone'), 400, 'VALIDATION_FAILED');
  });

  it('without login with 401', async () => {
    await ctx().api.as('none').get('/assets?scope=public').expect(401);
  });
});
