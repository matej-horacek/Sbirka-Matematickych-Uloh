import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API_PREFIX } from '../support/api.js';
import { useTestApp } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { expectError } from '../support/expect.js';
import { createProblem, getProblem, publish } from '../support/factory.js';
import { seed, unknownId } from '../support/seed.js';

// Images in the text (D-68): `![alt](img:<assetId>)` in the assignment or result.
const LICENSE = { licenseId: seed.licenses.cc0 };
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const img = (id: string) => `![obr|60%](img:${id})`;
/** The one image id in a text. */
const idIn = (text: string) => /img:(\w+)/.exec(text)![1];

describe('images in the text of a problem', () => {
  const ctx = useTestApp();
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'inline-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(who: Login = 'jan'): Promise<string> {
    const res = await ctx()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders(who))
      .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
      .expect(201);
    return res.body.id;
  }
  const bytes = (who: Login, id: string) =>
    ctx().api.raw().get(`${API_PREFIX}/assets/${id}/content`).set(authHeaders(who));
  const shown = (p: { attachments: { asset: { id: string }; placement: string }[] }) =>
    p.attachments.map((a) => [a.asset.id, a.placement]);
  const library = async (who: 'petr') => (await ctx().api.as(who).get('/assets').expect(200)).body.meta.total;

  describe('saving', () => {
    it('links the images of the assignment and the result; an edit follows the text', async () => {
      const { api } = ctx();
      const [a, b, c] = [await upload(), await upload(), await upload()];
      const p = await createProblem(api, 'jan', { assignment: `Viz ${img(a)}`, result: img(b) });
      expect(shown(p)).toEqual([
        [a, 'INLINE'],
        [b, 'INLINE'],
      ]);
      const res = await api
        .as('jan')
        .patch(`/problems/${p.id}`, { lockVersion: p.lockVersion, assignment: `Viz ${img(c)}` })
        .expect(200);
      expect(shown(res.body)).toEqual([
        [b, 'INLINE'],
        [c, 'INLINE'],
      ]);
    });

    it.each([
      ['another website', 'https://example.test/a.png'],
      ['an unfinished upload', 'img:temp_1'],
      ['an unknown image', `img:${unknownId}`],
    ])('%s → 400, nothing is saved', async (_, src) => {
      const { api, store } = ctx();
      const before = await store.countRecords('problems');
      const body = { name: 'x', assignment: `![x](${src})` };
      expectError(await api.as('jan').post('/problems', body), 400, 'VALIDATION_FAILED');
      expect(await store.countRecords('problems')).toBe(before);
    });

    it("someone else's image → 400, also in an edit, which changes nothing", async () => {
      const { api, store } = ctx();
      const foreign = await upload('petr');
      const p = await createProblem(api, 'jan');
      expectError(
        await api.as('jan').patch(`/problems/${p.id}`, { lockVersion: p.lockVersion, result: img(foreign) }),
        400,
        'VALIDATION_FAILED',
      );
      await store.expectRecord('problems', p.id, { lockVersion: p.lockVersion, result: null });
    });

    it('control characters are removed; too long or nothing left → 400', async () => {
      const { api } = ctx();
      expect((await createProblem(api, 'jan', { assignment: 'a\u0000b\r\nc' })).assignment).toBe('ab\nc');
      for (const assignment of ['\u0000', 'x'.repeat(50_001)]) {
        expectError(await api.as('jan').post('/problems', { name: 'x', assignment }), 400, 'VALIDATION_FAILED');
      }
    });

    it('an image in the text cannot be moved or removed as an attachment; an attached one turns INLINE', async () => {
      const { api } = ctx();
      const [a, b] = [await upload(), await upload()];
      const p = await createProblem(api, 'jan', { assignment: img(a) });
      const url = (id: string) => `/problems/${p.id}/attachments/${id}`;
      expectError(await api.as('jan').patch(url(a), { lockVersion: 1, size: 'L' }), 400, 'VALIDATION_FAILED');
      expectError(await api.as('jan').delete(url(a)).set('If-Match', '"1"'), 400, 'VALIDATION_FAILED');

      await api.as('jan').post(`/problems/${p.id}/attachments`, { lockVersion: 1, assetId: b }).expect(200);
      const both = { lockVersion: 2, assignment: `${img(a)} ${img(b)}` };
      expect(shown((await api.as('jan').patch(`/problems/${p.id}`, both).expect(200)).body)).toEqual([
        [a, 'INLINE'],
        [b, 'BELOW'],
      ]);
      const res = await api.as('jan').delete(url(b)).set('If-Match', '"3"').expect(200);
      expect(shown(res.body)).toEqual([
        [a, 'INLINE'],
        [b, 'INLINE'],
      ]);
    });
  });

  describe('publishing', () => {
    it('the public copy shows its own public image, which others can load; publishing again changes nothing', async () => {
      const { api, store } = ctx();
      const a = await upload();
      const p = await createProblem(api, 'jan', { assignment: `Viz ${img(a)}` });
      const { publication } = await publish(api, 'jan', `/problems/${p.id}`, LICENSE);
      const pub = await getProblem(api, 'petr', publication.publicId);
      const publicImage = idIn(pub.assignment);
      expect(publicImage).not.toBe(a);
      expect(shown(pub)).toEqual([[publicImage, 'INLINE']]);
      await bytes('petr', publicImage).expect(200);
      await bytes('petr', a).expect(404);
      expect((await getProblem(api, 'jan', p.id)).assignment).toBe(`Viz ${img(a)}`);

      await publish(api, 'jan', `/problems/${p.id}`);
      await store.expectRecord('problems', publication.publicId, { version: 1, minorVersion: 0 });
    });

    it('a deleted image in the text → 409 IMAGE_NOT_AVAILABLE, nothing is published', async () => {
      const { api } = ctx();
      const a = await upload();
      const p = await createProblem(api, 'jan', { assignment: img(a) });
      await api.as('jan').delete(`/assets/${a}`).expect(204);
      expectError(await api.as('jan').post(`/problems/${p.id}/publish`, LICENSE), 409, 'IMAGE_NOT_AVAILABLE');
      expect((await getProblem(api, 'jan', p.id)).publication).toBeNull();
    });
  });

  describe('copying', () => {
    async function published() {
      const { api } = ctx();
      const [inText, below] = [await upload(), await upload()];
      const p = await createProblem(api, 'jan', { assignment: `Viz ${img(inText)}` });
      await api.as('jan').post(`/problems/${p.id}/attachments`, { lockVersion: 1, assetId: below }).expect(200);
      return (await publish(api, 'jan', `/problems/${p.id}`, LICENSE)).publication.publicId as string;
    }

    it('the copy has its own images in the text and below it, and can be saved; a second copy reuses them', async () => {
      const { api } = ctx();
      const id = await published();
      const before = await library('petr');
      const copy = (await api.as('petr').post(`/problems/${id}/copy`).expect(201)).body;
      expect(copy.attachments.map((a: { placement: string }) => a.placement)).toEqual(['INLINE', 'BELOW']);
      expect(idIn(copy.assignment)).toBe(copy.attachments[0].asset.id);
      for (const a of copy.attachments) await bytes('petr', a.asset.id).expect(200);
      expect(await library('petr')).toBe(before + 2);
      await api
        .as('petr')
        .patch(`/problems/${copy.id}`, { lockVersion: 1, assignment: `${copy.assignment}!` })
        .expect(200);

      const again = (await api.as('petr').post(`/problems/${id}/copy`).expect(201)).body;
      expect(shown(again)).toEqual(shown(copy));
      expect(await library('petr')).toBe(before + 2);
    });

    it('an image blocked by an admin is left out of the copy, also from its text', async () => {
      const { api } = ctx();
      const id = await published();
      const blocked = idIn((await getProblem(api, 'petr', id)).assignment);
      await api.as('admin').post(`/admin/content/assets/${blocked}/block`, { reason: 'x' }).expect(200);
      const copy = (await api.as('petr').post(`/problems/${id}/copy`).expect(201)).body;
      expect(copy.assignment).not.toContain('img:');
      expect(copy.attachments).toHaveLength(1);
    });

    it('a copy of your own problem uses the same images', async () => {
      const { api } = ctx();
      const a = await upload();
      const p = await createProblem(api, 'jan', { assignment: img(a) });
      const copy = (await api.as('jan').post(`/problems/${p.id}/copy`).expect(201)).body;
      expect(copy.assignment).toBe(img(a));
      expect(shown(copy)).toEqual([[a, 'INLINE']]);
    });
  });

  it('a student gets the image through the link, at the address in contentUrl', async () => {
    const { api } = ctx();
    const a = await upload();
    const p = await createProblem(api, 'jan', { assignment: img(a) });
    const ws = (await api.as('jan').post('/worksheets', { name: 'List' }).expect(201)).body;
    await api.as('jan').post(`/worksheets/${ws.id}/items`, { lockVersion: 1, problemId: p.id }).expect(200);
    const link = await api.as('jan').post('/student-links', { worksheetId: ws.id, expiresAt: null, label: null });
    expect(link.status).toBe(201);
    const [item] = (await api.raw().get(`${API_PREFIX}/shared/${link.body.code}`).expect(200)).body.worksheet.items;
    expect(shown(item)).toEqual([[a, 'INLINE']]);
    await api.raw().get(item.attachments[0].asset.contentUrl).expect(200);
  });
});
