import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../../support/api.js';
import { useTestApp } from '../../support/app.js';
import { authHeaders, type Login } from '../../support/auth.js';
import { expectError } from '../../support/expect.js';
import { seed } from '../../support/seed.js';

// Image visibility for teacher-share recipients (plans/2026-12-13-sharing-split.md, step 5).
// A recipient can open, load and copy a shared image, but MUST NOT edit it. Image edits filter on the uploader in
// the query itself, so a recipient gets 404 there (not 403 as on problems and worksheets): it still can't change it.
// Jan uploads an image and shares it with Eva; Petr gets nothing.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('images shared with a teacher', () => {
  const ctx = useTestApp();
  const as = (who: Login) => ctx().api.as(who);
  const content = (who: Login, id: string) =>
    ctx().api.raw().get(`${API_PREFIX}/assets/${id}/content`).set(authHeaders(who));

  let storageRoot = '';
  let image = '';
  let shareId = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'asset-visibility-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
    const upload = await ctx()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders('jan'))
      .field('name', 'Trojúhelník')
      .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    image = upload.body.id;
    const share = await as('jan')
      .post('/teacher-shares', { targetType: 'ASSET', targetId: image, recipientEmail: 'eva@example.test' })
      .expect(201);
    shareId = share.body.id;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  it('the recipient opens it and loads the file; no publication block (that is for the uploader)', async () => {
    const res = await as('eva').get(`/assets/${image}`).expect(200);
    expect(res.body.name).toBe('Trojúhelník');
    expect(res.body).not.toHaveProperty('publication');
    await content('eva', image).expect(200);
  });

  it('another teacher gets 404 on both', async () => {
    expectError(await as('petr').get(`/assets/${image}`), 404, 'NOT_FOUND');
    expect((await content('petr', image)).status).toBe(404);
  });

  it('it is not in the recipient’s lists (the received list is how they find it)', async () => {
    const mine = await as('eva').get('/assets?scope=mine').expect(200);
    const pub = await as('eva').get('/assets?scope=public').expect(200);
    expect(mine.body.items.map((i: { id: string }) => i.id)).not.toContain(image);
    expect(pub.body.items.map((i: { id: string }) => i.id)).not.toContain(image);
  });

  it('the recipient copies it: their own image, citing the uploader', async () => {
    const { store } = ctx();
    const res = await as('eva').post(`/assets/${image}/copy`).expect(201);
    await store.expectRecord('assets', res.body.id, {
      uploadedBy: 2,
      publishStatus: 'PRIVATE',
      source: { originType: 'LICENSED_USE', sourceCitationText: 'Převzato od: Jan Novák' },
    });
  });

  it('the recipient MUST NOT edit it: rename and publish are 404, nothing changes', async () => {
    expectError(await as('eva').patch(`/assets/${image}`, { name: 'x' }), 404, 'NOT_FOUND');
    expectError(await as('eva').post(`/assets/${image}/publish`, { licenseId: seed.licenses.cc0 }), 404, 'NOT_FOUND');
    expect((await as('jan').get(`/assets/${image}`).expect(200)).body.name).toBe('Trojúhelník');
  });

  it('after the share is removed: 404 again, and the copy stays', async () => {
    const copy = (await as('eva').post(`/assets/${image}/copy`).expect(201)).body;
    await as('jan').delete(`/teacher-shares/${shareId}/recipients/${seed.users.eva}`).expect(204);

    expectError(await as('eva').get(`/assets/${image}`), 404, 'NOT_FOUND');
    expect((await content('eva', image)).status).toBe(404);
    await as('eva').get(`/assets/${copy.id}`).expect(200);
    await content('eva', copy.id).expect(200);
  });
});
