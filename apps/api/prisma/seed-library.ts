/**
 * The public library for trying the app like a user: published problems (one of them a set), worksheets and
 * images by Jan and Eva. Only `prisma db seed` runs it; the e2e tests don't (they rely on seedDatabase's exact ids).
 *
 * Each item is built the way publishing builds it (D-25, D-54): a PRIVATE working row, a PUBLISHED public copy
 * with its own content_source, and the *_publication link between them. A public image shares the stored file of
 * its working row (D-58). A public worksheet holds the public copies of its problems.
 *
 * Runs on a database that already has data: users, licences, tags and chapters are looked up by name.
 * Skips itself when the library is already there, so running it twice adds nothing.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { positionAt } from '../src/common/utils/position.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { circlePng, rightTrianglePng } from './seed-png.js';

/** The first worksheet's name doubles as the "already seeded" marker. */
const MARKER = 'Geometrie – procvičování';

interface LibraryProblem {
  name: string;
  assignment: string;
  result?: string;
  difficulty: number;
  tags?: string[];
  chapters?: string[];
  /** A set: its parts, in order. */
  parts?: Omit<LibraryProblem, 'parts'>[];
}

interface LibraryWorksheet {
  name: string;
  difficulty: number;
  author: 'jan' | 'eva';
  license: string;
  tags?: string[];
  chapters?: string[];
  problems: LibraryProblem[];
}

const WORKSHEETS: LibraryWorksheet[] = [
  {
    name: MARKER,
    difficulty: 2,
    author: 'jan',
    license: 'CC BY 4.0',
    tags: ['geometrie'],
    chapters: ['Planimetrie'],
    problems: [
      {
        name: 'Obvod obdélníku',
        assignment: 'Obdélník má strany \\( a = 6\\,\\text{cm} \\) a \\( b = 4\\,\\text{cm} \\). Určete jeho obvod.',
        result: '\\( o = 20\\,\\text{cm} \\)',
        difficulty: 1,
        tags: ['geometrie'],
        chapters: ['Planimetrie'],
      },
      {
        name: 'Objem krychle',
        assignment: 'Krychle má hranu \\( a = 3\\,\\text{cm} \\). Vypočítejte její objem.',
        result: '\\( V = 27\\,\\text{cm}^3 \\)',
        difficulty: 2,
        tags: ['geometrie'],
      },
    ],
  },
  {
    name: 'Procenta a lineární funkce',
    difficulty: 3,
    author: 'eva',
    license: 'CC0 1.0',
    chapters: ['Rovnice'],
    problems: [
      {
        name: 'Procenta',
        assignment: 'Vypočítejte:',
        difficulty: 2,
        parts: [
          {
            name: 'Procenta a)',
            assignment: 'Kolik je \\( 15\\,\\% \\) z \\( 240 \\)?',
            result: '\\( 36 \\)',
            difficulty: 1,
          },
          {
            name: 'Procenta b)',
            assignment: 'Cena \\( 800 \\) Kč klesla o \\( 25\\,\\% \\). Jaká je nová cena?',
            result: '\\( 600 \\) Kč',
            difficulty: 2,
          },
        ],
      },
      {
        name: 'Lineární funkce',
        assignment: 'Určete průsečíky grafu funkce \\( y = 2x - 4 \\) s osami.',
        result: '\\( [2; 0] \\) a \\( [0; -4] \\)',
        difficulty: 3,
        tags: ['lineární rovnice'],
        chapters: ['Lineární rovnice'],
      },
    ],
  },
];

const IMAGES = [
  { name: 'Pravoúhlý trojúhelník', author: 'jan' as const, license: 'CC BY 4.0', key: 'right-triangle', png: rightTrianglePng },
  { name: 'Kružnice s poloměrem', author: 'eva' as const, license: 'CC0 1.0', key: 'circle', png: circlePng },
];

/** Seeds the library unless it is already there. Returns a line for the console. */
export async function seedLibrary(prisma: PrismaClient, storageRoot: string): Promise<string> {
  if (await prisma.worksheet.findFirst({ where: { name: MARKER, publish_status: 'PUBLISHED' } })) {
    return 'library skipped: already seeded.';
  }

  const users = await prisma.user.findMany({ where: { username: { in: ['jan', 'eva'] } } });
  const userId = (username: string) => {
    const user = users.find((u) => u.username === username);
    if (!user) throw new Error(`library seed: user "${username}" is missing (run it on a database seeded by db:seed).`);
    return user.id;
  };
  const cs = await prisma.language.findFirst({ where: { code: 'cs' } });
  const licenses = await prisma.license.findMany();
  const licenseId = (name: string) => {
    const license = licenses.find((l) => l.name === name);
    if (!license) throw new Error(`library seed: licence "${name}" is missing.`);
    return license.id;
  };
  // Tags and chapters are optional: a missing one is simply left out.
  const tags = await prisma.tag.findMany({ where: { is_global: true } });
  const chapters = await prisma.chapter.findMany({ where: { is_global: true } });
  const tagIds = (names: string[] = []) => tags.filter((t) => names.includes(t.name)).map((t) => t.id);
  const chapterIds = (names: string[] = []) => chapters.filter((c) => names.includes(c.name)).map((c) => c.id);

  /** One problem row (with its own content_source, tags and chapters). */
  async function problemRow(p: LibraryProblem, authorId: number, license: number, published: boolean) {
    const row = await prisma.problem.create({
      data: {
        name: p.name,
        assignment: p.assignment,
        result: p.result ?? null,
        difficulty: p.difficulty,
        publish_status: published ? 'PUBLISHED' : 'PRIVATE',
        user: { connect: { id: authorId } },
        ...(cs && { language: { connect: { id: cs.id } } }),
        content_source: { create: { origin_type: 'OWN', license_id: license } },
      },
    });
    await prisma.problem_tag.createMany({ data: tagIds(p.tags).map((tag_id) => ({ problem_id: row.id, tag_id })) });
    await prisma.problem_chapter.createMany({
      data: chapterIds(p.chapters).map((chapter_id) => ({ problem_id: row.id, chapter_id })),
    });
    return row.id;
  }

  /** The problem (and a set's parts) twice: working row and public copy, linked. Returns both top-level ids. */
  async function publishedProblem(p: LibraryProblem, authorId: number, license: number) {
    const workingId = await problemRow(p, authorId, license, false);
    const publicId = await problemRow(p, authorId, license, true);
    for (const [i, part] of (p.parts ?? []).entries()) {
      const workingPart = await problemRow(part, authorId, license, false);
      const publicPart = await problemRow(part, authorId, license, true);
      await prisma.problem_part.createMany({
        data: [
          { parent_id: workingId, child_id: workingPart, position: positionAt(i) },
          { parent_id: publicId, child_id: publicPart, position: positionAt(i) },
        ],
      });
      await prisma.problem_publication.create({ data: { private_problem_id: workingPart, public_problem_id: publicPart } });
    }
    await prisma.problem_publication.create({ data: { private_problem_id: workingId, public_problem_id: publicId } });
    return { workingId, publicId };
  }

  /** One worksheet row with its items, tags and chapters. */
  async function worksheetRow(w: LibraryWorksheet, authorId: number, published: boolean, problemIds: number[]) {
    const row = await prisma.worksheet.create({
      data: {
        name: w.name,
        difficulty: w.difficulty,
        author_id: authorId,
        publish_status: published ? 'PUBLISHED' : 'PRIVATE',
        license_id: licenseId(w.license),
        language_id: cs?.id ?? null,
      },
    });
    await prisma.worksheet_problem.createMany({
      data: problemIds.map((problem_id, i) => ({ worksheet_id: row.id, problem_id, position: positionAt(i) })),
    });
    await prisma.worksheet_tag.createMany({ data: tagIds(w.tags).map((tag_id) => ({ worksheet_id: row.id, tag_id })) });
    await prisma.worksheet_chapter.createMany({
      data: chapterIds(w.chapters).map((chapter_id) => ({ worksheet_id: row.id, chapter_id })),
    });
    return row.id;
  }

  let problemCount = 0;
  for (const w of WORKSHEETS) {
    const authorId = userId(w.author);
    const license = licenseId(w.license);
    const problems = [];
    for (const p of w.problems) {
      problems.push(await publishedProblem(p, authorId, license));
      problemCount++;
    }
    const workingId = await worksheetRow(w, authorId, false, problems.map((p) => p.workingId));
    const publicId = await worksheetRow(w, authorId, true, problems.map((p) => p.publicId));
    await prisma.worksheet_publication.create({
      data: { private_worksheet_id: workingId, public_worksheet_id: publicId },
    });
  }

  for (const image of IMAGES) {
    const png = image.png();
    const storageKey = `assets/seed-${image.key}.png`;
    await mkdir(path.join(storageRoot, 'assets'), { recursive: true });
    await writeFile(path.join(storageRoot, storageKey), png);
    const file = {
      storage_key: storageKey,
      name: image.name,
      type: 'IMAGE' as const,
      mime_type: 'image/png',
      size_bytes: png.length,
      sha256: createHash('sha256').update(png).digest('hex'),
      status: 'READY' as const,
      uploaded_by: userId(image.author),
    };
    // The working image has no source (like an upload); the public copy gets one with the licence.
    const working = await prisma.asset.create({ data: file });
    const source = await prisma.content_source.create({
      data: { origin_type: 'OWN', license_id: licenseId(image.license) },
    });
    const published = await prisma.asset.create({
      data: { ...file, publish_status: 'PUBLISHED', source_id: source.id },
    });
    await prisma.asset_publication.create({ data: { private_asset_id: working.id, public_asset_id: published.id } });
  }

  return `library done: ${WORKSHEETS.length} worksheets, ${problemCount} problems (1 set), ${IMAGES.length} images, all published.`;
}
