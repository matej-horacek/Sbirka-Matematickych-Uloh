import { useTestApp } from '../support/app.js';
import { expectError } from '../support/expect.js';
import { seed } from '../support/seed.js';

// Every /admin endpoint is for ADMIN and SUPERADMIN only. Checked first, so others don't learn what exists.
const ID = seed.problems.circle;
const ROUTES = [
  ['get', '/admin/publish-requests'],
  ['get', `/admin/publish-requests/${ID}`],
  ['get', `/admin/publish-requests/${ID}/assets/${ID}/content`],
  ['post', `/admin/publish-requests/${ID}/approve`],
  ['post', `/admin/publish-requests/${ID}/reject`],
  ['get', '/admin/content/problems'],
  ['post', `/admin/content/problems/${ID}/block`],
  ['post', `/admin/content/problems/${ID}/unblock`],
  ['post', `/admin/content/problems/${ID}/remove`],
  ['get', '/admin/users'],
  ['post', `/admin/users/${ID}/ban`],
  ['post', `/admin/users/${ID}/unban`],
  ['patch', `/admin/users/${ID}/role`],
  ['get', '/admin/moderation-log'],
] as const;

describe('/admin access', () => {
  const ctx = useTestApp();

  it.each(ROUTES)('%s %s → 401 without login, 403 for a teacher', async (method, path) => {
    const { api } = ctx();
    expectError(await api.as('none')[method](path), 401, 'UNAUTHENTICATED');
    // jan is TRUSTED: the highest teacher level is still not an admin.
    expectError(await api.as('jan')[method](path), 403, 'FORBIDDEN');
  });

  it.each(['admin', 'superadmin'] as const)('%s → 200', async (who) => {
    await ctx().api.as(who).get('/admin/publish-requests').expect(200);
    await ctx().api.as(who).get('/admin/users').expect(200);
  });
});
