import { decodeId, encodeId } from '../../src/common/utils/ids.js';
import {
  WORKSHEETS_REPOSITORY,
  type WorksheetsRepository,
} from '../../src/modules/worksheets/repositories/worksheets.repository.js';
import { useTestApp } from '../support/app.js';
import { expectError, ids } from '../support/expect.js';
import { createProblem, createPublished } from '../support/factory.js';
import { seed, unknownId } from '../support/seed.js';

// Accounts: list, ban, unban, role (D-66, D-67). Each block has its own app, because bans change the seed users.
const { jan: JAN, eva: EVA, petr: PETR } = seed.users;
const ADMIN = encodeId(5);
const SUPERADMIN = encodeId(6);
const reason = { reason: 'Spam.' };

describe('admin users', () => {
  describe('list', () => {
    const ctx = useTestApp();
    it('filters by text, role and status', async () => {
      const list = async (q: string) =>
        ids((await ctx().api.as('admin').get(`/admin/users?limit=100${q}`).expect(200)).body.items);
      expect(await list('')).toEqual([JAN, EVA, PETR, encodeId(4), ADMIN, SUPERADMIN]);
      expect(await list('&q=JAN@')).toEqual([JAN]);
      expect(await list('&role=SUPERADMIN')).toEqual([SUPERADMIN]);
      expect(await list('&status=BLOCKED')).toEqual([encodeId(4)]);
    });
  });

  describe('who can manage whom', () => {
    const ctx = useTestApp();
    it.each([
      ['admin', ADMIN],
      ['admin', SUPERADMIN],
      ['superadmin', SUPERADMIN],
    ] as const)('%s cannot ban or change themselves or a superadmin (%s)', async (who, id) => {
      const as = ctx().api.as(who);
      expectError(await as.post(`/admin/users/${id}/ban`, reason), 403, 'FORBIDDEN');
      expectError(await as.post(`/admin/users/${id}/unban`), 403, 'FORBIDDEN');
      expectError(await as.patch(`/admin/users/${id}/role`, { role: 'REGISTERED_TEACHER' }), 403, 'FORBIDDEN');
    });

    it('an admin cannot make an admin or touch one; a superadmin can', async () => {
      const { api } = ctx();
      expectError(await api.as('admin').patch(`/admin/users/${PETR}/role`, { role: 'ADMIN' }), 403, 'FORBIDDEN');
      await api.as('superadmin').patch(`/admin/users/${PETR}/role`, { role: 'ADMIN' }).expect(200);
      await api.as('petr').get('/admin/users').expect(200); // applies at once
      expectError(await api.as('admin').post(`/admin/users/${PETR}/ban`, reason), 403, 'FORBIDDEN');
      await api.as('superadmin').post(`/admin/users/${PETR}/ban`, reason).expect(200);
      expectError(await api.as('petr').get('/admin/users'), 403, 'ACCOUNT_BLOCKED');
    });

    it('SUPERADMIN cannot be given → 400; an unknown user → 404', async () => {
      const as = ctx().api.as('superadmin');
      expectError(await as.patch(`/admin/users/${JAN}/role`, { role: 'SUPERADMIN' }), 400, 'VALIDATION_FAILED');
      expectError(await as.post(`/admin/users/${unknownId}/ban`, reason), 404, 'NOT_FOUND');
    });
  });

  describe('roles', () => {
    const ctx = useTestApp();
    it('verify, trust, revoke: applies from the next request and is logged', async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'petr');
      const publish = () => api.as('petr').post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.cc0 });
      const setRole = (role: string) => api.as('admin').patch(`/admin/users/${PETR}/role`, { role }).expect(200);
      expectError(await publish(), 403, 'TRUST_TOO_LOW');
      await setRole('VERIFIED_TEACHER');
      await publish().expect(202);
      await setRole('TRUSTED_TEACHER');
      await publish().expect(200);
      await setRole('TRUSTED_TEACHER'); // no change, no log entry
      await setRole('VERIFIED_TEACHER');
      const log = (await api.as('admin').get(`/admin/moderation-log?targetType=USER&targetId=${PETR}`)).body.items;
      expect(log.map((e: { action: string }) => e.action)).toEqual([
        'TRUST_REVOKED',
        'TRUST_GRANTED',
        'TEACHER_VERIFIED',
      ]);
    });
  });

  describe('ban', () => {
    const ctx = useTestApp();
    it('locks the user out and hides their content; copies stay; unban brings it back', async () => {
      const { api } = ctx();
      const jan = api.as('jan');
      const petr = api.as('petr');
      const p = await createPublished(api, 'jan', seed.licenses.cc0);
      const publicId = p.publication.publicId;
      const copy = (await petr.post(`/problems/${publicId}/copy`).expect(201)).body;
      const ws = encodeId(1);
      await jan.post('/teacher-shares', { targetType: 'WORKSHEET', targetId: ws, recipientEmail: 'petr@example.test' });
      const link = (await jan.post('/student-links', { worksheetId: ws, expiresAt: null }).expect(201)).body;

      const visible = async () => ({
        direct: (await petr.get(`/problems/${publicId}`)).status,
        listed: ids((await petr.get('/problems?scope=public&limit=100').expect(200)).body.items).includes(publicId),
        shared: (await petr.get(`/worksheets/${ws}`)).status,
        received: (await petr.get('/teacher-shares/received').expect(200)).body.items.length,
        student: (await api.as('none').get(`/shared/${link.code}`)).status,
        copyable: (await petr.post(`/problems/${publicId}/copy`)).status,
      });
      const before = { direct: 200, listed: true, shared: 200, received: 1, student: 200, copyable: 201 };
      expect(await visible()).toEqual(before);

      const res = await api.as('admin').post(`/admin/users/${JAN}/ban`, reason).expect(200);
      expect(res.body).toMatchObject({ id: JAN, status: 'BLOCKED' });
      await api.as('admin').post(`/admin/users/${JAN}/ban`, reason).expect(200); // repeating is harmless
      expectError(await jan.get('/auth/me'), 403, 'ACCOUNT_BLOCKED');
      expect(await visible()).toEqual({
        direct: 404,
        listed: false,
        shared: 404,
        received: 0,
        student: 410,
        copyable: 404,
      });
      await petr.get(`/problems/${copy.id}`).expect(200);
      await api.as('admin').get(`/problems/${publicId}`).expect(200);

      await api.as('admin').post(`/admin/users/${JAN}/unban`).expect(200);
      expect(await visible()).toEqual(before);
      await jan.get('/problems?scope=mine').expect(200);
    });

    it('a problem of a banned author that is linked, not copied, disappears from worksheets and student links', async () => {
      const { api, app } = ctx();
      const p = await createPublished(api, 'jan', seed.licenses.cc0);
      const ws = (await api.as('eva').post('/worksheets', { name: 'Cizí úloha' }).expect(201)).body;
      // The API always copies someone else's problem (D-27), so the link is made in the store.
      await app
        .get<WorksheetsRepository>(WORKSHEETS_REPOSITORY)
        .replaceItems(decodeId(ws.id)!, [decodeId(p.publication.publicId)!]);
      const link = (await api.as('eva').post('/student-links', { worksheetId: ws.id, expiresAt: null }).expect(201))
        .body;
      const counts = async () => [
        (await api.as('eva').get(`/worksheets/${ws.id}`).expect(200)).body.items.length,
        (await api.as('none').get(`/shared/${link.code}`).expect(200)).body.worksheet.items.length,
      ];
      expect(await counts()).toEqual([1, 1]);
      await api.as('admin').post(`/admin/users/${JAN}/ban`, reason).expect(200);
      expect(await counts()).toEqual([0, 0]);
      await api.as('admin').post(`/admin/users/${JAN}/unban`).expect(200);
      expect(await counts()).toEqual([1, 1]);
    });

    it("a banned author's waiting request can't be approved", async () => {
      const { api } = ctx();
      const p = await createProblem(api, 'eva');
      await api.as('eva').post(`/problems/${p.id}/publish`, { licenseId: seed.licenses.cc0 }).expect(202);
      const [request] = (await api.as('admin').get('/admin/publish-requests?status=PENDING').expect(200)).body.items;
      await api.as('admin').post(`/admin/users/${EVA}/ban`, reason).expect(200);
      expectError(await api.as('admin').post(`/admin/publish-requests/${request.id}/approve`), 403, 'FORBIDDEN');
    });
  });
});
