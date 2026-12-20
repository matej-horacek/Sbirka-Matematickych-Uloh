import type { AttachmentData } from '../../problems/repositories/problems.repository.js';

/**
 * What a public copy would look like after a publish, or looks like now. Ids of children, attachment images and
 * worksheet items are PUBLIC ids, so the next state (from the working rows) and the current one (the public copy)
 * compare directly. The problem snapshot is also the content of its revision (D-37).
 */
export interface ProblemSnapshot {
  name: string;
  assignment: string;
  result: string | null;
  languageCode: string | null;
  difficulty: number | null;
  tagIds: number[];
  chapterIds: number[];
  /** Public ids of the set's children, in order. */
  children: number[];
  /** With public image ids, in position order. */
  attachments: AttachmentData[];
}

export interface WorksheetSnapshot {
  name: string;
  languageCode: string | null;
  difficulty: number | null;
  citationDisplay: string;
  tagIds: number[];
  chapterIds: number[];
  /** Public problem ids, in worksheet order. */
  items: number[];
}

/**
 * D-57 (D-15): `content` → version + 1 (copy holders see updateAvailable); `minor` → only tags or chapters
 * changed (minor_version + 1 on a problem, nothing on a worksheet); `none` → the publish is a no-op.
 */
export type Change = 'content' | 'minor' | 'none';

const sameList = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Tags and chapters are a set (their order is by name, D-04), so they are compared sorted. */
const sameSet = (a: number[], b: number[]) =>
  sameList(
    [...a].sort((x, y) => x - y),
    [...b].sort((x, y) => x - y),
  );

const sameAttachments = (a: AttachmentData[], b: AttachmentData[]) =>
  a.length === b.length &&
  a.every(
    (x, i) =>
      x.assetId === b[i].assetId &&
      x.position === b[i].position &&
      x.placement === b[i].placement &&
      x.size === b[i].size,
  );

/** A set's version also goes up when one of its children changed content (`childChanged`). */
export function problemChange(next: ProblemSnapshot, current: ProblemSnapshot, childChanged = false): Change {
  const content =
    childChanged ||
    next.name !== current.name ||
    next.assignment !== current.assignment ||
    next.result !== current.result ||
    next.languageCode !== current.languageCode ||
    next.difficulty !== current.difficulty ||
    !sameList(next.children, current.children) ||
    !sameAttachments(next.attachments, current.attachments);
  if (content) return 'content';
  if (!sameSet(next.tagIds, current.tagIds) || !sameSet(next.chapterIds, current.chapterIds)) return 'minor';
  return 'none';
}

/** D-43: name, difficulty, language and items raise a worksheet's version; tags and chapters don't. */
export function worksheetChange(next: WorksheetSnapshot, current: WorksheetSnapshot): Change {
  const content =
    next.name !== current.name ||
    next.languageCode !== current.languageCode ||
    next.difficulty !== current.difficulty ||
    next.citationDisplay !== current.citationDisplay ||
    !sameList(next.items, current.items);
  if (content) return 'content';
  if (!sameSet(next.tagIds, current.tagIds) || !sameSet(next.chapterIds, current.chapterIds)) return 'minor';
  return 'none';
}
