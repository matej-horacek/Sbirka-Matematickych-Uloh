import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Runs before every test file (vitest.config.ts, setupFiles), before the app is imported.

// Uploads go to a throwaway folder, never to apps/api/storage.
const storageRoot = mkdtempSync(path.join(tmpdir(), 'sbirka-test-'));
process.env.STORAGE_ROOT = storageRoot;
afterAll(() => rmSync(storageRoot, { recursive: true, force: true }));

// Postgres runs: each parallel worker has its own database (made by scripts/test-prisma.mjs).
if (process.env.TEST_DB_PER_WORKER && process.env.DATABASE_URL) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/sbirka_${process.env.VITEST_POOL_ID}_test`;
  process.env.DATABASE_URL = url.href;
}
