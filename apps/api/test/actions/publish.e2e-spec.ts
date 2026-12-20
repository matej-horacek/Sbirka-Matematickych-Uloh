import { useTestApp } from '../support/app.js';
import { expectError, ids } from '../support/expect.js';
import { buildSet, createProblem, getProblem } from '../support/factory.js';
import { auth } from '../support/auth.js';
import { malformedIds, overflowIds, seed, unknownId } from '../support/seed.js';

// publishProblem / withdrawProblem — POST /problems/{id}/publish, POST /problems/{id}/withdraw (spec 4.0.0)
// D-25/D-54: publishing makes or updates a separate PUBLIC COPY, linked to the working row; the working row stays
// PRIVATE and gets `publication`. D-60: verified and trusted publish at once (no review), registered → 403.
// D-56: a set publishes its children (each its own public copy). D-57: re-publish updates the same copy; content →
// version + 1, tags/chapters only → minor_version + 1, nothing → no-op; WITHDRAWN → PUBLISHED; BLOCKED → 403.
// Licence: needed on every problem; licenseId fills the ones without; a set licence is never changed.
// Not testable through the API: BLOCKED (moderation has no endpoint; arranged in the store). updateAvailable on
// copies (not built yet): the public copy's version is checked instead.
describe('publishProblem POST /problems/{id}/publish', () => {
  const ctx = useTestApp();
  const P = seed.problems;

  describe('first publish: a public copy (response + store)', () => {
    it.each(['jan', 'eva'] as const)(
      '%s (trusted / verified) → the working row stays PRIVATE, its public copy is PUBLISHED',
      async (who) => {
        const { api, store } = ctx();
        const p = await createProblem(api, who, { tagIds: [seed.tags.geometry] });
        const res = await api.as(who).post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.ccBy }).expect(200);
        expect(res.body).toMatchObject({
          id: p.id,
          status: 'PRIVATE',
          source: { type: 'OWN', license: { id: seed.licenses.ccBy } },
          publication: { status: 'PUBLISHED', version: 1, upToDate: true },
        });
        const publicId = res.body.publication.publicId;
        expect(publicId).not.toBe(p.id);
        // The licence is stored on the working row too (chosen once), and the copy has the same content.
        await store.expectRecord('problems', p.id, { publishStatus: 'PRIVATE', source: { licenseId: 2 } });
        await store.expectRecord('problems', publicId, {
          name: p.name,
          assignment: p.assignment,
          authorId: store.toDbId(p.author.id),
          publishStatus: 'PUBLISHED',
          version: 1,
          tagIds: [3],
          source: { originType: 'OWN', licenseId: 2 },
        });
        // D-60: one auto-approved revision with the content.
        expect(await store.revisions(publicId)).toMatchObject([
          { status: 'APPROVED', autoApproved: true, minor: false, content: { name: p.name } },
        ]);
        // Others see the public copy, never the working row.
        await api.as('petr').get(`/problems/${publicId}`).expect(200);
        expectError(await api.as('petr').get(`/problems/${p.id}`), 404, 'NOT_FOUND');
        expect(ids((await api.as('petr').get('/problems?scope=public&limit=100').expect(200)).body.items)).toContain(
          publicId,
        );
        // The author's dashboard lists the working row only (D-55).
        const mine = ids((await api.as(who).get('/problems?scope=mine&limit=100').expect(200)).body.items);
        expect(mine).toContain(p.id);
        expect(mine).not.toContain(publicId);
      },
    );

    it('registered (petr) → 403 TRUST_TOO_LOW, nothing changes', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'petr');
      const count = await store.countRecords('problems');
      expectError(
        await api.as('petr').post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.cc0 }),
        403,
        'TRUST_TOO_LOW',
      );
      await store.expectRecord('problems', p.id, { publishStatus: 'PRIVATE', source: { licenseId: null } });
      expect(await store.countRecords('problems')).toBe(count);
    });

    it('a problem that was never published shows `publication: null` to its author', async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'jan');
      expect((await getProblem(api, 'jan', p.id)).publication).toBeNull();
    });

    it('the seeded public copies: the working row shows its publication, up to date', async () => {
      const res = await getProblem(ctx().api, 'jan', P.circleWorking);
      expect(res).toMatchObject({
        status: 'PRIVATE',
        publication: { publicId: P.circle, status: 'PUBLISHED', upToDate: true },
      });
      // A public copy has no `publication` block (it is not a working row).
      expect(await getProblem(ctx().api, 'jan', P.circle)).not.toHaveProperty('publication');
    });
  });

  describe('licence', () => {
    it('no licence and no licenseId → 409 LICENSE_REQUIRED, nothing changes', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'jan');
      const count = await store.countRecords('problems');
      expectError(await api.as('jan').post(`/problems/${p.id}/publish`, {}), 409, 'LICENSE_REQUIRED');
      expectError(await api.as('jan').post(`/problems/${p.id}/publish`), 409, 'LICENSE_REQUIRED');
      await store.expectRecord('problems', p.id, { publishStatus: 'PRIVATE', source: { licenseId: null } });
      expect(await store.countRecords('problems')).toBe(count);
    });

    it('a licence that does not allow publication → 409 LICENSE_REQUIRED, nothing changes', async () => {
      const { api, store } = ctx();
      const p = await createProblem(api, 'jan');
      expectError(
        await api.as('jan').post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.allRightsReserved }),
        409,
        'LICENSE_REQUIRED',
      );
      await store.expectRecord('problems', p.id, { source: { licenseId: null } });
    });

    it('an unknown licenseId → 409 LICENSE_REQUIRED', async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'jan');
      expectError(
        await api.as('jan').post(`/problems/${p.id}/publish`, { licenseId: unknownId }),
        409,
        'LICENSE_REQUIRED',
      );
    });

    it('a problem whose existing licence does not allow publication → 409 LICENSE_REQUIRED', async () => {
      const { api, store } = ctx();
      const count = await store.countRecords('problems');
      expectError(
        await api.as('jan').post(`/problems/${P.textbook}/publish`, { licenseId: seed.licenses.ccBy }),
        409,
        'LICENSE_REQUIRED',
      );
      await store.expectRecord('problems', P.textbook, { publishStatus: 'PRIVATE', source: { licenseId: 4 } });
      expect(await store.countRecords('problems')).toBe(count);
    });

    it('an existing licence is kept; licenseId is ignored, and no body is needed', async () => {
      const { api, store } = ctx();
      // A copy of Eva's CC0 problem inherits CC0.
      const copy = (await api.as('jan').post(`/problems/${P.pythagoras}/copy`).expect(201)).body;
      const res = await api
        .as('jan')
        .post(`/problems/${copy.id}/publish`, { licenseId: seed.licenses.ccBy })
        .expect(200);
      expect(res.body.source.license).toMatchObject({ id: seed.licenses.cc0 });
      await store.expectRecord('problems', res.body.publication.publicId, { source: { licenseId: 1 } });
      const other = (await api.as('jan').post(`/problems/${P.pythagoras}/copy`).expect(201)).body;
      await api.as('jan').post(`/problems/${other.id}/publish`).expect(200);
    });

    it.skip('a licenseId that decodes beyond the safe integer range never causes a 500 [R-021]', async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'jan');
      const res = await api
        .raw()
        .post(`/api/v1/problems/${p.id}/publish`)
        .set(auth.jan)
        .send({ licenseId: overflowIds[0] });
      expect(res.status).toBeLessThan(500);
    });
  });

  describe('a set: every child gets its own public copy (D-56)', () => {
    const fresh = useTestApp();

    it('the public set holds the public children in the same order; licenseId goes to every problem without one', async () => {
      const { api, store } = fresh();
      const res = await api.as('jan').post(`/problems/${P.set}/publish`, { licenseId: seed.licenses.ccBy }).expect(200);
      const publicSet = res.body.publication.publicId;
      const publicChildren = await store.children(publicSet);
      expect(publicChildren.map((c) => c.name)).toEqual(['Rovnice a)', 'Rovnice b)']);
      for (const c of publicChildren) expect(c).toMatchObject({ publishStatus: 'PUBLISHED', source: { licenseId: 2 } });
      for (const id of [P.set, P.childA, P.childB]) {
        await store.expectRecord('problems', id, { publishStatus: 'PRIVATE', source: { licenseId: 2 } });
      }
      // The working set keeps its own children.
      expect((await store.children(P.set)).map((c) => c.id)).toEqual([2, 3]);
      const view = await getProblem(api, 'eva', publicSet);
      expect(view.children.map((c: { name: string }) => c.name)).toEqual(['Rovnice a)', 'Rovnice b)']);
    });

    it('a set child on its own → 409 SET_CHILD_NOT_PUBLISHABLE', async () => {
      const { api, store } = fresh();
      const copy = (await api.as('jan').post(`/problems/${P.set}/copy`).expect(201)).body;
      const child = copy.children[0].id;
      expectError(
        await api.as('jan').post(`/problems/${child}/publish`, { licenseId: seed.licenses.ccBy }),
        409,
        'SET_CHILD_NOT_PUBLISHABLE',
      );
      await store.expectRecord('problems', child, { publishStatus: 'PRIVATE' });
    });

    it('a child whose licence forbids publication → 409 LICENSE_REQUIRED naming it; nothing is published', async () => {
      const { api, store } = fresh();
      const set = await createProblem(api, 'jan');
      const withChild = (
        await api.as('jan').post(`/problems/${set.id}/children`, { lockVersion: 1, copyFromId: P.textbook }).expect(200)
      ).body;
      const count = await store.countRecords('problems');
      const res = await api.as('jan').post(`/problems/${set.id}/publish`, { licenseId: seed.licenses.ccBy });
      expectError(res, 409, 'LICENSE_REQUIRED');
      expect(res.body.detail).toContain('Úloha z učebnice');
      expect(await store.countRecords('problems')).toBe(count);
      await store.expectRecord('problems', set.id, { source: { licenseId: null } });
      await store.expectRecord('problems', withChild.children[0].id, { publishStatus: 'PRIVATE' });
    });
  });

  describe('publish again: the same public copy (D-57)', () => {
    const fresh = useTestApp();

    async function published(who: 'jan' | 'eva' = 'jan') {
      const { api } = fresh();
      const p = await createProblem(api, who, { tagIds: [seed.tags.linear] });
      return (await api.as(who).post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.ccBy }).expect(200)).body;
    }

    it('nothing changed → a no-op: same public id, same versions, no new revision', async () => {
      const { api, store } = fresh();
      const p = await published();
      const before = structuredClone(await store.expectRecord('problems', p.publication.publicId));
      const res = await api.as('jan').post(`/problems/${p.id}/publish`).expect(200);
      expect(res.body.publication).toMatchObject({ publicId: p.publication.publicId, version: 1, upToDate: true });
      expect(await store.expectRecord('problems', p.publication.publicId)).toMatchObject({
        version: before.version,
        minorVersion: before.minorVersion,
      });
      expect(await store.revisions(p.publication.publicId)).toHaveLength(1);
    });

    it('a content change → the public copy gets it and version + 1 (copy holders get an update)', async () => {
      const { api, store } = fresh();
      const p = await published();
      const copy = (await api.as('eva').post(`/problems/${p.publication.publicId}/copy`).expect(201)).body;
      await api
        .as('jan')
        .patch(`/problems/${p.id}`, { lockVersion: p.lockVersion, assignment: 'Nové zadání' })
        .expect(200);
      expect((await getProblem(api, 'jan', p.id)).publication.upToDate).toBe(false);

      const res = await api.as('jan').post(`/problems/${p.id}/publish`).expect(200);
      expect(res.body.publication).toMatchObject({ publicId: p.publication.publicId, version: 2, upToDate: true });
      await store.expectRecord('problems', p.publication.publicId, { assignment: 'Nové zadání', version: 2 });
      expect((await store.revisions(p.publication.publicId)).at(-1)).toMatchObject({ minor: false });
      // Eva's copy took version 1 of the public copy: the original is now newer (what updateAvailable computes).
      await store.expectRecord('problems', copy.id, {
        originalProblemId: store.toDbId(p.publication.publicId),
        originalProblemVersion: 1,
      });
    });

    it('only tags changed → minor_version + 1, version stays (D-15)', async () => {
      const { api, store } = fresh();
      const p = await published();
      await api
        .as('jan')
        .patch(`/problems/${p.id}`, { lockVersion: p.lockVersion, tagIds: [seed.tags.linear, seed.tags.geometry] })
        .expect(200);
      await api.as('jan').post(`/problems/${p.id}/publish`).expect(200);
      await store.expectRecord('problems', p.publication.publicId, { version: 1, minorVersion: 1, tagIds: [3, 1] });
      expect((await store.revisions(p.publication.publicId)).at(-1)).toMatchObject({ minor: true });
    });

    it('a child edited in a published set → the public child and the public set get version + 1', async () => {
      const { api, store } = fresh();
      const { set, children } = await buildSet(api, 'jan', 2);
      const pub = (
        await api.as('jan').post(`/problems/${set.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200)
      ).body;
      const publicSet = pub.publication.publicId;
      const [publicA, publicB] = await store.children(publicSet);
      await api.as('jan').patch(`/problems/${children[0]}`, { lockVersion: 1, name: 'Upraveno' }).expect(200);
      await api.as('jan').post(`/problems/${set.id}/publish`).expect(200);
      await store.expectRecord('problems', publicA.id, { name: 'Upraveno', version: 2 });
      await store.expectRecord('problems', publicB.id, { version: 1 });
      await store.expectRecord('problems', publicSet, { version: 2 });
      expect((await store.children(publicSet)).map((c) => c.id)).toEqual([publicA.id, publicB.id]);
    });

    it('BLOCKED public copy → 403 FORBIDDEN, nothing changes', async () => {
      const { api, store } = fresh();
      const p = await published();
      await store.setPublishStatus('problems', p.publication.publicId, 'BLOCKED'); // moderation has no endpoint yet
      await api.as('jan').patch(`/problems/${p.id}`, { lockVersion: p.lockVersion, name: 'Pokus' }).expect(200);
      expectError(await api.as('jan').post(`/problems/${p.id}/publish`), 403, 'FORBIDDEN');
      await store.expectRecord('problems', p.publication.publicId, { name: p.name, publishStatus: 'BLOCKED' });
    });

    it('publishing the public copy itself → 403 FORBIDDEN (publish the working row)', async () => {
      const { api } = fresh();
      expectError(await api.as('jan').post(`/problems/${P.circle}/publish`), 403, 'FORBIDDEN');
    });
  });

  describe('auth and ownership', () => {
    it('401 UNAUTHENTICATED without a token', async () => {
      expectError(
        await ctx().api.post(`/problems/${P.evaPrivate}/publish`, { licenseId: seed.licenses.cc0 }),
        401,
        'UNAUTHENTICATED',
      );
    });

    it('403 FORBIDDEN for another teacher’s public copy', async () => {
      expectError(await ctx().api.as('jan').post(`/problems/${P.pythagoras}/publish`), 403, 'FORBIDDEN');
    });

    it('404 NOT_FOUND for another teacher’s working row; nothing changes', async () => {
      const { api, store } = ctx();
      expectError(
        await api.as('jan').post(`/problems/${P.evaPrivate}/publish`, { licenseId: seed.licenses.cc0 }),
        404,
        'NOT_FOUND',
      );
      await store.expectRecord('problems', P.evaPrivate, { publishStatus: 'PRIVATE' });
    });

    it('404 for an unknown or malformed id', async () => {
      const { api } = ctx();
      expectError(await api.as('jan').post(`/problems/${unknownId}/publish`), 404, 'NOT_FOUND');
      for (const bad of malformedIds)
        expectError(await api.as('jan').post(`/problems/${encodeURIComponent(bad)}/publish`), 404, 'NOT_FOUND');
    });
  });
});

describe('withdrawProblem POST /problems/{id}/withdraw', () => {
  const ctx = useTestApp();
  const P = seed.problems;

  it('the public copy becomes WITHDRAWN and leaves the catalogue; publishing again brings back the same copy', async () => {
    const { api, store } = ctx();
    const res = await api.as('jan').post(`/problems/${P.circleWorking}/withdraw`).expect(200);
    expect(res.body).toMatchObject({ status: 'PRIVATE', publication: { publicId: P.circle, status: 'WITHDRAWN' } });
    await store.expectRecord('problems', P.circle, { publishStatus: 'WITHDRAWN', deletedAt: null });
    expect(ids((await api.as('eva').get('/problems?scope=public').expect(200)).body.items)).not.toContain(P.circle);
    // Again → 200, no change.
    await api.as('jan').post(`/problems/${P.circleWorking}/withdraw`).expect(200);

    const again = await api.as('jan').post(`/problems/${P.circleWorking}/publish`).expect(200);
    expect(again.body.publication).toMatchObject({ publicId: P.circle, status: 'PUBLISHED' });
    await store.expectRecord('problems', P.circle, { publishStatus: 'PUBLISHED' });
  });

  it('a set: its public children are withdrawn with it', async () => {
    const { api, store } = ctx();
    const { set } = await buildSet(api, 'eva', 2);
    const pub = (await api.as('eva').post(`/problems/${set.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(200))
      .body;
    await api.as('eva').post(`/problems/${set.id}/withdraw`).expect(200);
    const publicSet = pub.publication.publicId;
    await store.expectRecord('problems', publicSet, { publishStatus: 'WITHDRAWN' });
    for (const c of await store.children(publicSet)) expect(c.publishStatus).toBe('WITHDRAWN');
  });

  it('never published → 409 NOT_PUBLISHED', async () => {
    const { api } = ctx();
    const p = await createProblem(api, 'jan');
    expectError(await api.as('jan').post(`/problems/${p.id}/withdraw`), 409, 'NOT_PUBLISHED');
  });

  it('a set child → 409 IS_SET_CHILD', async () => {
    expectError(await ctx().api.as('jan').post(`/problems/${P.childA}/withdraw`), 409, 'IS_SET_CHILD');
  });

  it('BLOCKED → 403 FORBIDDEN, stays BLOCKED', async () => {
    const { api, store } = ctx();
    await store.setPublishStatus('problems', P.pythagoras, 'BLOCKED'); // moderation has no endpoint yet
    expectError(await api.as('eva').post(`/problems/${P.pythagorasWorking}/withdraw`), 403, 'FORBIDDEN');
    await store.expectRecord('problems', P.pythagoras, { publishStatus: 'BLOCKED' });
  });

  it('another teacher: 403 on the public copy, 404 on the working row', async () => {
    const { api } = ctx();
    expectError(await api.as('eva').post(`/problems/${P.circle}/withdraw`), 403, 'FORBIDDEN');
    expectError(await api.as('eva').post(`/problems/${P.circleWorking}/withdraw`), 404, 'NOT_FOUND');
  });
});
