import { dataSource } from '../../src/config/data-source.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../src/database/transaction-runner.js';
import { useTestApp } from '../support/app.js';

// The transaction context (PrismaService.inTransaction + TransactionRunner): everything a service does inside
// run() is one transaction, also when a repository opens its own inTransaction inside it (it joins). This is what
// makes a whole publish (worksheet → problems → images) all or nothing. Postgres only: the mock has no rollback.
describe.skipIf(dataSource() !== 'prisma')('transaction context (DATA_SOURCE=prisma)', () => {
  const ctx = useTestApp();
  const tagCount = (prisma: PrismaService) => prisma.tag.count();

  it('a failure inside run() rolls back every write, including those of a nested inTransaction', async () => {
    const prisma = ctx().app.get(PrismaService);
    const runner = ctx().app.get<TransactionRunner>(TRANSACTION_RUNNER);
    const before = await tagCount(prisma);
    await expect(
      runner.run(async () => {
        await prisma.db.tag.create({ data: { name: 'outer', is_global: true } });
        await prisma.inTransaction((tx) => tx.tag.create({ data: { name: 'inner', is_global: true } }));
        expect(await prisma.db.tag.count()).toBe(before + 2); // visible inside the transaction
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await tagCount(prisma)).toBe(before);
  });

  it('without a failure, everything is committed', async () => {
    const prisma = ctx().app.get(PrismaService);
    const runner = ctx().app.get<TransactionRunner>(TRANSACTION_RUNNER);
    const before = await tagCount(prisma);
    await runner.run(async () => {
      await prisma.db.tag.create({ data: { name: 'committed', is_global: true } });
      await prisma.inTransaction((tx) => tx.tag.create({ data: { name: 'committed too', is_global: true } }));
    });
    expect(await tagCount(prisma)).toBe(before + 2);
  });
});
