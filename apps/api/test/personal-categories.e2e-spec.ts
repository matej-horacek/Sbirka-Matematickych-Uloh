import { encodeId } from '../src/common/utils/ids.js';
import { useTestApp } from './support/app.js';
import { expectError } from './support/expect.js';
import { createProblem, createPublished, getProblem } from './support/factory.js';
import { seed, unknownId } from './support/seed.js';

// D-69: personal tags and chapters. Create, rename (move) and delete by the owner, and nobody else sees them.
const names = (items: { name: string }[]) => items.map((i) => i.name);

describe('Personal tags', () => {
  const ctx = useTestApp();

  it('create: trimmed, personal, in the owner’s list only, usable on a problem', async () => {
    const { api } = ctx();
    const tag = (await api.as('petr').post('/tags', { name: '  písemka 3.B ' }).expect(201)).body;
    expect(tag).toMatchObject({ name: 'písemka 3.B', scope: 'personal' });
    expect(names((await api.as('petr').get('/tags').expect(200)).body.items)).toContain('písemka 3.B');
    expect(names((await api.as('eva').get('/tags').expect(200)).body.items)).not.toContain('písemka 3.B');

    const problem = await createProblem(api, 'petr', { tagIds: [tag.id] });
    expect(problem.tags).toEqual([tag]);
    const found = (await api.as('petr').get(`/problems?scope=mine&tagId=${tag.id}`).expect(200)).body.items;
    expect(found.map((p: { id: string }) => p.id)).toEqual([problem.id]);
  });

  it('409 NAME_TAKEN ignoring case (global or own); another teacher may use the same name', async () => {
    const { api } = ctx();
    expectError(await api.as('jan').post('/tags', { name: 'LINEÁRNÍ rovnice' }), 409, 'NAME_TAKEN');
    await api.as('jan').post('/tags', { name: 'moje' }).expect(201);
    expectError(await api.as('jan').post('/tags', { name: 'Moje' }), 409, 'NAME_TAKEN');
    await api.as('eva').post('/tags', { name: 'moje' }).expect(201);
  });

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['256 characters', 'x'.repeat(256)],
  ])('400 for a name that is %s', async (_, name) => {
    expectError(await ctx().api.as('jan').post('/tags', { name }), 400, 'VALIDATION_FAILED');
  });

  it('rename: also only the letter case; the order on a problem follows the new name', async () => {
    const { api } = ctx();
    const a = (await api.as('jan').post('/tags', { name: 'aaa' }).expect(201)).body;
    const b = (await api.as('jan').post('/tags', { name: 'bbb' }).expect(201)).body;
    const p = await createProblem(api, 'jan', { tagIds: [a.id, b.id] });
    expect((await api.as('jan').patch(`/tags/${a.id}`, { name: 'AAA' }).expect(200)).body.name).toBe('AAA');
    await api.as('jan').patch(`/tags/${a.id}`, { name: 'ccc' }).expect(200);
    expect(names((await getProblem(api, 'jan', p.id)).tags)).toEqual(['bbb', 'ccc']);
    expectError(await api.as('jan').patch(`/tags/${a.id}`, { name: 'bbb' }), 409, 'NAME_TAKEN');
  });

  it('delete: gone for good, taken off problems and worksheets, versions stay', async () => {
    const { api, store } = ctx();
    const tag = (await api.as('jan').post('/tags', { name: 'ke smazání' }).expect(201)).body;
    const p = await createProblem(api, 'jan', { tagIds: [tag.id, seed.tags.linear] });
    const ws = (await api.as('jan').post('/worksheets', { name: 'List', tagIds: [tag.id] }).expect(201)).body;
    await api.as('jan').delete(`/tags/${tag.id}`).expect(204);

    const after = await getProblem(api, 'jan', p.id);
    expect(after.tags.map((t: { id: string }) => t.id)).toEqual([seed.tags.linear]);
    expect(after.lockVersion).toBe(p.lockVersion);
    expect((await api.as('jan').get(`/worksheets/${ws.id}`).expect(200)).body.tags).toEqual([]);
    await store.expectNoRecord('tags', tag.id);
    expectError(await api.as('jan').delete(`/tags/${tag.id}`), 404, 'NOT_FOUND');
  });

  it('403 on a global tag, 404 on someone else’s or an unknown one, 401 without a login', async () => {
    const { api } = ctx();
    expectError(await api.as('jan').patch(`/tags/${seed.tags.linear}`, { name: 'x' }), 403, 'FORBIDDEN');
    expectError(await api.as('jan').delete(`/tags/${seed.tags.linear}`), 403, 'FORBIDDEN');
    expectError(await api.as('eva').patch(`/tags/${seed.tags.janPersonal}`, { name: 'x' }), 404, 'NOT_FOUND');
    expectError(await api.as('eva').delete(`/tags/${seed.tags.janPersonal}`), 404, 'NOT_FOUND');
    expectError(await api.as('jan').delete(`/tags/${unknownId}`), 404, 'NOT_FOUND');
    expectError(await api.as('none').post('/tags', { name: 'x' }), 401, 'UNAUTHENTICATED');
  });
});

describe('Personal chapters', () => {
  const ctx = useTestApp();
  const create = async (who: 'jan' | 'eva', name: string, parentId?: string | null) =>
    (await ctx().api.as(who).post('/chapters', { name, parentId }).expect(201)).body;
  const list = async (who: 'jan' | 'eva') => (await ctx().api.as(who).get('/chapters').expect(200)).body.items;

  it('create: at the top or under a global or own parent; only the owner sees it', async () => {
    const top = await create('jan', 'Třída 2.A');
    expect(top).toMatchObject({ scope: 'personal', parentId: null });
    expect((await create('jan', 'Podzim', top.id)).parentId).toBe(top.id);
    expect((await create('jan', 'Pod globální', seed.chapters.equations)).parentId).toBe(seed.chapters.equations);
    expect(names(await list('eva'))).not.toContain('Třída 2.A');
  });

  it('409 NAME_TAKEN only under the same parent', async () => {
    const { api } = ctx();
    expectError(await api.as('jan').post('/chapters', { name: 'rovnice' }), 409, 'NAME_TAKEN');
    await create('jan', 'Rovnice', seed.chapters.planimetry);
  });

  it('400 for a parent that is malformed, unknown or someone else’s', async () => {
    const { api } = ctx();
    for (const parentId of ['!!!', unknownId, seed.chapters.janPersonal]) {
      expectError(await api.as('eva').post('/chapters', { name: 'x', parentId }), 400, 'VALIDATION_FAILED');
    }
  });

  it('update: rename keeps the parent, null moves to the top, a cycle is refused', async () => {
    const { api } = ctx();
    const a = await create('jan', 'A', seed.chapters.planimetry);
    const b = await create('jan', 'B', a.id);
    const c = await create('jan', 'C', b.id);
    const patch = (id: string, body: object) => api.as('jan').patch(`/chapters/${id}`, body);
    expect((await patch(a.id, { name: 'A2' }).expect(200)).body).toMatchObject({
      name: 'A2',
      parentId: seed.chapters.planimetry,
    });
    expect((await patch(a.id, { parentId: null }).expect(200)).body).toMatchObject({ name: 'A2', parentId: null });
    expectError(await patch(a.id, { parentId: a.id }), 409, 'CHAPTER_CYCLE');
    expectError(await patch(a.id, { parentId: c.id }), 409, 'CHAPTER_CYCLE');
  });

  it('delete: subchapters move up, taken off problems and worksheets', async () => {
    const { api } = ctx();
    const a = await create('jan', 'Rodič', seed.chapters.planimetry);
    const b = await create('jan', 'Dítě', a.id);
    const p = await createProblem(api, 'jan', { chapterIds: [a.id, b.id] });
    const ws = (await api.as('jan').post('/worksheets', { name: 'List', chapterIds: [a.id] }).expect(201)).body;
    await api.as('jan').delete(`/chapters/${a.id}`).expect(204);

    const after = await list('jan');
    expect(after.map((c: { id: string }) => c.id)).not.toContain(a.id);
    expect(after.find((c: { id: string }) => c.id === b.id).parentId).toBe(seed.chapters.planimetry);
    expect(names((await getProblem(api, 'jan', p.id)).chapters)).toEqual(['Dítě']);
    expect((await api.as('jan').get(`/worksheets/${ws.id}`).expect(200)).body.chapters).toEqual([]);
    expectError(await api.as('jan').delete(`/chapters/${a.id}`), 404, 'NOT_FOUND');
  });

  it('403 on a global chapter, 404 on someone else’s', async () => {
    const { api } = ctx();
    expectError(await api.as('jan').delete(`/chapters/${seed.chapters.equations}`), 403, 'FORBIDDEN');
    expectError(await api.as('jan').patch(`/chapters/${seed.chapters.equations}`, { name: 'x' }), 403, 'FORBIDDEN');
    expectError(await api.as('eva').delete(`/chapters/${seed.chapters.janPersonal}`), 404, 'NOT_FOUND');
  });
});

describe('Personal tags and chapters on published content', () => {
  const ctx = useTestApp();
  const fields = {
    tagIds: [seed.tags.linear, seed.tags.janPersonal],
    chapterIds: [seed.chapters.planimetry, seed.chapters.janPersonal],
  };
  const ids = (items: { id: string }[]) => items.map((i) => i.id).sort();

  it('a public problem: others get only the global ones (detail and list), the author all', async () => {
    const { api } = ctx();
    const publicId = (await createPublished(api, 'jan', seed.licenses.cc0, fields)).publication.publicId;
    const eva = await getProblem(api, 'eva', publicId);
    expect(ids(eva.tags)).toEqual([seed.tags.linear]);
    expect(ids(eva.chapters)).toEqual([seed.chapters.planimetry]);
    const listed = (await api.as('eva').get('/problems?scope=public&limit=100').expect(200)).body.items.find(
      (p: { id: string }) => p.id === publicId,
    );
    expect(ids(listed.tags)).toEqual([seed.tags.linear]);
    expect(ids(listed.chapters)).toEqual([seed.chapters.planimetry]);
    expect(ids((await getProblem(api, 'jan', publicId)).tags)).toEqual([...fields.tagIds].sort());
  });

  it('a public worksheet: the same', async () => {
    const { api } = ctx();
    const id = encodeId(1);
    const ws = (await api.as('jan').get(`/worksheets/${id}`).expect(200)).body;
    await api.as('jan').patch(`/worksheets/${id}`, { lockVersion: ws.lockVersion, ...fields }).expect(200);
    const res = await api.as('jan').post(`/worksheets/${id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200);
    const publicId = res.body.publication.publicId;
    const eva = (await api.as('eva').get(`/worksheets/${publicId}`).expect(200)).body;
    expect(ids(eva.tags)).toEqual([seed.tags.linear]);
    expect(ids(eva.chapters)).toEqual([seed.chapters.planimetry]);
    const jan = (await api.as('jan').get(`/worksheets/${publicId}`).expect(200)).body;
    expect(ids(jan.chapters)).toEqual([...fields.chapterIds].sort());
  });
});
