import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { API_PREFIX } from '../support/api.js';
import { useTestApp, type TestContext } from '../support/app.js';
import { authHeaders, type Login } from '../support/auth.js';
import { contract } from '../support/contract.js';
import { expectError, ids } from '../support/expect.js';
import { malformedIds, unknownId } from '../support/seed.js';

// Images: uploadAsset POST /assets, listAssets GET /assets, getAsset GET /assets/{id},
// updateAsset PATCH /assets/{id}, deleteAsset DELETE /assets/{id}, getAssetContent GET /assets/{id}/content.
// Spec: any logged-in teacher uploads into their own library; everything else is uploader-only, 404 otherwise.
// Type is read from the bytes (PNG, JPEG, WebP, GIF), size limit from STORAGE_MAX_FILE_BYTES.
// Every upload is re-encoded to remove hidden data (clean-image.ts; its own tests are in clean-image.spec.ts).
// deleteAsset is a plain soft delete for now: removing the image from problems and worksheets comes with attachments.
// Not tested here: the orphan-file cleanup when the DB insert fails
// (no way to make the insert fail through the API).

// The size limit is read when the controller file loads, so it has to be set before any import runs.
const MAX_BYTES = 4096;
vi.hoisted(() => {
  process.env.STORAGE_MAX_FILE_BYTES = '4096';
});

// --- test files: real images, because the server decodes them; bytes after the end of a PNG are ignored ---
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
let counter = 0;
const unique = () => Buffer.from(`#${++counter}`);
const png = (size?: number) => {
  const b = Buffer.concat([PNG_1X1, unique()]);
  return size === undefined ? b : Buffer.concat([b, Buffer.alloc(size - b.length)]);
};
const square = () => sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } });
const jpeg = () => square().jpeg().toBuffer();
const webp = () => square().webp().toBuffer();
const gif = () => square().gif().toBuffer();
const svg = () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('Assets (images)', () => {
  // Uploads go to a throwaway folder, not apps/api/storage. Registered before useTestApp(), so it runs
  // first: the storage disk reads STORAGE_ROOT while the app is built.
  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'assets-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  const ctx = useTestApp();

  /** The files on the disk, as "assets/<uuid>.<ext>". */
  const storedFiles = async () =>
    (await readdir(path.join(storageRoot, 'assets')).catch(() => [] as string[])).map((f) => `assets/${f}`);

  interface UploadOptions {
    who?: Login;
    filename?: string;
    contentType?: string;
    /** Text fields, sent in this order. */
    fields?: [string, string][];
    /** Multipart field of the file; null = send no file at all. */
    fileField?: string | null;
    /** Extra files in the same request. */
    extraFiles?: number;
    /** Which app to send to (default: the file's shared one). */
    app?: () => TestContext;
  }

  /** POST /assets as multipart (the Api client sends JSON only); the contract is checked like everywhere else. */
  function upload(file: Buffer, o: UploadOptions = {}): Promise<Response> {
    let req = (o.app ?? ctx)()
      .api.raw()
      .post(`${API_PREFIX}/assets`)
      .set(authHeaders(o.who ?? 'eva'));
    for (const [k, v] of o.fields ?? []) req = req.field(k, v);
    if (o.fileField !== null) {
      req = req.attach(o.fileField ?? 'file', file, {
        filename: o.filename ?? 'triangle.png',
        contentType: o.contentType ?? 'image/png',
      });
    }
    for (let i = 0; i < (o.extraFiles ?? 0); i++)
      req = req.attach('file', png(), { filename: `extra-${i}.png`, contentType: 'image/png' });
    return req.expect((res) => contract().assertResponse('post', '/assets', res)) as unknown as Promise<Response>;
  }

  /** Uploads a PNG and returns the created asset. */
  async function uploaded(o: UploadOptions = {}) {
    const res = await upload(png(), o);
    expect(res.status).toBe(201);
    return res.body as { id: string; name: string; contentUrl: string };
  }

  /** GET /assets/{id}/content with optional extra headers; binary body as a Buffer. */
  function content(id: string, o: { who?: Login; query?: string; headers?: Record<string, string> } = {}) {
    const p = `/assets/${id}/content${o.query ?? ''}`;
    return ctx()
      .api.raw()
      .get(API_PREFIX + p)
      .set({ ...authHeaders(o.who ?? 'eva'), ...o.headers })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          // Images stay bytes; errors (problem+json) are parsed so expectError and the contract can read them.
          const isJson = /json/.test(String(res.headers['content-type'] ?? ''));
          cb(null, isJson ? JSON.parse(raw.toString('utf8')) : raw);
        });
      })
      .expect((res) => contract().assertResponse('get', p, res));
  }

  describe('uploadAsset POST /assets', () => {
    describe('happy path (response + disk)', () => {
      it('201: stores the image and returns the details of the stored file', async () => {
        const file = png();
        const before = await storedFiles();
        const res = await upload(file);
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
          name: 'triangle',
          mimeType: 'image/png',
          contentUrl: `/api/v1/assets/${res.body.id}/content`,
        });
        expect(Date.parse(res.body.createdAt)).not.toBeNaN();

        const added = (await storedFiles()).filter((f) => !before.includes(f));
        expect(added).toHaveLength(1);
        expect(added[0]).toMatch(/^assets\/[0-9a-f-]{36}\.png$/);
        const stored = await readFile(path.join(storageRoot, added[0]));
        expect(res.body.sizeBytes).toBe(stored.length);
        expect(await sharp(stored).raw().toBuffer()).toEqual(await sharp(file).raw().toBuffer()); // same pixels
      });

      it('the stored file has no EXIF', async () => {
        const photo = await square().withExif({ IFD0: { Copyright: 'secret' } }).jpeg().toBuffer();
        expect((await sharp(photo).metadata()).exif).toBeDefined();
        const { id } = (await upload(photo)).body;
        const served = (await content(id).expect(200)).body as Buffer;
        expect((await sharp(served).metadata()).exif).toBeUndefined();
        expect(served.includes('secret')).toBe(false);
      });

      it.each([
        ['JPEG', jpeg, 'image/jpeg', 'jpg'],
        ['WebP', webp, 'image/webp', 'webp'],
        ['GIF', gif, 'image/gif', 'gif'],
      ])('accepts %s; the type and extension come from the bytes', async (_, make, mimeType, ext) => {
        const before = await storedFiles();
        const res = await upload(await make(), { filename: 'photo.png', contentType: 'image/png' });
        expect(res.status).toBe(201);
        expect(res.body.mimeType).toBe(mimeType);
        const added = (await storedFiles()).filter((f) => !before.includes(f));
        expect(added[0]).toMatch(new RegExp(`\\.${ext}$`));
      });

      it('trusts the bytes, not the declared Content-Type: a PNG sent as text/plain is a PNG', async () => {
        const res = await upload(png(), { contentType: 'text/plain' });
        expect(res.status).toBe(201);
        expect(res.body.mimeType).toBe('image/png');
      });

      it('accepts a file of exactly the size limit', async () => {
        const res = await upload(png(MAX_BYTES));
        expect(res.status).toBe(201);
      });
    });

    describe('name', () => {
      it.each([
        ['triangle.png', 'triangle'],
        ['úloha trojúhelník.png', 'úloha trojúhelník'], // UTF-8 filename, not garbled as latin1
        ['archive.tar.png', 'archive.tar'], // only the last extension goes
        ['  spaced .png', 'spaced'],
        ['.png', 'image'], // nothing left after the extension
        ['noext', 'noext'],
      ])('missing name: from the filename "%s" → "%s"', async (filename, name) => {
        expect((await uploaded({ filename })).name).toBe(name);
      });

      it('the filename default is cut to 200 characters', async () => {
        const a = await uploaded({ filename: `${'x'.repeat(250)}.png` });
        expect(a.name).toBe('x'.repeat(200));
      });

      it('an explicit name wins over the filename, trimmed', async () => {
        const a = await uploaded({ fields: [['name', '  Right triangle  ']] });
        expect(a.name).toBe('Right triangle');
      });

      it('a name of exactly 200 characters is accepted', async () => {
        expect((await uploaded({ fields: [['name', 'n'.repeat(200)]] })).name).toBe('n'.repeat(200));
      });

      it.each([
        ['empty', ''],
        ['only spaces', '   '],
        ['201 characters', 'n'.repeat(201)],
      ])('400 VALIDATION_FAILED for a name that is %s; nothing stored', async (_, name) => {
        const before = await storedFiles();
        expectError(await upload(png(), { fields: [['name', name]] }), 400, 'VALIDATION_FAILED');
        expect(await storedFiles()).toEqual(before);
      });
    });

    describe('400 VALIDATION_FAILED for a malformed request; nothing stored', () => {
      it.each<[string, Buffer, UploadOptions]>([
        ['no file', png(), { fileField: null }],
        ['the file in another field than `file`', png(), { fileField: 'image' }],
        ['two files', png(), { extraFiles: 1 }],
        ['a text field other than `name`', png(), { fields: [['title', 'x']] }],
        ['two text fields', png(), { fields: [['name', 'a'], ['name', 'b']] }],
      ])('%s', async (_, file, o) => {
        const before = await storedFiles();
        expectError(await upload(file, o), 400, 'VALIDATION_FAILED');
        expect(await storedFiles()).toEqual(before);
      });

      it('an empty file (no bytes to read a type from) is not stored', async () => {
        const before = await storedFiles();
        const res = await upload(Buffer.alloc(0));
        expect([400, 415]).toContain(res.status);
        expect(await storedFiles()).toEqual(before);
      });
    });

    describe('415 UNSUPPORTED_MEDIA_TYPE; nothing stored', () => {
      it.each([
        ['a damaged PNG (cut in half)', PNG_1X1.subarray(0, 40), 'image/png'],
        ['only the first bytes of a GIF', Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]), 'image/gif'],
        ['an SVG (can carry script)', svg(), 'image/svg+xml'],
        ['plain text named .png and declared image/png', Buffer.from('not an image at all'), 'image/png'],
      ])('%s', async (_, file, contentType) => {
        const before = await storedFiles();
        expectError(await upload(file, { contentType }), 415, 'UNSUPPORTED_MEDIA_TYPE');
        expect(await storedFiles()).toEqual(before);
      });
    });

    it('413 FILE_TOO_LARGE one byte over the limit; nothing stored', async () => {
      const before = await storedFiles();
      expectError(await upload(png(MAX_BYTES + 1)), 413, 'FILE_TOO_LARGE');
      expect(await storedFiles()).toEqual(before);
    });

    it('401 UNAUTHENTICATED without a token; nothing stored', async () => {
      const before = await storedFiles();
      expectError(await upload(png(), { who: 'none' }), 401, 'UNAUTHENTICATED');
      expect(await storedFiles()).toEqual(before);
    });

    it('403 without the CSRF header; nothing stored', async () => {
      const before = await storedFiles();
      const res = await ctx()
        .api.raw()
        .post(`${API_PREFIX}/assets`)
        .set('Cookie', authHeaders('eva').Cookie)
        .attach('file', png(), { filename: 'a.png', contentType: 'image/png' });
      expect(res.status).toBe(403);
      expect(await storedFiles()).toEqual(before);
    });
  });

  describe('listAssets GET /assets', () => {
    // A fresh app: the list must contain exactly what these tests upload.
    const fresh = useTestApp();

    it('your own images only, newest first, with paging meta', async () => {
      const { api } = fresh();
      const up = async (name: string, who: Login = 'petr') =>
        (await uploaded({ app: fresh, who, fields: [['name', name]] })).id;

      const first = await up('first');
      const second = await up('second');
      const third = await up('third');
      await up('someone else’s', 'jan');

      const all = await api.as('petr').get('/assets').expect(200);
      expect(ids(all.body.items)).toEqual([third, second, first]);
      expect(all.body.meta).toEqual({ page: 1, limit: 20, total: 3 });

      const page2 = await api.as('petr').get('/assets?page=2&limit=2').expect(200);
      expect(ids(page2.body.items)).toEqual([first]);
      expect(page2.body.meta).toEqual({ page: 2, limit: 2, total: 3 });

      const beyond = await api.as('petr').get('/assets?page=5&limit=2').expect(200);
      expect(beyond.body).toEqual({ items: [], meta: { page: 5, limit: 2, total: 3 } });

      const jan = await api.as('jan').get('/assets').expect(200);
      expect(jan.body.items.map((a: { name: string }) => a.name)).toEqual(['someone else’s']);
    });

    it('an empty library is an empty page', async () => {
      const res = await fresh().api.as('eva').get('/assets').expect(200);
      expect(res.body).toEqual({ items: [], meta: { page: 1, limit: 20, total: 0 } });
    });

    it.each(['page=0', 'limit=0', 'limit=101', 'page=abc'])(
      '400 VALIDATION_FAILED for ?%s',
      async (q) => {
        expectError(await fresh().api.as('eva').get(`/assets?${q}`), 400, 'VALIDATION_FAILED');
      },
    );

    it('401 UNAUTHENTICATED without a token', async () => {
      expectError(await fresh().api.get('/assets'), 401, 'UNAUTHENTICATED');
    });
  });

  describe('getAsset GET /assets/{id}', () => {
    it('returns the same details as the upload', async () => {
      const { api } = ctx();
      const a = await uploaded({ fields: [['name', 'detail']] });
      const res = await api.as('eva').get(`/assets/${a.id}`).expect(200);
      expect(res.body).toEqual(a);
    });

    it('404 NOT_FOUND for another teacher’s image (existence not revealed)', async () => {
      const a = await uploaded({ who: 'eva' });
      expectError(await ctx().api.as('jan').get(`/assets/${a.id}`), 404, 'NOT_FOUND');
    });

    it('404 for an unknown id', async () => {
      expectError(await ctx().api.as('eva').get(`/assets/${unknownId}`), 404, 'NOT_FOUND');
    });

    it.each(malformedIds)('404 (never 500) for the malformed id "%s"', async (bad) => {
      expectError(await ctx().api.as('eva').get(`/assets/${encodeURIComponent(bad)}`), 404, 'NOT_FOUND');
    });

    it('401 UNAUTHENTICATED without a token', async () => {
      const a = await uploaded();
      expectError(await ctx().api.get(`/assets/${a.id}`), 401, 'UNAUTHENTICATED');
    });
  });

  describe('updateAsset PATCH /assets/{id}', () => {
    it('renames (trimmed); the new name shows in detail and list', async () => {
      const { api } = ctx();
      const a = await uploaded({ fields: [['name', 'old']] });
      const res = await api.as('eva').patch(`/assets/${a.id}`, { name: '  Right triangle ' }).expect(200);
      expect(res.body).toEqual({ ...a, name: 'Right triangle' });
      expect((await api.as('eva').get(`/assets/${a.id}`).expect(200)).body.name).toBe('Right triangle');
      const list = await api.as('eva').get('/assets?limit=100').expect(200);
      expect(list.body.items.find((i: { id: string }) => i.id === a.id).name).toBe('Right triangle');
    });

    it('does not touch the file: same content, same ETag', async () => {
      const a = await uploaded();
      const before = await content(a.id).expect(200);
      await ctx().api.as('eva').patch(`/assets/${a.id}`, { name: 'renamed' }).expect(200);
      const after = await content(a.id).expect(200);
      expect(after.headers.etag).toBe(before.headers.etag);
      expect(after.body).toEqual(before.body);
    });

    it.each<[string, object]>([
      ['an empty name', { name: '' }],
      ['a blank name', { name: '   ' }],
      ['a 201-character name', { name: 'n'.repeat(201) }],
      ['no name', {}],
      ['a non-string name', { name: 42 }],
      ['another field', { name: 'ok', mimeType: 'image/gif' }],
    ])('400 VALIDATION_FAILED for %s; the name stays', async (_, body) => {
      const { api } = ctx();
      const a = await uploaded({ fields: [['name', 'keep me']] });
      expectError(await api.as('eva').patch(`/assets/${a.id}`, body), 400, 'VALIDATION_FAILED');
      expect((await api.as('eva').get(`/assets/${a.id}`).expect(200)).body.name).toBe('keep me');
    });

    it('404 NOT_FOUND for another teacher’s image; the name stays', async () => {
      const { api } = ctx();
      const a = await uploaded({ who: 'eva', fields: [['name', 'eva’s']] });
      expectError(await api.as('jan').patch(`/assets/${a.id}`, { name: 'stolen' }), 404, 'NOT_FOUND');
      expect((await api.as('eva').get(`/assets/${a.id}`).expect(200)).body.name).toBe('eva’s');
    });

    it('404 for an unknown id', async () => {
      expectError(await ctx().api.as('eva').patch(`/assets/${unknownId}`, { name: 'x' }), 404, 'NOT_FOUND');
    });

    it('401 UNAUTHENTICATED without a token', async () => {
      const a = await uploaded();
      expectError(await ctx().api.patch(`/assets/${a.id}`, { name: 'x' }), 401, 'UNAUTHENTICATED');
    });
  });

  describe('deleteAsset DELETE /assets/{id}', () => {
    it('204: the image leaves detail, content and the list; the file stays on the disk', async () => {
      const { api } = ctx();
      const a = await uploaded();
      const files = await storedFiles();
      const res = await api.as('eva').delete(`/assets/${a.id}`).expect(204);
      expect(res.text).toBe('');
      expectError(await api.as('eva').get(`/assets/${a.id}`), 404, 'NOT_FOUND');
      expectError(await content(a.id), 404, 'NOT_FOUND');
      const list = await api.as('eva').get('/assets?limit=100').expect(200);
      expect(ids(list.body.items)).not.toContain(a.id);
      expect(await storedFiles()).toEqual(files);
    });

    it('404 NOT_FOUND the second time (already deleted)', async () => {
      const { api } = ctx();
      const a = await uploaded();
      await api.as('eva').delete(`/assets/${a.id}`).expect(204);
      expectError(await api.as('eva').delete(`/assets/${a.id}`), 404, 'NOT_FOUND');
    });

    it('404 NOT_FOUND for another teacher’s image; the image stays', async () => {
      const { api } = ctx();
      const a = await uploaded({ who: 'eva' });
      expectError(await api.as('jan').delete(`/assets/${a.id}`), 404, 'NOT_FOUND');
      await api.as('eva').get(`/assets/${a.id}`).expect(200);
    });

    it('404 for an unknown id', async () => {
      expectError(await ctx().api.as('eva').delete(`/assets/${unknownId}`), 404, 'NOT_FOUND');
    });

    it.each(malformedIds)('404 (never 500) for the malformed id "%s"', async (bad) => {
      expectError(await ctx().api.as('eva').delete(`/assets/${encodeURIComponent(bad)}`), 404, 'NOT_FOUND');
    });

    it('401 UNAUTHENTICATED without a token; the image stays', async () => {
      const { api } = ctx();
      const a = await uploaded();
      expectError(await api.delete(`/assets/${a.id}`), 401, 'UNAUTHENTICATED');
      await api.as('eva').get(`/assets/${a.id}`).expect(200);
    });
  });

  describe('getAssetContent GET /assets/{id}/content', () => {
    it('200: the stored bytes, with type, length, ETag, caching and nosniff headers', async () => {
      const before = await storedFiles();
      const a = (await upload(png())).body;
      const [key] = (await storedFiles()).filter((f) => !before.includes(f));
      const file = await readFile(path.join(storageRoot, key));
      const res = await content(a.id).expect(200);
      expect(res.body).toEqual(file);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['content-length']).toBe(String(file.length));
      expect(res.headers.etag).toBe(`"${sha256(file)}"`);
      expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-disposition']).toBe(`inline; filename="${a.id}.png"`);
    });

    it('the contentUrl from the upload works as is', async () => {
      const a = await uploaded();
      const res = await ctx()
        .api.raw()
        .get(a.contentUrl)
        .set(authHeaders('eva'));
      expect(res.status).toBe(200);
    });

    it('the stored type, not the uploaded name: a JPEG uploaded as .png is served as image/jpeg', async () => {
      const a = (await upload(await jpeg(), { filename: 'photo.png' })).body;
      const res = await content(a.id).expect(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['content-disposition']).toBe(`inline; filename="${a.id}.jpg"`);
    });

    it.each([
      ['?download=true', 'attachment'],
      ['?download=false', 'inline'],
    ])('%s → Content-Disposition %s', async (query, disposition) => {
      const a = await uploaded();
      const res = await content(a.id, { query }).expect(200);
      expect(res.headers['content-disposition']).toBe(`${disposition}; filename="${a.id}.png"`);
    });

    // The server answers 400, but openapi.yaml does not declare a 400 on getAssetContent yet: unskip once it does.
    it.skip('400 VALIDATION_FAILED for ?download=yes [spec: 400 missing on getAssetContent]', async () => {
      const a = await uploaded();
      expectError(await content(a.id, { query: '?download=yes' }), 400, 'VALIDATION_FAILED');
    });

    describe('If-None-Match', () => {
      it.each([
        ['the ETag', (e: string) => e],
        ['the weak form W/"…"', (e: string) => `W/${e}`],
        ['a list containing it', (e: string) => `"other", ${e}`],
        ['*', () => '*'],
      ])('304 with no body for %s; ETag and Cache-Control still sent', async (_, header) => {
        const a = await uploaded();
        const { etag } = (await content(a.id).expect(200)).headers;
        const res = await content(a.id, { headers: { 'If-None-Match': header(etag) } }).expect(304);
        expect(res.body.length).toBe(0);
        expect(res.headers.etag).toBe(etag);
        expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
      });

      it('200 with the file for a different ETag', async () => {
        const a = await uploaded();
        await content(a.id, { headers: { 'If-None-Match': '"not-the-etag"' } }).expect(200);
      });

      it('another teacher gets 404 even with the right ETag (access before the cache check)', async () => {
        const a = await uploaded({ who: 'eva' });
        const { etag } = (await content(a.id).expect(200)).headers;
        expectError(await content(a.id, { who: 'jan', headers: { 'If-None-Match': etag } }), 404, 'NOT_FOUND');
      });
    });

    it('404 NOT_FOUND for another teacher’s image', async () => {
      const a = await uploaded({ who: 'eva' });
      expectError(await content(a.id, { who: 'jan' }), 404, 'NOT_FOUND');
    });

    it('404 for an unknown id', async () => {
      expectError(await content(unknownId), 404, 'NOT_FOUND');
    });

    it.each(malformedIds)('404 (never 500) for the malformed id "%s"', async (bad) => {
      expectError(await content(encodeURIComponent(bad)), 404, 'NOT_FOUND');
    });

    it('404 (never 500) when the record exists but its file is gone from the disk', async () => {
      const before = await storedFiles();
      const a = await uploaded();
      const [file] = (await storedFiles()).filter((f) => !before.includes(f));
      await rm(path.join(storageRoot, file));
      expectError(await content(a.id), 404, 'NOT_FOUND');
    });

    it('401 UNAUTHENTICATED without a token', async () => {
      const a = await uploaded();
      expectError(await content(a.id, { who: 'none' }), 401, 'UNAUTHENTICATED');
    });
  });
});
