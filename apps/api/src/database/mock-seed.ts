import { positionAt } from '../common/utils/position.js';
import type {
  ChapterRow,
  ContentSourceRow,
  LicenseRow,
  ProblemRow,
  PublicationRow,
  TagRow,
  UserRow,
  WorksheetProblemRow,
  WorksheetRow,
} from './mock-database.js';

// Same content as the examples in openapi.yaml, so the real backend and the
// Prism mock return the same kind of data (ids differ: here they are real Sqids).

const OWN: ContentSourceRow = {
  originType: 'OWN',
  sourceCitationText: null,
  licenseId: null,
  licenseNote: null,
  citationAudience: 'PUBLIC',
  showInWeb: true,
  showInPdf: true,
};

const t0 = new Date('2026-10-20T09:15:00Z');

function problem(p: Partial<ProblemRow> & Pick<ProblemRow, 'id' | 'name' | 'assignment' | 'authorId'>): ProblemRow {
  return {
    result: null,
    languageCode: 'cs',
    difficulty: null,
    publishStatus: 'PRIVATE',
    version: 1,
    minorVersion: 0,
    lockVersion: 1,
    parentId: null,
    position: null,
    originalProblemId: null,
    originalProblemVersion: null,
    source: { ...OWN },
    tagIds: [],
    chapterIds: [],
    createdAt: t0,
    updatedAt: t0,
    deletedAt: null,
    ...p,
  };
}

function worksheet(w: Partial<WorksheetRow> & Pick<WorksheetRow, 'id' | 'name' | 'authorId'>): WorksheetRow {
  return {
    languageCode: 'cs',
    difficulty: null,
    publishStatus: 'PRIVATE',
    citationDisplay: 'INLINE',
    licenseId: null,
    version: 1,
    lockVersion: 1,
    originalWorksheetId: null,
    originalWorksheetVersion: null,
    tagIds: [],
    chapterIds: [],
    createdAt: t0,
    updatedAt: t0,
    deletedAt: null,
    ...w,
  };
}

/** Password of every seeded user (dev and tests only). */
export const SEED_PASSWORD = 'password123';
/** argon2id hash of SEED_PASSWORD, precomputed so the sync seed needs no hashing. */
export const SEED_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$etGr9EP72aYj1CmNssYmYw$JoTcKqF1TEb90z2W9rAd+flp7JQRQE23H9yyh4sJVs4';

export function seed() {
  // Log in with <username>@example.test + SEED_PASSWORD: jan (trusted), eva (verified), petr (registered).
  // blocked (id 4) is a blocked account, for the ACCOUNT_BLOCKED checks. admin (5) and superadmin (6) moderate.
  const base = { passwordHash: SEED_PASSWORD_HASH, status: 'ACTIVE', role: 'TEACHER' } as const;
  const users: UserRow[] = [
    { ...base, id: 1, username: 'jan', email: 'jan@example.test', displayName: 'Jan Novák', dbRole: 'TRUSTED_TEACHER', trust: 'TRUSTED' },
    { ...base, id: 2, username: 'eva', email: 'eva@example.test', displayName: 'Eva Svobodová', dbRole: 'VERIFIED_TEACHER', trust: 'VERIFIED' },
    { ...base, id: 3, username: 'petr', email: 'petr@example.test', displayName: 'Petr Dvořák', dbRole: 'REGISTERED_TEACHER', trust: 'REGISTERED' },
    { ...base, id: 4, username: 'blocked', email: 'blocked@example.test', displayName: 'Blokovaný Uživatel', dbRole: 'REGISTERED_TEACHER', trust: 'REGISTERED', status: 'BLOCKED' },
    { ...base, id: 5, username: 'admin', email: 'admin@example.test', displayName: 'Správce', dbRole: 'ADMIN', role: 'ADMIN', trust: 'TRUSTED' },
    { ...base, id: 6, username: 'superadmin', email: 'superadmin@example.test', displayName: 'Hlavní správce', dbRole: 'SUPERADMIN', role: 'ADMIN', trust: 'TRUSTED' },
  ];

  const licenses: LicenseRow[] = [
    {
      id: 1,
      name: 'CC0 1.0',
      description: 'Volné dílo, bez nutnosti uvádět autora.',
      url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      requiresAttribution: false,
      allowsModification: true,
      requiresShareAlike: false,
      allowsPublication: true,
    },
    {
      id: 2,
      name: 'CC BY 4.0',
      description: 'Užití i úpravy s uvedením autora.',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      requiresAttribution: true,
      allowsModification: true,
      requiresShareAlike: false,
      allowsPublication: true,
    },
    {
      id: 3,
      name: 'CC BY-SA 4.0',
      description: 'S uvedením autora, úpravy pod stejnou licencí.',
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
      requiresAttribution: true,
      allowsModification: true,
      requiresShareAlike: true,
      allowsPublication: true,
    },
    {
      id: 4,
      name: 'Všechna práva vyhrazena',
      description: 'Cizí chráněný obsah, jen pro soukromé užití.',
      url: null,
      requiresAttribution: true,
      allowsModification: false,
      requiresShareAlike: false,
      allowsPublication: false,
    },
  ];

  const tags: TagRow[] = [
    { id: 1, name: 'lineární rovnice', isGlobal: true, ownerId: null },
    { id: 2, name: 'kvadratické rovnice', isGlobal: true, ownerId: null },
    { id: 3, name: 'geometrie', isGlobal: true, ownerId: null },
    { id: 4, name: 'opakování 2.A', isGlobal: false, ownerId: 1 },
  ];

  const chapters: ChapterRow[] = [
    { id: 1, name: 'Rovnice', isGlobal: true, ownerId: null, parentId: null },
    { id: 2, name: 'Lineární rovnice', isGlobal: true, ownerId: null, parentId: 1 },
    { id: 3, name: 'Planimetrie', isGlobal: true, ownerId: null, parentId: null },
    { id: 4, name: 'Rovnice – opakování 2.A', isGlobal: false, ownerId: 1, parentId: 1 },
  ];

  const problems: ProblemRow[] = [
    // A private set of Jan's with two children.
    problem({
      id: 1,
      name: 'Řešte rovnice',
      assignment: 'Vyřešte rovnice v oboru reálných čísel:',
      difficulty: 3,
      authorId: 1,
      lockVersion: 3,
      tagIds: [1, 2, 4],
      chapterIds: [1],
    }),
    problem({
      id: 2,
      name: 'Rovnice a)',
      assignment: '\\( 2x + 3 = 11 \\)',
      result: '\\( x = 4 \\)',
      difficulty: 2,
      authorId: 1,
      parentId: 1,
      position: 'a0',
      tagIds: [1],
      chapterIds: [2],
    }),
    problem({
      id: 3,
      name: 'Rovnice b)',
      assignment: '\\( x^2 = 9 \\)',
      result: '\\( x = \\pm 3 \\)',
      difficulty: 3,
      authorId: 1,
      parentId: 1,
      position: 'a1',
      tagIds: [2],
      chapterIds: [1],
    }),
    // D-25: public copies (4, 5) that others can see and copy. Their working rows are 8 and 9 (linked below).
    problem({
      id: 4,
      name: 'Obsah kruhu',
      assignment: 'Vypočítejte obsah kruhu o poloměru \\( r = 5\\,\\text{cm} \\).',
      result: '\\( S = 25\\pi\\,\\text{cm}^2 \\)',
      difficulty: 2,
      authorId: 1,
      publishStatus: 'PUBLISHED',
      source: { ...OWN, licenseId: 2 },
      tagIds: [3],
      chapterIds: [3],
    }),
    problem({
      id: 5,
      name: 'Pythagorova věta',
      assignment: 'Odvěsny pravoúhlého trojúhelníku mají délky \\( 3 \\) a \\( 4 \\). Určete přeponu.',
      result: '\\( c = 5 \\)',
      difficulty: 1,
      authorId: 2,
      publishStatus: 'PUBLISHED',
      source: { ...OWN, licenseId: 1 },
      tagIds: [3],
      chapterIds: [3],
    }),
    // Eva's private problem: Jan must get 404.
    problem({
      id: 6,
      name: 'Soustava rovnic',
      assignment: '\\( x + y = 5,\\; x - y = 1 \\)',
      result: '\\( x = 3,\\; y = 2 \\)',
      difficulty: 3,
      authorId: 2,
      tagIds: [1],
      chapterIds: [1],
    }),
    // A copied-in problem under a protected licence: publishing it must fail.
    problem({
      id: 7,
      name: 'Úloha z učebnice',
      assignment: 'Vyřešte \\( 5x = 20 \\).',
      result: '\\( x = 4 \\)',
      difficulty: 1,
      authorId: 1,
      source: { ...OWN, originType: 'LICENSED_USE', sourceCitationText: 'Učebnice Matematika 1, s. 42', licenseId: 4 },
      tagIds: [1],
      chapterIds: [2],
    }),
    // The working rows of the public copies 4 and 5: PRIVATE, same content, already published (up to date).
    problem({
      id: 8,
      name: 'Obsah kruhu',
      assignment: 'Vypočítejte obsah kruhu o poloměru \\( r = 5\\,\\text{cm} \\).',
      result: '\\( S = 25\\pi\\,\\text{cm}^2 \\)',
      difficulty: 2,
      authorId: 1,
      source: { ...OWN, licenseId: 2 },
      tagIds: [3],
      chapterIds: [3],
    }),
    problem({
      id: 9,
      name: 'Pythagorova věta',
      assignment: 'Odvěsny pravoúhlého trojúhelníku mají délky \\( 3 \\) a \\( 4 \\). Určete přeponu.',
      result: '\\( c = 5 \\)',
      difficulty: 1,
      authorId: 2,
      source: { ...OWN, licenseId: 1 },
      tagIds: [3],
      chapterIds: [3],
    }),
  ];

  // D-54: working row → public copy.
  const problemPublications: PublicationRow[] = [
    { privateId: 8, publicId: 4, publishedAt: t0, updatedAt: t0 },
    { privateId: 9, publicId: 5, publishedAt: t0, updatedAt: t0 },
  ];

  const worksheets: WorksheetRow[] = [
    // Jan's two worksheets, as in the listWorksheets example.
    worksheet({ id: 1, name: 'Lineární rovnice – opakování', difficulty: 3, authorId: 1, tagIds: [1], chapterIds: [1] }),
    worksheet({ id: 2, name: 'Planimetrie – test', authorId: 1 }),
    // Eva's private worksheet: Jan must get 404 on it.
    worksheet({ id: 3, name: 'Kvadratické rovnice', difficulty: 5, authorId: 2, tagIds: [2], chapterIds: [1] }),
  ];

  // Jan's first worksheet holds two of his own working problems: the set (1) first, then "Obsah kruhu" (8).
  // The second worksheet stays empty.
  const worksheetProblems: WorksheetProblemRow[] = [
    { worksheetId: 1, problemId: 1, position: positionAt(0) },
    { worksheetId: 1, problemId: 8, position: positionAt(1) },
  ];

  return { users, licenses, tags, chapters, problems, problemPublications, worksheets, worksheetProblems };
}
