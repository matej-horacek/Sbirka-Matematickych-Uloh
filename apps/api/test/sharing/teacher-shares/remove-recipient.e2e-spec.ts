import { encodeId } from '../../../src/common/utils/ids.js';
import { useTestApp } from '../../support/app.js';
import { expectError } from '../../support/expect.js';
import { seed, unknownId } from '../../support/seed.js';

// removeTeacherShareRecipient — DELETE /teacher-shares/{id}/recipients/{userId} (spec 4.2.0),
// every response checked against openapi.yaml.
// Seed: Jan owns worksheet 1. Each test shares it again (sharing is idempotent), so the order doesn't matter.
const U = seed.users;
const JANS_WS = encodeId(1);

describe('removeTeacherShareRecipient DELETE /teacher-shares/{id}/recipients/{userId}', () => {
  const ctx = useTestApp();
  const jan = () => ctx().api.as('jan');

  /** Jan shares worksheet 1 with Eva and Petr. Returns the share id. */
  const shareWithBoth = async (): Promise<string> => {
    const body = { targetType: 'WORKSHEET', targetId: JANS_WS };
    const res = await jan().post('/teacher-shares', { ...body, recipientEmail: 'eva@example.test' }).expect(201);
    await jan().post('/teacher-shares', { ...body, recipientEmail: 'petr@example.test' }).expect(201);
    return res.body.id;
  };
  const receivedBy = async (who: 'eva' | 'petr') =>
    (await ctx().api.as(who).get('/teacher-shares/received').expect(200)).body.items;

  it('the owner removes one teacher: they lose it at once, the other keeps it', async () => {
    const shareId = await shareWithBoth();
    await jan().delete(`/teacher-shares/${shareId}/recipients/${U.eva}`).expect(204);

    expect(await receivedBy('eva')).toEqual([]);
    expect(await receivedBy('petr')).toHaveLength(1);
    const mine = await jan().get(`/teacher-shares?targetType=WORKSHEET&targetId=${JANS_WS}`).expect(200);
    expect(mine.body.items.map((i: { recipient: { id: string } }) => i.recipient.id)).toEqual([U.petr]);
  });

  it('again for the same teacher: 404 (no longer a recipient)', async () => {
    const shareId = await shareWithBoth();
    await jan().delete(`/teacher-shares/${shareId}/recipients/${U.eva}`).expect(204);
    expectError(await jan().delete(`/teacher-shares/${shareId}/recipients/${U.eva}`), 404, 'NOT_FOUND');
  });

  it('sharing again afterwards works: the same share, a new time', async () => {
    const shareId = await shareWithBoth();
    const before = (await receivedBy('eva'))[0];
    await jan().delete(`/teacher-shares/${shareId}/recipients/${U.eva}`).expect(204);

    const again = await jan()
      .post('/teacher-shares', { targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'eva@example.test' })
      .expect(201);
    expect(again.body.id).toBe(shareId);
    expect(Date.parse(again.body.sharedAt)).toBeGreaterThanOrEqual(Date.parse(before.sharedAt));
    expect(await receivedBy('eva')).toHaveLength(1);
  });

  it('removing the last recipient deletes the share: sharing again starts a new one', async () => {
    const shareId = await shareWithBoth();
    await jan().delete(`/teacher-shares/${shareId}/recipients/${U.eva}`).expect(204);
    await jan().delete(`/teacher-shares/${shareId}/recipients/${U.petr}`).expect(204);

    const mine = await jan().get(`/teacher-shares?targetType=WORKSHEET&targetId=${JANS_WS}`).expect(200);
    expect(mine.body.items).toEqual([]);
    const again = await jan()
      .post('/teacher-shares', { targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'eva@example.test' })
      .expect(201);
    expect(again.body.id).not.toBe(shareId);
  });

  it("someone else's share: 404, and nothing changes", async () => {
    const shareId = await shareWithBoth();
    // Eva is a recipient, not the owner: she can't remove Petr (nor herself through this endpoint).
    expectError(await ctx().api.as('eva').delete(`/teacher-shares/${shareId}/recipients/${U.petr}`), 404, 'NOT_FOUND');
    expectError(await ctx().api.as('eva').delete(`/teacher-shares/${shareId}/recipients/${U.eva}`), 404, 'NOT_FOUND');
    expect(await receivedBy('petr')).toHaveLength(1);
    expect(await receivedBy('eva')).toHaveLength(1);
  });

  it('404: an unknown or malformed share id, a teacher who never was a recipient', async () => {
    const shareId = await shareWithBoth();
    expectError(await jan().delete(`/teacher-shares/${unknownId}/recipients/${U.eva}`), 404, 'NOT_FOUND');
    expectError(await jan().delete(`/teacher-shares/!!!/recipients/${U.eva}`), 404, 'NOT_FOUND');
    expectError(await jan().delete(`/teacher-shares/${shareId}/recipients/${U.jan}`), 404, 'NOT_FOUND');
    expectError(await jan().delete(`/teacher-shares/${shareId}/recipients/${unknownId}`), 404, 'NOT_FOUND');
  });

  it('without login with 401', async () => {
    const shareId = await shareWithBoth();
    await ctx().api.as('none').delete(`/teacher-shares/${shareId}/recipients/${U.eva}`).expect(401);
  });
});
