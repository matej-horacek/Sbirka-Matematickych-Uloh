import { encodeId } from '../../../src/common/utils/ids.js';
import {
  STUDENT_LINKS_REPOSITORY,
  type StudentLinksRepository,
} from '../../../src/modules/sharing/student-links/repositories/student-links.repository.js';
import { useTestApp } from '../../support/app.js';
import { seed } from '../../support/seed.js';

// Student links over HTTP, every response checked against openapi.yaml.
// Seed: Jan owns worksheets 1 (the set "Řešte rovnice" with parts a) and b), then "Obsah kruhu") and 2 (empty);
// Eva owns worksheet 3.

const JANS = encodeId(1);
const JANS_EMPTY = encodeId(2);
const EVAS = encodeId(3);
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

describe('student links', () => {
  const ctx = useTestApp();
  const jan = () => ctx().api.as('jan');
  const student = () => ctx().api.as('none');
  const create = (body: object) => jan().post('/student-links', body);

  describe('teacher side', () => {
    it('creates a link to your own worksheet', async () => {
      const res = await create({ worksheetId: JANS, expiresAt: inMinutes(60), label: '  3.B  ' }).expect(201);
      expect(res.body).toMatchObject({ worksheetId: JANS, label: '3.B', status: 'ACTIVE', revokedAt: null });
      expect(res.body.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    });

    it("refuses someone else's worksheet, an unknown id, and a bad expiry", async () => {
      await create({ worksheetId: EVAS, expiresAt: null }).expect(404);
      await create({ worksheetId: encodeId(9999), expiresAt: null }).expect(404);
      await create({ worksheetId: JANS, expiresAt: '2000-01-01T00:00:00Z' }).expect(400);
      await create({ worksheetId: JANS, expiresAt: inMinutes(366 * 24 * 60) }).expect(400);
      await create({ worksheetId: JANS }).expect(400); // expiresAt must be sent (null = no expiry)
    });

    it('refuses a PIN: links have none', async () => {
      await create({ worksheetId: JANS, expiresAt: null, password: '4821' }).expect(400);
    });

    it('lists your own links and revokes them', async () => {
      const link = (await create({ worksheetId: JANS_EMPTY, expiresAt: null }).expect(201)).body;
      const active = await jan().get(`/student-links?worksheetId=${JANS_EMPTY}`).expect(200);
      expect(active.body.items.map((l: { id: string }) => l.id)).toContain(link.id);

      await jan().delete(`/student-links/${link.id}`).expect(204);
      await jan().delete(`/student-links/${link.id}`).expect(204); // repeating is harmless
      const afterRevoke = await jan().get(`/student-links?worksheetId=${JANS_EMPTY}`).expect(200);
      expect(afterRevoke.body.items.map((l: { id: string }) => l.id)).not.toContain(link.id);
      const all = await jan().get(`/student-links?worksheetId=${JANS_EMPTY}&status=ALL`).expect(200);
      expect(all.body.items.find((l: { id: string }) => l.id === link.id)).toMatchObject({ status: 'REVOKED' });
    });

    it("can't see or revoke someone else's links", async () => {
      const link = (await create({ worksheetId: JANS, expiresAt: null }).expect(201)).body;
      const evas = await ctx().api.as('eva').get('/student-links').expect(200);
      expect(evas.body.items).toEqual([]);
      await ctx().api.as('eva').delete(`/student-links/${link.id}`).expect(404);
    });

    it('needs a login', async () => {
      await student().get('/student-links').expect(401);
    });
  });

  describe('student side', () => {
    it('opens the worksheet without a login and without results', async () => {
      const link = (await create({ worksheetId: JANS, expiresAt: null }).expect(201)).body;
      const res = await student().get(`/shared/${link.code}`).expect(200);

      expect(res.body).toMatchObject({ code: link.code, expiresAt: null });
      const ws = res.body.worksheet;
      expect(ws.name).toBe('Lineární rovnice – opakování');
      expect(ws.items.map((p: { id: string }) => p.id)).toEqual([seed.problems.set, seed.problems.circleWorking]);
      expect(ws.items[0].children.map((c: { id: string }) => c.id)).toEqual([seed.problems.childA, seed.problems.childB]);
      // The contract already forbids it; this states the rule outright.
      expect(JSON.stringify(res.body)).not.toMatch(/"result"|lockVersion|"status"/);
    });

    it('shows the global tags and chapters, but not the teacher’s personal ones', async () => {
      const ws = (await jan().get(`/worksheets/${JANS_EMPTY}`).expect(200)).body;
      const { code } = (await create({ worksheetId: JANS_EMPTY, expiresAt: null }).expect(201)).body;
      expect((await student().get(`/shared/${code}`).expect(200)).body.worksheet).toMatchObject({ tags: [], chapters: [] });

      const { tags, chapters } = seed;
      const saved = await jan()
        .patch(`/worksheets/${JANS_EMPTY}`, {
          lockVersion: ws.lockVersion,
          tagIds: [tags.geometry, tags.janPersonal],
          chapterIds: [chapters.planimetry, chapters.janPersonal],
        })
        .expect(200);
      expect(saved.body.tags).toHaveLength(2); // the teacher sees both

      expect((await student().get(`/shared/${code}`).expect(200)).body.worksheet).toMatchObject({
        tags: [{ id: tags.geometry, name: 'geometrie', scope: 'global' }],
        chapters: [{ id: chapters.planimetry, name: 'Planimetrie', scope: 'global' }],
      });
    });

    it('accepts a typed code: lower case, hyphen, spaces', async () => {
      const { code } = (await create({ worksheetId: JANS, expiresAt: null }).expect(201)).body;
      const typed = ` ${code.slice(0, 5).toLowerCase()}-${code.slice(5).toLowerCase()} `;
      const res = await student().get(`/shared/${encodeURIComponent(typed)}`).expect(200);
      expect(res.body.code).toBe(code);
    });

    it('shows live content: later edits appear at once', async () => {
      const { code } = (await create({ worksheetId: JANS_EMPTY, expiresAt: null }).expect(201)).body;
      expect((await student().get(`/shared/${code}`).expect(200)).body.worksheet.items).toEqual([]);

      const ws = (await jan().get(`/worksheets/${JANS_EMPTY}`).expect(200)).body;
      await jan()
        .post(`/worksheets/${JANS_EMPTY}/items`, { problemId: seed.problems.textbook, afterId: null, lockVersion: ws.lockVersion })
        .expect(200);
      const after = (await student().get(`/shared/${code}`).expect(200)).body.worksheet;
      expect(after.items.map((p: { id: string }) => p.id)).toEqual([seed.problems.textbook]);
    });

    it('answers 404 for an unknown code and 410 for a revoked link', async () => {
      await student().get('/shared/ZZZZZZZZZZ').expect(404);
      await student().get('/shared/not-a-code').expect(404);

      const link = (await create({ worksheetId: JANS, expiresAt: null }).expect(201)).body;
      await jan().delete(`/student-links/${link.id}`).expect(204);
      const res = await student().get(`/shared/${link.code}`).expect(410);
      expect(res.body.code).toBe('SHARE_EXPIRED');
    });

    it('answers 410 for an expired link', async () => {
      // Expiry in the past can't be created through the API, so the row goes straight into the store.
      const row = await ctx()
        .app.get<StudentLinksRepository>(STUDENT_LINKS_REPOSITORY)
        .insert({
          code: 'EXP1RED000',
          worksheetId: 1,
          createdBy: 1,
          showResults: false,
          label: null,
          expiresAt: new Date(Date.now() - 60_000),
        });
      await student().get(`/shared/${row.code}`).expect(410);
    });

    it('answers 410 once the worksheet is deleted', async () => {
      const { code } = (await create({ worksheetId: JANS_EMPTY, expiresAt: null }).expect(201)).body;
      await jan().delete(`/worksheets/${JANS_EMPTY}`).expect(204);
      await student().get(`/shared/${code}`).expect(410);
    });
  });

  describe('unknown code limit', () => {
    const fresh = useTestApp(); // its own app, so its limiter starts empty

    it('answers 429 with Retry-After after 30 unknown codes from one address, and then for known codes too', async () => {
      const link = (await fresh().api.as('jan').post('/student-links', { worksheetId: JANS, expiresAt: null }).expect(201)).body;
      await fresh().api.as('none').get(`/shared/${link.code}`).expect(200); // known codes are never counted

      for (let i = 0; i < 30; i++) await fresh().api.as('none').get(`/shared/UNKN0WN${String(i).padStart(3, '0')}`).expect(404);
      const res = await fresh().api.as('none').get('/shared/UNKN0WN999').expect(429);
      expect(res.body.code).toBe('TOO_MANY_ATTEMPTS');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await fresh().api.as('none').get(`/shared/${link.code}`).expect(429);
    });
  });
});
