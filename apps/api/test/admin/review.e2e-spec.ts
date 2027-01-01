import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encodeId } from '../../src/common/utils/ids.js';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders } from '../support/auth.js';
import { expectError, ids } from '../support/expect.js';
import { approveAll, createProblem, getProblem } from '../support/factory.js';
import { seed, unknownId } from '../support/seed.js';

// Review before publishing (D-64). Eva is VERIFIED, so what she publishes waits for an admin.
const LICENSE = { licenseId: seed.licenses.cc0 };
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('publish requests', () => {
  const ctx = useTestApp();
  const eva = () => ctx().api.as('eva');
  const admin = () => ctx().api.as('admin');
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'review-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });
  // One test's leftovers must not show up in the next one's queue.
  afterEach(async () => {
    for (const r of await queue()) await eva().post(`/publish-requests/${r.id}/withdraw`).expect(204);
  });

  async function queue() {
    return (await admin().get('/admin/publish-requests?status=PENDING&limit=100').expect(200)).body.items;
  }
  /** Eva's new problem, submitted for review. */
  async function submitted() {
    const problem = await createProblem(ctx().api, 'eva');
    await eva().post(`/problems/${problem.id}/publish`, LICENSE).expect(202);
    const [request] = (await eva().get('/publish-requests').expect(200)).body.items;
    expect(request.targetId).toBe(problem.id);
    return { problem, request };
  }

  it('publish → 202, nothing public yet; the author and the admin see the request', async () => {
    const { store } = ctx();
    const p = await createProblem(ctx().api, 'eva');
    const before = await store.countRecords('problems');
    const res = await eva().post(`/problems/${p.id}/publish`, LICENSE).expect(202);
    expect(res.body).toMatchObject({ id: p.id, status: 'PRIVATE', publication: null });
    expect(await store.countRecords('problems')).toBe(before);

    const mine = (await eva().get('/publish-requests?status=PENDING').expect(200)).body.items;
    expect(mine).toMatchObject([{ targetType: 'PROBLEM', targetId: p.id, targetName: p.name, status: 'PENDING' }]);
    expect(ids(await queue())).toEqual(ids(mine));
    expect((await ctx().api.as('jan').get('/publish-requests').expect(200)).body.items).toEqual([]);
  });

  it('invalid → refused at once, no request', async () => {
    const p = await createProblem(ctx().api, 'eva');
    expectError(await eva().post(`/problems/${p.id}/publish`), 409, 'LICENSE_REQUIRED');
    expect(await queue()).toEqual([]);
  });

  it('a trusted teacher and an admin publish at once', async () => {
    for (const who of ['jan', 'admin'] as const) {
      const p = await createProblem(ctx().api, who);
      await ctx().api.as(who).post(`/problems/${p.id}/publish`, LICENSE).expect(200);
    }
    expect(await queue()).toEqual([]);
  });

  it('approve → published with the reviewer on the revision, and logged; a second decision → 409', async () => {
    const { store, api } = ctx();
    const { problem, request } = await submitted();
    const detail = (await admin().get(`/admin/publish-requests/${request.id}`).expect(200)).body;
    expect(detail).toMatchObject({ outdated: false, problem: { id: problem.id }, worksheet: null, asset: null });

    const res = await admin().post(`/admin/publish-requests/${request.id}/approve`).expect(200);
    expect(res.body).toMatchObject({ id: request.id, status: 'APPROVED' });
    const { publication } = await getProblem(api, 'eva', problem.id);
    expect(publication).toMatchObject({ status: 'PUBLISHED', version: 1 });
    await api.as('petr').get(`/problems/${publication.publicId}`).expect(200);
    expect(await store.revisions(publication.publicId)).toMatchObject([{ autoApproved: false, reviewedBy: 5 }]);
    const log = (await admin().get('/admin/moderation-log').expect(200)).body.items;
    expect(log[0]).toMatchObject({ action: 'APPROVED', targetId: problem.id, actor: { displayName: 'Správce' } });

    expectError(await admin().post(`/admin/publish-requests/${request.id}/approve`), 409, 'REQUEST_RESOLVED');
    expectError(
      await admin().post(`/admin/publish-requests/${request.id}/reject`, { reason: 'x' }),
      409,
      'REQUEST_RESOLVED',
    );
  });

  it('two admins approve at the same time → published once', async () => {
    const { store } = ctx();
    const { request } = await submitted();
    const before = await store.countRecords('problems');
    const url = `/admin/publish-requests/${request.id}/approve`;
    const res = await Promise.all([admin().post(url), ctx().api.as('superadmin').post(url)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await store.countRecords('problems')).toBe(before + 1);
  });

  it('reject → not published, the author sees the reason; a reason is required', async () => {
    const { problem, request } = await submitted();
    const url = `/admin/publish-requests/${request.id}/reject`;
    expectError(await admin().post(url, {}), 400, 'VALIDATION_FAILED');
    expectError(await admin().post(url, { reason: '  ' }), 400, 'VALIDATION_FAILED');
    await admin().post(url, { reason: 'Chybí výsledek.' }).expect(200);
    expect((await eva().get('/publish-requests?status=REJECTED').expect(200)).body.items[0]).toMatchObject({
      targetId: problem.id,
      reason: 'Chybí výsledek.',
    });
    expect((await getProblem(ctx().api, 'eva', problem.id)).publication).toBeNull();
  });

  it('changed after submitting → outdated, approve 409; publishing again replaces the request', async () => {
    const { problem, request } = await submitted();
    await eva()
      .patch(`/problems/${problem.id}`, { lockVersion: problem.lockVersion, assignment: 'Jiné zadání' })
      .expect(200);
    expect((await admin().get(`/admin/publish-requests/${request.id}`).expect(200)).body.outdated).toBe(true);
    expectError(await admin().post(`/admin/publish-requests/${request.id}/approve`), 409, 'REQUEST_OUTDATED');

    await eva().post(`/problems/${problem.id}/publish`, LICENSE).expect(202);
    const waiting = await queue();
    expect(waiting).toHaveLength(1);
    expect(waiting[0].id).not.toBe(request.id);
    await approveAll(ctx().api);
  });

  it('deleted after submitting → the request has no content and can only be rejected', async () => {
    const { problem, request } = await submitted();
    await eva().delete(`/problems/${problem.id}`).expect(204);
    const detail = (await admin().get(`/admin/publish-requests/${request.id}`).expect(200)).body;
    expect(detail).toMatchObject({ problem: null, outdated: true });
    expectError(await admin().post(`/admin/publish-requests/${request.id}/approve`), 404, 'NOT_FOUND');
  });

  it("the author takes it back; someone else's or an unknown one → 404", async () => {
    const { request } = await submitted();
    const url = `/publish-requests/${request.id}/withdraw`;
    expectError(await ctx().api.as('jan').post(url), 404, 'NOT_FOUND');
    expectError(await eva().post(`/publish-requests/${unknownId}/withdraw`), 404, 'NOT_FOUND');
    await eva().post(url).expect(204);
    expectError(await eva().post(url), 409, 'REQUEST_RESOLVED');
    expectError(await admin().post(`/admin/publish-requests/${request.id}/approve`), 409, 'REQUEST_RESOLVED');
  });

  it('no longer waiting → the admin does not see the content, which is private again', async () => {
    const takenBack = await submitted();
    await eva().post(`/publish-requests/${takenBack.request.id}/withdraw`).expect(204);
    const rejected = await submitted();
    await admin().post(`/admin/publish-requests/${rejected.request.id}/reject`, { reason: 'x' }).expect(200);
    const approved = await submitted();
    await admin().post(`/admin/publish-requests/${approved.request.id}/approve`).expect(200);
    for (const { request } of [takenBack, rejected, approved]) {
      const detail = (await admin().get(`/admin/publish-requests/${request.id}`).expect(200)).body;
      expect(detail).toMatchObject({ targetName: request.targetName, outdated: false, problem: null });
    }
  });

  it('a worksheet: approved together with its problems', async () => {
    const p = await createProblem(ctx().api, 'eva');
    const ws = (await eva().post('/worksheets', { name: 'K posouzení' }).expect(201)).body;
    await eva().post(`/worksheets/${ws.id}/items`, { lockVersion: 1, problemId: p.id }).expect(200);
    await eva().post(`/worksheets/${ws.id}/publish`, LICENSE).expect(202);
    const [request] = await queue();
    expect((await admin().get(`/admin/publish-requests/${request.id}`).expect(200)).body.worksheet.id).toBe(ws.id);
    await approveAll(ctx().api);
    const { publication } = (await eva().get(`/worksheets/${ws.id}`).expect(200)).body;
    expect(publication.status).toBe('PUBLISHED');
    const pub = (await ctx().api.as('petr').get(`/worksheets/${publication.publicId}`).expect(200)).body;
    expect(pub.items).toHaveLength(1);
  });

  it('an image: the admin sees its bytes only through its request', async () => {
    const img = (
      await ctx()
        .api.raw()
        .post(`${API_PREFIX}/assets`)
        .set(authHeaders('eva'))
        .field('name', 'obrázek')
        .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
        .expect(201)
    ).body;
    await eva().post(`/assets/${img.id}/publish`, LICENSE).expect(202);
    const [request] = await queue();
    const content = (requestId: string, assetId: string) =>
      ctx()
        .api.raw()
        .get(`${API_PREFIX}/admin/publish-requests/${requestId}/assets/${assetId}/content`)
        .set(authHeaders('admin'));
    await content(request.id, img.id).expect(200);
    await content(request.id, encodeId(9999)).expect(404);
    await ctx().api.raw().get(`${API_PREFIX}/assets/${img.id}/content`).set(authHeaders('admin')).expect(404);
    await approveAll(ctx().api);
    await content(request.id, img.id).expect(404);
    expect((await eva().get(`/assets/${img.id}`).expect(200)).body.publication.status).toBe('PUBLISHED');
  });
});
