import type {
  Attachment,
  ChapterRef,
  LicenseRef,
  ProblemDetail,
  ProblemDetailCore,
  ProblemListItem,
  Publication,
  SharedProblem,
  SharedSource,
  SourceRef,
  TagRef,
  UserRef,
} from '@matematika/contracts';
import type { ContentSourceRow, ProblemRow } from '../../../database/mock-database.js';
import { encodeId, encodeNullableId } from '../../../common/utils/ids.js';

/** Related data fetched in batches by the service, so the mapper never queries. */
export interface ProblemLookups {
  users: Map<number, UserRef>;
  tags: Map<number, TagRef>;
  chapters: Map<number, ChapterRef>;
  licenses: Map<number, LicenseRef>;
  childCounts: Map<number, number>;
}

/** A detail and the student view also show the images; lists do not load them. */
export interface ProblemDetailLookups extends ProblemLookups {
  attachments: Map<number, Attachment[]>;
}

function pick<T>(ids: number[], map: Map<number, T>): T[] {
  // A deleted tag or chapter is simply skipped: the app must not break on missing ids.
  return ids.map((id) => map.get(id)).filter((x): x is T => x !== undefined);
}

function toSource(source: ContentSourceRow, lk: ProblemLookups): SourceRef {
  return {
    type: source.originType,
    license: source.licenseId === null ? null : (lk.licenses.get(source.licenseId) ?? null),
    // OWN has no stored citation: the frontend builds it from `author`.
    // citation_audience only matters for anonymous share-code views (Phase C);
    // every caller of these endpoints is a logged-in teacher.
    citation: source.originType === 'OWN' ? null : source.sourceCitationText,
    licenseNote: source.licenseNote,
    showInWeb: source.showInWeb,
    showInPdf: source.showInPdf,
  };
}

/** Student view: no licence note or display flags, and a teacher-only citation is left out entirely. */
function toSharedSource(source: ContentSourceRow, lk: ProblemLookups): SharedSource {
  return {
    type: source.originType,
    license: source.licenseId === null ? null : (lk.licenses.get(source.licenseId) ?? null),
    ...(source.citationAudience === 'PUBLIC' && {
      citation: source.originType === 'OWN' ? null : source.sourceCitationText,
    }),
  };
}

/**
 * A problem as students see it through a student link. Built field by field (not from toListItem), so a
 * new field on problems never reaches students by accident; there is deliberately no `result`.
 */
export function toSharedProblem(row: ProblemRow, children: ProblemRow[], lk: ProblemDetailLookups): SharedProblem {
  return {
    id: encodeId(row.id),
    name: row.name,
    assignment: row.assignment,
    difficulty: row.difficulty,
    author: lk.users.get(row.authorId) ?? { id: encodeId(row.authorId), displayName: '?' },
    source: toSharedSource(row.source, lk),
    attachments: lk.attachments.get(row.id) ?? [],
    children: children.map((c) => ({
      id: encodeId(c.id),
      name: c.name,
      assignment: c.assignment,
      attachments: lk.attachments.get(c.id) ?? [],
    })),
  };
}

export function toListItem(row: ProblemRow, lk: ProblemLookups): ProblemListItem {
  return {
    id: encodeId(row.id),
    name: row.name,
    assignment: row.assignment,
    result: row.result,
    language: row.languageCode,
    difficulty: row.difficulty,
    author: lk.users.get(row.authorId) ?? { id: encodeId(row.authorId), displayName: '?' },
    tags: pick(row.tagIds, lk.tags),
    chapters: pick(row.chapterIds, lk.chapters),
    childCount: lk.childCounts.get(row.id) ?? 0,
  };
}

export function toDetailCore(row: ProblemRow, lk: ProblemDetailLookups): ProblemDetailCore {
  return {
    ...toListItem(row, lk),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    source: toSource(row.source, lk),
    attachments: lk.attachments.get(row.id) ?? [],
  };
}

/** A set child carries its own lockVersion, for its author only (R-008). */
function toChild(row: ProblemRow, lk: ProblemDetailLookups, viewerId: number): ProblemDetailCore {
  return { ...toDetailCore(row, lk), ...(row.authorId === viewerId && { lockVersion: row.lockVersion }) };
}

/** `publication` undefined = left out (not the author, or not a working row), null = never published. */
export function toDetail(
  row: ProblemRow,
  children: ProblemRow[],
  lk: ProblemDetailLookups,
  viewerId: number,
  publication?: Publication | null,
): ProblemDetail {
  const authorOnly =
    row.authorId === viewerId
      ? {
          status: row.publishStatus,
          version: row.version,
          lockVersion: row.lockVersion,
          originalId: encodeNullableId(row.originalProblemId),
          ...(publication !== undefined && { publication }),
        }
      : {};
  return {
    ...toDetailCore(row, lk),
    ...authorOnly,
    parentId: encodeNullableId(row.parentId),
    children: children.map((c) => toChild(c, lk, viewerId)),
  };
}
