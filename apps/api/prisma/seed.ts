/**
 * Seed for the Prisma data source: `pnpm --filter @matematika/api db:seed` (= `prisma db seed`).
 * The base data (seed-database.ts) goes only into an empty database. The public library (seed-library.ts) is
 * added after it, also to a database that already has data, unless it is already there.
 * Running it twice duplicates nothing. Image files go to the storage folder (STORAGE_ROOT, default apps/api/storage).
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { storageConfig } from '../src/config/storage-config.js';
import { seedDatabase } from './seed-database.js';
import { seedLibrary } from './seed-library.js';

// Same fallback as prisma.config.ts (docker-compose.dev.yml).
const connectionString = process.env.DATABASE_URL ?? 'postgresql://app:app@localhost:5432/sbirka';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main() {
  if ((await prisma.user.count()) > 0) {
    console.log('db:seed base skipped: the database is not empty.');
  } else {
    await seedDatabase(prisma);
    console.log('db:seed base done: 1 language, 6 users (jan, eva, petr, blocked, admin, superadmin), 4 licences, 4 tags, 4 chapters, 9 problems.');
  }
  console.log(`db:seed ${await seedLibrary(prisma, storageConfig().root)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
