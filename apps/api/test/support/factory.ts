import type { Api } from './api.js';
import type { Login } from './auth.js';

// Arrange helpers that go through the public API only (never the store), so they work
// unchanged against Prisma in Phase B. Each returns the response body.

let n = 0;

/** createProblem with a unique name; `fields` override the defaults. */
export async function createProblem(api: Api, who: Exclude<Login, 'none'>, fields: Record<string, unknown> = {}) {
  n += 1;
  const res = await api
    .as(who)
    .post('/problems', { name: `Úloha ${n}`, assignment: `Zadání ${n}`, ...fields })
    .expect(201);
  return res.body;
}

/** getProblem as `who` (200 expected). */
export async function getProblem(api: Api, who: Exclude<Login, 'none'>, id: string) {
  return (await api.as(who).get(`/problems/${id}`).expect(200)).body;
}

/**
 * Publishes `path` (e.g. `/problems/abc`) and returns the working item. Eva is only verified, so hers waits for
 * review (202) and the admin approves it here (D-64).
 */
export async function publish(api: Api, who: 'jan' | 'eva', path: string, body?: object) {
  const res = await api.as(who).post(`${path}/publish`, body);
  if (res.status === 200) return res.body;
  expect(res.status).toBe(202);
  await approveAll(api);
  return (await api.as(who).get(path).expect(200)).body;
}

/** The admin approves every waiting publish request. */
export async function approveAll(api: Api) {
  const queue = (await api.as('admin').get('/admin/publish-requests?status=PENDING').expect(200)).body.items;
  for (const r of queue) await api.as('admin').post(`/admin/publish-requests/${r.id}/approve`).expect(200);
}

/** A PRIVATE problem of `who`, published with the given licence: the working row, with `publication` (D-25). */
export async function createPublished(
  api: Api,
  who: 'jan' | 'eva',
  licenseId: string,
  fields: Record<string, unknown> = {},
) {
  const p = await createProblem(api, who, fields);
  return publish(api, who, `/problems/${p.id}`, { licenseId });
}

/**
 * Spec 2.0.0 way to build a set: create the parent and the children, then move the children in
 * with POST /problems/{id}/children. Needs addSetChild (R-002), so only skipped tests use it.
 */
export async function buildSet(
  api: Api,
  who: 'jan' | 'eva' | 'petr',
  childCount = 2,
  fields: Record<string, unknown> = {},
) {
  const parent = await createProblem(api, who, fields);
  let lockVersion: number = parent.lockVersion;
  let set = parent;
  const children: string[] = [];
  for (let i = 0; i < childCount; i++) {
    const child = await createProblem(api, who, { name: `Část ${i + 1}` });
    set = (await api.as(who).post(`/problems/${parent.id}/children`, { lockVersion, problemId: child.id }).expect(200))
      .body;
    lockVersion = set.lockVersion;
    children.push(child.id);
  }
  return { set, children };
}
