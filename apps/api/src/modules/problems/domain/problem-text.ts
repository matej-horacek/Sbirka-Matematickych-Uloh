import MarkdownIt from 'markdown-it';
import { decodeId, encodeId } from '../../../common/utils/ids.js';

// Pure helpers for a problem's text (assignment, result): Markdown in which `![alt|width|align](img:<id>)` shows an
// image of the library. Checking who owns the images needs the database: see ProblemTextService.

const IMAGE_PREFIX = 'img:';
/** An image whose upload never finished; the editor replaces it with the real id. */
const UNFINISHED_PREFIX = 'img:temp_';
/** The same parser as the web app, so both see the same images, however they are written. */
const markdown = new MarkdownIt();

export type TextImage =
  | { kind: 'library'; id: number }
  | { kind: 'unfinished' }
  /** Another website, a data: URL, or an id that can't exist. */
  | { kind: 'invalid'; src: string };

/** Line endings as \n, and without control characters (PostgreSQL can't store NUL at all). Tabs stay. */
export function tidyText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');
}

/** Every image the text shows, in order. One in a code block is text, not an image. */
export function imagesIn(text: string): TextImage[] {
  return markdown
    .parse(text, {})
    .flatMap((block) => block.children ?? [])
    .filter((token) => token.type === 'image')
    .map((token) => toTextImage(String(token.attrGet('src') ?? '')));
}

function toTextImage(src: string): TextImage {
  if (src.startsWith(UNFINISHED_PREFIX)) return { kind: 'unfinished' };
  const id = src.startsWith(IMAGE_PREFIX) ? decodeId(src.slice(IMAGE_PREFIX.length)) : null;
  return id === null ? { kind: 'invalid', src } : { kind: 'library', id };
}

/** Ids of the library images in these texts, each once, in order. */
export function imageIdsIn(...texts: (string | null)[]): number[] {
  const images = texts.flatMap((text) => (text === null ? [] : imagesIn(text)));
  return [...new Set(images.flatMap((image) => (image.kind === 'library' ? [image.id] : [])))];
}

/** Whether someone who can't see the result sees this image: an INLINE one must be in the assignment (D-70). */
export function isShownWithoutResult(assetId: number, placement: string, assignment: string): boolean {
  return placement !== 'INLINE' || imageIdsIn(assignment).includes(assetId);
}

/** Points the images to other ids (a copy shows its own images). Ids that are not in `newIds` stay. */
export function replaceImageIds(text: string, newIds: ReadonlyMap<number, number>): string {
  return text.replace(/\bimg:([A-Za-z0-9]+)/g, (whole, raw: string) => {
    const id = decodeId(raw);
    const next = id === null ? undefined : newIds.get(id);
    return next === undefined ? whole : IMAGE_PREFIX + encodeId(next);
  });
}

/** Takes out the images for which `keep` is false. */
export function removeImages(text: string, keep: (id: number) => boolean): string {
  return text.replace(/!\[[^\]\n]*\]\(img:([^)\s]+)\)/g, (whole, raw: string) => {
    const id = decodeId(raw);
    return id !== null && keep(id) ? whole : '';
  });
}
