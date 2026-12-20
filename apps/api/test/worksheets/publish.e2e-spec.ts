import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encodeId } from '../../src/common/utils/ids.js';
import { API_PREFIX } from '../support/api.js';
import { useTestApp, type TestContext } from '../support/app.js';
import { authHeaders } from '../support/auth.js';
import { expectError, ids } from '../support/expect.js';
import { createProblem } from '../support/factory.js';
import { seed } from '../support/seed.js';

// publishWorksheet / withdrawWorksheet — POST /worksheets/{id}/publish, POST /worksheets/{id}/withdraw (spec 4.0.0)
// D-56: a worksheet publishes its problems first (with their set children and images), then its own public copy,
// whose items are the problems' public copies in the same order. All or nothing. D-59: licenseId applies to the
// worksheet and to every problem without a licence. D-62: withdrawing a worksheet leaves its problems published.
// Images are attached through the store: the attachment endpoints are not built yet (D-53).
const P = seed.problems;
/** Jan's "Lineární rovnice – opakování": items [set (1), circleWorking (8)]. */
const LINEAR = encodeId(1);
/** Jan's empty "Planimetrie – test". */
const PLANIMETRY = encodeId(2);
/** Eva's private worksheet. */
const EVA_WS = encodeId(3);

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('publishWorksheet POST /worksheets/{id}/publish', () => {
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'publish-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  /** Jan uploads an image (multipart, so not through the JSON client). */
  async function upload(app: TestContext, name: string): Promise<{ id: string }> {
    const res = await app.api
      .raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders('jan'))
      .field('name', name)
      .attach('file', Buffer.concat([PNG_1X1, Buffer.from(name)]), { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    return res.body;
  }

  describe('the whole tree', () => {
    const ctx = useTestApp();

    it('publishes the items (a new set, an existing public copy reused) and the worksheet, in order', async () => {
      const { api, store } = ctx();
      const res = await api
        .as('jan')
        .post(`/worksheets/${LINEAR}/publish`, { licenseId: seed.licenses.cc0 })
        .expect(200);
      expect(res.body).toMatchObject({
        id: LINEAR,
        status: 'PRIVATE',
        publication: { status: 'PUBLISHED', version: 1 },
      });
      const publicWs = res.body.publication.publicId;

      // The set got a public copy (with public children); "Obsah kruhu" already had one (4) and keeps it.
      const publicSet = (await api.as('jan').get(`/problems/${P.set}`).expect(200)).body.publication.publicId;
      expect(await store.worksheetItems(publicWs)).toEqual([store.toDbId(publicSet), store.toDbId(P.circle)]);
      expect(await store.children(publicSet)).toHaveLength(2);
      await store.expectRecord('worksheets', publicWs, {
        name: 'Lineární rovnice – opakování',
        publishStatus: 'PUBLISHED',
        licenseId: 1,
        tagIds: [1],
      });
      // The working worksheet keeps its working items and gets the licence (chosen once).
      expect(await store.worksheetItems(LINEAR)).toEqual([1, 8]);
      await store.expectRecord('worksheets', LINEAR, { publishStatus: 'PRIVATE', licenseId: 1 });

      // Eva sees the public worksheet with the public problems; mine/public lists split as D-55 says.
      const view = (await api.as('eva').get(`/worksheets/${publicWs}`).expect(200)).body;
      expect(view.items.map((i: { problem: { id: string } }) => i.problem.id)).toEqual([publicSet, P.circle]);
      expect(ids((await api.as('eva').get('/worksheets?scope=public').expect(200)).body.items)).toEqual([publicWs]);
      expectError(await api.as('eva').get(`/worksheets/${LINEAR}`), 404, 'NOT_FOUND');
      const mine = ids((await api.as('jan').get('/worksheets').expect(200)).body.items);
      expect(mine.sort()).toEqual([LINEAR, PLANIMETRY].sort());
    });

    it('publishing again with nothing changed is a no-op; adding an item → version + 1 and the new item published', async () => {
      const { api, store } = ctx();
      const ws = (await api.as('jan').get(`/worksheets/${LINEAR}`).expect(200)).body;
      const publicWs = ws.publication.publicId;
      await api.as('jan').post(`/worksheets/${LINEAR}/publish`).expect(200);
      await store.expectRecord('worksheets', publicWs, { version: 1 });

      const p = await createProblem(api, 'jan', { name: 'Nová úloha' });
      await api
        .as('jan')
        .post(`/worksheets/${LINEAR}/items`, { lockVersion: ws.lockVersion, problemId: p.id })
        .expect(200);
      expect((await api.as('jan').get(`/worksheets/${LINEAR}`).expect(200)).body.publication.upToDate).toBe(false);
      // The new problem has no licence yet: without licenseId the cascade is refused (409), with it the problem gets it.
      expectError(await api.as('jan').post(`/worksheets/${LINEAR}/publish`), 409, 'LICENSE_REQUIRED');
      await api.as('jan').post(`/worksheets/${LINEAR}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);

      const publicP = (await api.as('jan').get(`/problems/${p.id}`).expect(200)).body.publication.publicId;
      await store.expectRecord('worksheets', publicWs, { version: 2 });
      expect((await store.worksheetItems(publicWs)).at(-1)).toBe(store.toDbId(publicP));
      await store.expectRecord('problems', publicP, { publishStatus: 'PUBLISHED', source: { licenseId: 1 } });
    });

    it('withdraw: the worksheet leaves the catalogue, its problems stay published', async () => {
      const { api, store } = ctx();
      const res = await api.as('jan').post(`/worksheets/${LINEAR}/withdraw`).expect(200);
      expect(res.body.publication.status).toBe('WITHDRAWN');
      await store.expectRecord('worksheets', res.body.publication.publicId, { publishStatus: 'WITHDRAWN' });
      expect((await api.as('eva').get('/worksheets?scope=public').expect(200)).body.items).toEqual([]);
      await store.expectRecord('problems', P.circle, { publishStatus: 'PUBLISHED' });
    });
  });

  describe('images go with their problems (D-56, D-58)', () => {
    const ctx = useTestApp();

    it('the public problem shows a public copy of the image, sharing the stored file', async () => {
      const app = ctx();
      const { api, store } = app;
      const img = await upload(app, 'triangle');
      const p = await createProblem(api, 'jan');
      await store.attach(p.id, img.id); // no attachment endpoint yet
      const pub = (await api.as('jan').post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.ccBy }).expect(200))
        .body;

      const [attachment] = await store.attachments(pub.publication.publicId);
      expect(attachment.assetId).not.toBe(store.toDbId(img.id));
      const working = await store.expectRecord('assets', img.id, { publishStatus: 'PRIVATE', source: null });
      await store.expectRecord('assets', attachment.assetId, {
        publishStatus: 'PUBLISHED',
        storageKey: working.storageKey,
        sha256: working.sha256,
        name: 'triangle',
        // D-58: an image without a source takes the licence of the problem publishing it.
        source: { originType: 'OWN', licenseId: 2 },
      });
      // Anyone can read the public image (details and file); the working one stays the uploader's.
      const publicImg = encodeId(attachment.assetId);
      await api.as('eva').get(`/assets/${publicImg}`).expect(200);
      await api.raw().get(`${API_PREFIX}/assets/${publicImg}/content`).set(authHeaders('eva')).expect(200);
      expectError(await api.as('eva').get(`/assets/${img.id}`), 404, 'NOT_FOUND');
      // The working image shows its publication to its uploader, and is the only one in the library.
      expect((await api.as('jan').get(`/assets/${img.id}`).expect(200)).body.publication).toMatchObject({
        publicId: publicImg,
        status: 'PUBLISHED',
        upToDate: true,
      });
      expect(ids((await api.as('jan').get('/assets?limit=100').expect(200)).body.items)).toEqual([img.id]);
    });

    it('an image used by two problems is published once', async () => {
      const app = ctx();
      const { api, store } = app;
      const img = await upload(app, 'shared');
      const ws = (await api.as('jan').get(`/worksheets/${PLANIMETRY}`).expect(200)).body;
      let lockVersion = ws.lockVersion;
      const problems: string[] = [];
      for (const name of ['A', 'B']) {
        const p = await createProblem(api, 'jan', { name });
        await store.attach(p.id, img.id);
        lockVersion = (
          await api.as('jan').post(`/worksheets/${PLANIMETRY}/items`, { lockVersion, problemId: p.id }).expect(200)
        ).body.lockVersion;
        problems.push(p.id);
      }
      await api.as('jan').post(`/worksheets/${PLANIMETRY}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
      const publicIds = await Promise.all(
        problems.map(async (id) => (await api.as('jan').get(`/problems/${id}`).expect(200)).body.publication.publicId),
      );
      const [a] = await store.attachments(publicIds[0]);
      const [b] = await store.attachments(publicIds[1]);
      expect(a.assetId).toBe(b.assetId);
      expect(await store.countRecords('assets', { name: 'shared' })).toBe(2); // the working image + one public copy
    });
  });

  describe('refused: nothing is written', () => {
    const ctx = useTestApp();

    async function snapshot(store: TestContext['store']) {
      return {
        problems: await store.countRecords('problems'),
        worksheets: await store.countRecords('worksheets'),
      };
    }

    it('a problem whose licence forbids publication → 409 LICENSE_REQUIRED naming it', async () => {
      const { api, store } = ctx();
      const ws = (await api.as('jan').get(`/worksheets/${PLANIMETRY}`).expect(200)).body;
      await api
        .as('jan')
        .post(`/worksheets/${PLANIMETRY}/items`, { lockVersion: ws.lockVersion, problemId: P.textbook })
        .expect(200);
      const before = await snapshot(store);
      const res = await api.as('jan').post(`/worksheets/${PLANIMETRY}/publish`, { licenseId: seed.licenses.cc0 });
      expectError(res, 409, 'LICENSE_REQUIRED');
      expect(res.body.detail).toContain('Úloha z učebnice');
      expect(await snapshot(store)).toEqual(before);
      await store.expectRecord('worksheets', PLANIMETRY, { licenseId: null });
    });

    it('no licence → 409 LICENSE_REQUIRED', async () => {
      const { api, store } = ctx();
      const before = await snapshot(store);
      expectError(await api.as('jan').post(`/worksheets/${LINEAR}/publish`), 409, 'LICENSE_REQUIRED');
      expect(await snapshot(store)).toEqual(before);
    });

    it('a BLOCKED public copy among the items → 403 FORBIDDEN', async () => {
      const { api, store } = ctx();
      await store.setPublishStatus('problems', P.circle, 'BLOCKED'); // moderation has no endpoint yet
      const before = await snapshot(store);
      expectError(
        await api.as('jan').post(`/worksheets/${LINEAR}/publish`, { licenseId: seed.licenses.cc0 }),
        403,
        'FORBIDDEN',
      );
      expect(await snapshot(store)).toEqual(before);
      await store.setPublishStatus('problems', P.circle, 'PUBLISHED');
    });

    it('registered (petr) → 403 TRUST_TOO_LOW; another teacher → 404', async () => {
      const { api } = ctx();
      const own = (await api.as('petr').post('/worksheets', { name: 'Petrův list' }).expect(201)).body;
      expectError(
        await api.as('petr').post(`/worksheets/${own.id}/publish`, { licenseId: seed.licenses.cc0 }),
        403,
        'TRUST_TOO_LOW',
      );
      expectError(
        await api.as('jan').post(`/worksheets/${EVA_WS}/publish`, { licenseId: seed.licenses.cc0 }),
        404,
        'NOT_FOUND',
      );
    });

    it('withdraw a worksheet that was never published → 409 NOT_PUBLISHED', async () => {
      expectError(await ctx().api.as('eva').post(`/worksheets/${EVA_WS}/withdraw`), 409, 'NOT_PUBLISHED');
    });
  });
});
