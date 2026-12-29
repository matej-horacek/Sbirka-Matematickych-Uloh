import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encodeId } from '../../../src/common/utils/ids.js';
import { API_PREFIX } from '../../support/api.js';
import { useTestApp } from '../../support/app.js';
import { authHeaders } from '../../support/auth.js';
import { expectError } from '../../support/expect.js';
import { seed } from '../../support/seed.js';

// createTeacherShare — POST /teacher-shares (spec 4.2.0), every response checked against openapi.yaml.
// Seed: Jan owns worksheets 1 and 2 and the set (1) with children a) (2) and b) (3); Eva owns worksheet 3.
// "Obsah kruhu" (4) is Jan's public copy. Users: jan, eva, petr, and a blocked account.
const P = seed.problems;
const JANS_WS = encodeId(1);
const EVAS_WS = encodeId(3);
const EVA = { id: seed.users.eva, email: 'eva@example.test' };

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('createTeacherShare POST /teacher-shares', () => {
  const ctx = useTestApp();
  const share = (body: object) => ctx().api.as('jan').post('/teacher-shares', body);

  let storageRoot = '';
  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), 'teacher-shares-e2e-'));
    process.env.STORAGE_ROOT = storageRoot;
  });
  afterAll(async () => {
    delete process.env.STORAGE_ROOT;
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('shares', () => {
    it('your own worksheet with a teacher: the item, the recipient and when', async () => {
      const res = await share({ targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: EVA.email }).expect(201);
      expect(res.body).toMatchObject({
        target: { type: 'WORKSHEET', id: JANS_WS, name: 'Lineární rovnice – opakování' },
        recipient: { id: EVA.id, displayName: 'Eva Svobodová', email: EVA.email },
      });
      expect(Date.parse(res.body.sharedAt)).not.toBeNaN();
    });

    it('again with the same teacher (email in any case): the same row, nothing new', async () => {
      const first = await share({ targetType: 'PROBLEM', targetId: P.set, recipientEmail: EVA.email }).expect(201);
      const again = await share({ targetType: 'PROBLEM', targetId: P.set, recipientEmail: ' EVA@Example.TEST ' });
      expect(again.status).toBe(201);
      expect(again.body).toEqual(first.body);
    });

    it('the same item with a second teacher: the same share id, another recipient', async () => {
      const toEva = await share({ targetType: 'PROBLEM', targetId: P.childB, recipientEmail: EVA.email }).expect(201);
      const toPetr = await share({ targetType: 'PROBLEM', targetId: P.childB, recipientEmail: 'petr@example.test' });
      expect(toPetr.status).toBe(201);
      expect(toPetr.body.id).toBe(toEva.body.id);
      expect(toPetr.body.recipient.id).toBe(seed.users.petr);
    });

    it('a part of a set on its own', async () => {
      const res = await share({ targetType: 'PROBLEM', targetId: P.childA, recipientEmail: EVA.email }).expect(201);
      expect(res.body.target).toMatchObject({ type: 'PROBLEM', id: P.childA });
    });

    it('your own image', async () => {
      const upload = await ctx()
        .api.raw()
        .post(`${API_PREFIX}/assets`)
        .set(authHeaders('jan'))
        .field('name', 'Trojúhelník')
        .attach('file', PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
        .expect(201);
      const res = await share({ targetType: 'ASSET', targetId: upload.body.id, recipientEmail: EVA.email });
      expect(res.status).toBe(201);
      expect(res.body.target).toEqual({ type: 'ASSET', id: upload.body.id, name: 'Trojúhelník' });
    });
  });

  describe('refuses', () => {
    it("someone else's item, an unknown id and a public copy with 404", async () => {
      expectError(
        await share({ targetType: 'WORKSHEET', targetId: EVAS_WS, recipientEmail: EVA.email }),
        404,
        'NOT_FOUND',
      );
      expectError(
        await share({ targetType: 'WORKSHEET', targetId: encodeId(9999), recipientEmail: EVA.email }),
        404,
        'NOT_FOUND',
      );
      expectError(
        await share({ targetType: 'PROBLEM', targetId: P.circle, recipientEmail: EVA.email }),
        404,
        'NOT_FOUND',
      );
    });

    it('an unknown or blocked account with 404 RECIPIENT_NOT_FOUND', async () => {
      const nobody = await share({ targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'nobody@example.test' });
      expectError(nobody, 404, 'RECIPIENT_NOT_FOUND');
      const blocked = await share({
        targetType: 'WORKSHEET',
        targetId: JANS_WS,
        recipientEmail: 'blocked@example.test',
      });
      expectError(blocked, 404, 'RECIPIENT_NOT_FOUND');
    });

    it('your own email with 400', async () => {
      const res = await share({ targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'jan@example.test' });
      expectError(res, 400, 'VALIDATION_FAILED');
    });

    it('a malformed body with 400', async () => {
      expectError(
        await share({ targetType: 'TAG', targetId: JANS_WS, recipientEmail: EVA.email }),
        400,
        'VALIDATION_FAILED',
      );
      expectError(
        await share({ targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: 'not-an-email' }),
        400,
        'VALIDATION_FAILED',
      );
      expectError(
        await share({ targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: EVA.email, canEdit: true }),
        400,
        'VALIDATION_FAILED',
      );
    });

    it('without login with 401', async () => {
      await ctx()
        .api.as('none')
        .post('/teacher-shares', { targetType: 'WORKSHEET', targetId: JANS_WS, recipientEmail: EVA.email })
        .expect(401);
    });
  });
});
