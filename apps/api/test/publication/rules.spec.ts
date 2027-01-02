import type { ContentSourceRow } from '../../src/database/mock-database.js';
import {
  problemChange,
  worksheetChange,
  type ProblemSnapshot,
  type WorksheetSnapshot,
} from '../../src/modules/publication/domain/change-rules.js';
import { mayPublish } from '../../src/modules/publication/domain/publish-rules.js';
import { sourceForPublicCopy } from '../../src/modules/publication/domain/source-rules.js';
import { isUpToDate, isWorkingRow } from '../../src/modules/publication-links/domain/working-row.js';

// Pure publication rules (D-55, D-57, D-58, D-60).
const problem: ProblemSnapshot = {
  name: 'A',
  assignment: 'x = ?',
  result: '1',
  languageCode: 'cs',
  difficulty: 2,
  tagIds: [1, 2],
  chapterIds: [3],
  children: [10, 11],
  attachments: [{ assetId: 5, position: 'a0', placement: 'BELOW' }],
};

describe('problemChange (D-57)', () => {
  it('nothing changed → none', () => {
    expect(problemChange({ ...problem }, problem)).toBe('none');
  });

  it('tags or chapters only, in any order → minor; the same set in another order → none', () => {
    expect(problemChange({ ...problem, tagIds: [2, 1] }, problem)).toBe('none');
    expect(problemChange({ ...problem, tagIds: [1] }, problem)).toBe('minor');
    expect(problemChange({ ...problem, chapterIds: [3, 4] }, problem)).toBe('minor');
  });

  it.each([
    ['name', { name: 'B' }],
    ['assignment', { assignment: 'y' }],
    ['result', { result: null }],
    ['language', { languageCode: 'en' }],
    ['difficulty', { difficulty: 3 }],
    ['children order', { children: [11, 10] }],
    ['a child removed', { children: [10] }],
    ['an image moved', { attachments: [{ ...problem.attachments[0], position: 'a1' }] }],
    ['an image moved into the text', { attachments: [{ ...problem.attachments[0], placement: 'INLINE' as const }] }],
    ['an image removed', { attachments: [] }],
  ])('%s → content', (_, patch) => {
    expect(problemChange({ ...problem, ...patch }, problem)).toBe('content');
  });

  it('a child’s content change makes the set’s change content, even with tags changed too', () => {
    expect(problemChange({ ...problem }, problem, true)).toBe('content');
    expect(problemChange({ ...problem, tagIds: [9] }, problem, true)).toBe('content');
  });
});

describe('worksheetChange (D-43, D-57)', () => {
  const ws: WorksheetSnapshot = {
    name: 'W',
    languageCode: 'cs',
    difficulty: null,
    citationDisplay: 'INLINE',
    tagIds: [1],
    chapterIds: [],
    items: [4, 5],
  };
  it('none / minor / content', () => {
    expect(worksheetChange({ ...ws }, ws)).toBe('none');
    expect(worksheetChange({ ...ws, tagIds: [2] }, ws)).toBe('minor');
    expect(worksheetChange({ ...ws, items: [5, 4] }, ws)).toBe('content');
    expect(worksheetChange({ ...ws, citationDisplay: 'HIDDEN' }, ws)).toBe('content');
  });
});

describe('mayPublish (D-60, no review yet)', () => {
  it.each([
    ['REGISTERED', 'TEACHER', false],
    ['VERIFIED', 'TEACHER', true],
    ['TRUSTED', 'TEACHER', true],
    ['REGISTERED', 'ADMIN', true],
  ] as const)('%s %s → %s', (trust, role, expected) => {
    expect(mayPublish(trust, role)).toBe(expected);
  });
});

describe('sourceForPublicCopy (D-31, D-58)', () => {
  const source: ContentSourceRow = {
    originType: 'LICENSED_USE',
    sourceCitationText: 'Učebnice, s. 1',
    licenseId: 2,
    licenseNote: null,
    citationAudience: 'TEACHER_ONLY',
    showInWeb: false,
    showInPdf: true,
  };
  it('keeps the working row’s source as it is (no re-attribution) and its licence', () => {
    expect(sourceForPublicCopy(source, 1)).toEqual(source);
  });
  it('fills a missing licence from the fallback', () => {
    expect(sourceForPublicCopy({ ...source, licenseId: null }, 1).licenseId).toBe(1);
  });
  it('an image without a source: OWN, public citation, under the fallback licence', () => {
    expect(sourceForPublicCopy(null, 3)).toMatchObject({ originType: 'OWN', licenseId: 3, citationAudience: 'PUBLIC' });
  });
  it('returns a new object (the public copy gets its own content_source row)', () => {
    expect(sourceForPublicCopy(source, null)).not.toBe(source);
  });
});

describe('working rows and up to date (D-55, D-25)', () => {
  it('PRIVATE and REVIEWING are working rows; PUBLISHED, WITHDRAWN and BLOCKED are public copies', () => {
    expect(
      ['PRIVATE', 'REVIEWING', 'PUBLISHED', 'WITHDRAWN', 'BLOCKED'].map((s) =>
        isWorkingRow({ publishStatus: s as never }),
      ),
    ).toEqual([true, true, false, false, false]);
  });
  it('up to date until the working row is saved after the last publish', () => {
    const t = new Date('2026-12-05T10:00:00Z');
    expect(isUpToDate(t, t)).toBe(true);
    expect(isUpToDate(new Date(t.getTime() - 1), t)).toBe(true);
    expect(isUpToDate(new Date(t.getTime() + 1), t)).toBe(false);
  });
});
