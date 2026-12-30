import { parseImageAlt, type ImageAlign } from '../../../../shared/lib/markdownRenderer'

// Helpers for the image pointer syntax `![Alt text|width|align](img:<id>)`.
// Pure string functions, so they are easy to test and have no Vue in them.

export const TEMP_ID_PREFIX = 'temp_'
export const UPLOAD_PLACEHOLDER_ALT = 'Uploading...'

/** What a freshly inserted image gets until the teacher picks something else. */
export const DEFAULT_IMAGE_WIDTH = '60%'
export const DEFAULT_IMAGE_ALIGN: ImageAlign = 'center'

export const IMAGE_WIDTH_PRESETS = [
  { label: 'Malý', value: '35%' },
  { label: 'Střední', value: '60%' },
  { label: 'Plná šířka', value: '100%' },
] as const

export const IMAGE_ALIGN_OPTIONS: { label: string; value: ImageAlign }[] = [
  { label: 'Vlevo', value: 'left' },
  { label: 'Na střed', value: 'center' },
  { label: 'Vpravo', value: 'right' },
]

export interface ImageTag {
  /** Offsets of the whole `![...](img:...)` text in the Markdown. */
  start: number
  end: number
  alt: string
  width: string | null
  align: ImageAlign | null
  id: string
}

export interface TagEdit {
  markdown: string
  /** The tag's range before the edit and its end after it. */
  start: number
  oldEnd: number
  newEnd: number
}

const IMAGE_TAG = /!\[([^\]\n]*)\]\(img:([^)\s]+)\)/g

export function findImageTags(markdown: string): ImageTag[] {
  const tags: ImageTag[] = []

  for (const match of markdown.matchAll(IMAGE_TAG)) {
    const start = match.index!

    tags.push({
      start,
      end: start + match[0].length,
      id: match[2]!,
      ...parseImageAlt(match[1]!),
    })
  }

  return tags
}

/**
 * The image the caret is in or right behind. "Right behind" is on purpose:
 * after an insert the caret sits at the end of the tag, which is where the
 * size/alignment presets should show up; typing one more character hides them.
 */
export function findImageAt(markdown: string, caret: number): ImageTag | null {
  return (
    findImageTags(markdown).find((tag) => caret > tag.start && caret <= tag.end) ?? null
  )
}

/** Alt text must not break the tag or the pipe syntax. */
export function cleanAltText(alt: string): string {
  return alt.replace(/[[\]|\n]/g, ' ').replace(/\s+/g, ' ').trim()
}

export function formatImageTag(tag: {
  id: string
  alt: string
  width: string | null
  align: ImageAlign | null
}): string {
  const parts = [cleanAltText(tag.alt), tag.width ?? '', tag.align ?? '']

  // `![Alt](img:x)` instead of `![Alt||](img:x)`, but `![Alt||center](...)` stays.
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop()

  return `![${parts.join('|')}](img:${tag.id})`
}

export function placeholderTag(tempId: string): string {
  return `![${UPLOAD_PLACEHOLDER_ALT}](img:${tempId})`
}

/** Is any image still uploading? (Such a text must not be saved.) */
export function hasPendingUpload(markdown: string): boolean {
  return markdown.includes(`](img:${TEMP_ID_PREFIX}`)
}

function splice(markdown: string, tag: ImageTag, replacement: string): TagEdit {
  return {
    markdown: markdown.slice(0, tag.start) + replacement + markdown.slice(tag.end),
    start: tag.start,
    oldEnd: tag.end,
    newEnd: tag.start + replacement.length,
  }
}

/**
 * The upload finished: `img:temp_<uuid>` becomes `img:<id>`. The placeholder alt
 * text is swapped for a real one, and an image that has no size/alignment yet
 * gets the defaults. Anything the teacher set while it was uploading is kept.
 * Returns null when the placeholder is gone (the teacher deleted it).
 */
export function replaceTempImage(
  markdown: string,
  tempId: string,
  id: string,
  alt: string,
): TagEdit | null {
  const tag = findImageTags(markdown).find((item) => item.id === tempId)
  if (!tag) return null

  const keepAlt = tag.alt !== '' && tag.alt !== UPLOAD_PLACEHOLDER_ALT

  return splice(
    markdown,
    tag,
    formatImageTag({
      id,
      alt: keepAlt ? tag.alt : alt,
      width: tag.width ?? DEFAULT_IMAGE_WIDTH,
      align: tag.align ?? DEFAULT_IMAGE_ALIGN,
    }),
  )
}

/** The upload failed: take the placeholder out again. */
export function removeTempImage(markdown: string, tempId: string): TagEdit | null {
  const tag = findImageTags(markdown).find((item) => item.id === tempId)
  return tag ? splice(markdown, tag, '') : null
}
