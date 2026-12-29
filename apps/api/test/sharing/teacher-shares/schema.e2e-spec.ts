import { dataSource } from '../../../src/config/data-source.js';
import { PrismaService } from '../../../src/database/prisma.service.js';
import { useTestApp } from '../../support/app.js';

// Database rules of teacher_share / share_recipient (migration 20261213120000_sharing_split) that only
// Postgres enforces. The teacher-shares module itself is not built yet.
// Seed: user 1 owns problems 1–4 and worksheets 1–2; user 2 exists.

const JAN = 1;
const EVA = 2;

describe.runIf(dataSource() === 'prisma')('teacher_share schema (Postgres)', () => {
  const ctx = useTestApp();
  const prisma = () => ctx().app.get(PrismaService);
  const insert = (target: { worksheet_id?: number; problem_id?: number; asset_id?: number }) =>
    prisma().teacher_share.create({ data: { owner_id: JAN, ...target } });

  it('refuses no target and two targets (teacher_share_one_target_chk)', async () => {
    await expect(insert({})).rejects.toThrow(/teacher_share_one_target_chk/);
    await expect(insert({ worksheet_id: 1, problem_id: 1 })).rejects.toThrow(/teacher_share_one_target_chk/);
  });

  it('keeps one share row per item', async () => {
    await expect(insert({ problem_id: 2 })).resolves.toMatchObject({ problem_id: 2 });
    await expect(insert({ problem_id: 2 })).rejects.toThrow();
  });

  it('deletes the recipients with their share', async () => {
    const share = await insert({ worksheet_id: 1 });
    await prisma().share_recipient.create({ data: { share_id: share.id, user_id: EVA } });
    await prisma().teacher_share.delete({ where: { id: share.id } });
    expect(await prisma().share_recipient.count({ where: { share_id: share.id } })).toBe(0);
  });
});
