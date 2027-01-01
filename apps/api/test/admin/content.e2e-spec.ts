import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encodeId } from '../../src/common/utils/ids.js';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders } from '../support/auth.js';
import { expectError, ids } from '../support/expect.js';
import { buildSet, createProblem, createPublished, getProblem, publish } from '../support/factory.js';
import { seed } from '../support/seed.js';

// Block, unblock and remove public content (D-65). The working row and other teachers' copies are never touched.
const LICENSE = { licenseId: seed.licenses.cc0 };
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const reason = { reason: 'Chyba v zadání.' };

describe('admin content moderation', () => {
  const ctx = useTestApp();
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'moderation-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });
  const admin = () => ctx().api.as('admin');
  const jan = () => ctx().api.as('jan');
  const petr = () => ctx().api.as('petr');

  const publicIds = async (who: 'jan' | 'petr') =>
    ids((await ctx().api.as(who).get('/problems?scope=public&limit=100').expect(200)).body.items);

  /** Jan's published worksheet with one problem. */
  async function publishedWorksheet() {
    const p = await createProblem(ctx().api, 'jan');
    const ws = (await jan().post('/worksheets', { name: 'Veřejný' }).expect(201)).body;
    await jan().post(`/worksheets/${ws.id}/items`, { lockVersion: 1, problemId: p.id }).expect(200);
    const pub = await publish(ctx().api, 'jan', `/worksheets/${ws.id}`, LICENSE);
    const problem = await getProblem(ctx().api, 'jan', p.id);
    return { publicId: pub.publication.publicId as string, problemPublicId: problem.publication.publicId as string };
  }

  it('block: hidden from others, the author cannot publish it again, a copy stays; unblock restores it', async () => {
    const p = await createPublished(ctx().api, 'jan', seed.licenses.cc0);
    const id = p.publication.publicId;
    const copy = (await petr().post(`/problems/${id}/copy`).expect(201)).body;

    const blocked = await admin().post(`/admin/content/problems/${id}/block`, reason).expect(200);
    expect(blocked.body).toMatchObject({ id, status: 'BLOCKED', targetType: 'PROBLEM' });
    expectError(await petr().get(`/problems/${id}`), 404, 'NOT_FOUND');
    expect(await publicIds('petr')).not.toContain(id);
    await petr().get(`/problems/${copy.id}`).expect(200);
    expect((await jan().get(`/problems/${p.id}`).expect(200)).body.publication.status).toBe('BLOCKED');
    expectError(await jan().post(`/problems/${p.id}/publish`, LICENSE), 403, 'FORBIDDEN');
    await admin().get(`/problems/${id}`).expect(200); // the admin still sees what they blocked
    expectError(await admin().post(`/admin/content/problems/${id}/block`, reason), 409, 'ALREADY_BLOCKED');
    expectError(await admin().post(`/admin/content/problems/${id}/remove`, reason), 409, 'ALREADY_BLOCKED');

    expect((await admin().post(`/admin/content/problems/${id}/unblock`).expect(200)).body.status).toBe('PUBLISHED');
    await petr().get(`/problems/${id}`).expect(200);
    expectError(await admin().post(`/admin/content/problems/${id}/unblock`), 409, 'NOT_BLOCKED');
  });

  it('unblocking what its author had withdrawn leaves it withdrawn', async () => {
    const p = await createPublished(ctx().api, 'jan', seed.licenses.cc0);
    await jan().post(`/problems/${p.id}/withdraw`).expect(200);
    const url = `/admin/content/problems/${p.publication.publicId}`;
    await admin().post(`${url}/block`, reason).expect(200);
    expect((await admin().post(`${url}/unblock`).expect(200)).body.status).toBe('WITHDRAWN');
  });

  it('a blocked problem disappears from a public worksheet, and is back after the unblock', async () => {
    const { publicId, problemPublicId } = await publishedWorksheet();
    const items = async () => (await petr().get(`/worksheets/${publicId}`).expect(200)).body.items;
    expect(await items()).toHaveLength(1);
    await admin().post(`/admin/content/problems/${problemPublicId}/block`, reason).expect(200);
    expect(await items()).toHaveLength(0);
    await admin().post(`/admin/content/problems/${problemPublicId}/unblock`).expect(200);
    expect(await items()).toHaveLength(1);
  });

  it('copying a public worksheet leaves out its blocked problem', async () => {
    const { publicId, problemPublicId } = await publishedWorksheet();
    await admin().post(`/admin/content/problems/${problemPublicId}/block`, reason).expect(200);
    const before = await ctx().store.countRecords('problems');
    expect((await petr().post(`/worksheets/${publicId}/copy`).expect(201)).body.items).toEqual([]);
    expect(await ctx().store.countRecords('problems')).toBe(before);
    await admin().post(`/admin/content/problems/${problemPublicId}/unblock`).expect(200);
    expect((await petr().post(`/worksheets/${publicId}/copy`).expect(201)).body.items).toHaveLength(1);
  });

  it('remove: hidden and off public worksheets; the author keeps it and may publish it again', async () => {
    const { store } = ctx();
    const { publicId, problemPublicId } = await publishedWorksheet();
    const res = await admin().post(`/admin/content/problems/${problemPublicId}/remove`, reason).expect(200);
    expect(res.body.status).toBe('WITHDRAWN');
    await store.expectRecord('problems', problemPublicId, { publishStatus: 'WITHDRAWN', deletedAt: null });
    expect(await store.worksheetItems(publicId)).toEqual([]);
    await store.expectRecord('worksheets', publicId, { version: 2 });
    expect(await publicIds('petr')).not.toContain(problemPublicId);
    const log = (await admin().get(`/admin/moderation-log?targetType=PROBLEM&targetId=${problemPublicId}`)).body;
    expect(log.items).toMatchObject([{ action: 'WITHDRAWN', reason: reason.reason }]);
  });

  it('a set: its parts follow it; a part alone → 409 IS_SET_CHILD', async () => {
    const { store, api } = ctx();
    const { set } = await buildSet(api, 'jan', 2);
    const id = (await publish(api, 'jan', `/problems/${set.id}`, LICENSE)).publication.publicId;
    const [part] = await store.children(id);
    await admin().post(`/admin/content/problems/${id}/block`, reason).expect(200);
    expect((await store.children(id)).map((c) => c.publishStatus)).toEqual(['BLOCKED', 'BLOCKED']);
    expectError(await admin().post(`/admin/content/problems/${encodeId(part.id)}/block`, reason), 409, 'IS_SET_CHILD');
  });

  it('a worksheet: block and unblock', async () => {
    const { publicId } = await publishedWorksheet();
    await admin().post(`/admin/content/worksheets/${publicId}/block`, reason).expect(200);
    expectError(await petr().get(`/worksheets/${publicId}`), 404, 'NOT_FOUND');
    await admin().post(`/admin/content/worksheets/${publicId}/unblock`).expect(200);
    await petr().get(`/worksheets/${publicId}`).expect(200);
  });

  it('an image: blocked → its bytes are 404; removed → off the public problem, the working one keeps it', async () => {
    const { api, store } = ctx();
    const img = (
      await api
        .raw()
        .post(`${API_PREFIX}/assets`)
        .set(authHeaders('jan'))
        .field('name', 'obrázek')
        .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
        .expect(201)
    ).body;
    const p = await createProblem(api, 'jan');
    await jan().post(`/problems/${p.id}/attachments`, { lockVersion: p.lockVersion, assetId: img.id }).expect(200);
    const publicProblem = (await publish(api, 'jan', `/problems/${p.id}`, LICENSE)).publication.publicId;
    const publicImage = encodeId((await store.attachments(publicProblem))[0].assetId);
    const bytes = () => api.raw().get(`${API_PREFIX}/assets/${publicImage}/content`).set(authHeaders('petr'));

    await bytes().expect(200);
    await admin().post(`/admin/content/assets/${publicImage}/block`, reason).expect(200);
    await bytes().expect(404);
    await admin().post(`/admin/content/assets/${publicImage}/unblock`).expect(200);
    await bytes().expect(200);

    await admin().post(`/admin/content/assets/${publicImage}/remove`, reason).expect(200);
    await bytes().expect(404);
    expect(await store.attachments(publicProblem)).toEqual([]);
    expect(await store.attachments(p.id)).toHaveLength(1);
  });

  it('a private item → 404, an unknown type → 400, no reason → 400', async () => {
    const p = await createProblem(ctx().api, 'jan');
    expectError(await admin().post(`/admin/content/problems/${p.id}/block`, reason), 404, 'NOT_FOUND');
    expectError(await admin().get(`/problems/${p.id}`), 404, 'NOT_FOUND');
    expectError(await admin().get('/admin/content/tags'), 400, 'VALIDATION_FAILED');
    expectError(
      await admin().post(`/admin/content/problems/${seed.problems.circle}/block`, {}),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('the list: public copies only, filtered by status', async () => {
    const p = await createPublished(ctx().api, 'jan', seed.licenses.cc0);
    const id = p.publication.publicId;
    await admin().post(`/admin/content/problems/${id}/block`, reason).expect(200);
    const list = async (q: string) =>
      ids((await admin().get(`/admin/content/problems?limit=100${q}`).expect(200)).body.items);
    expect(await list('')).toContain(id);
    expect(await list('')).not.toContain(p.id);
    expect(await list('&status=BLOCKED')).toContain(id);
    expect(await list('&status=PUBLISHED')).not.toContain(id);
    await admin().get('/admin/content/assets').expect(200);
    await admin().get('/admin/content/worksheets').expect(200);
  });
});
