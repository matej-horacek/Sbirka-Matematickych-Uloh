import MarkdownIt from 'markdown-it'
import { katex } from '@mdit/plugin-katex'

// -----------------------------------------------------------------------------
// The ONE shared Markdown + KaTeX renderer.
//
// Used by the editor's "Rendered" view, by the problem cards and by the A4
// worksheet assembler, so a problem looks the same everywhere.
//
// Images are stored in the Markdown as pointers, never as Base64:
//
//     ![Alt text|width|align](img:<id>)
//     ![Circle diagram|60%|center](img:9f8a2b)
//
// `width` is a CSS length (usually a percentage, so the image scales with the
// column of the worksheet) and `align` is left | center | right. Both are
// optional and validated here, so nothing user-typed ends up in `style=""`.
// -----------------------------------------------------------------------------

export type ImageAlign = 'left' | 'center' | 'right'

export interface MarkdownEnv {
  /**
   * Local `blob:` previews of images that are still uploading or were uploaded
   * in this editing session: image id (or `temp_<uuid>`) -> blob URL.
   * Gives an instant preview and zero flicker when the real id arrives.
   */
  pendingImages?: Record<string, string>
}

export const IMAGE_SRC_PREFIX = 'img:'

const IMAGE_ALIGNMENTS: readonly ImageAlign[] = ['left', 'center', 'right']

/** Percentages (the default) or a plain CSS length. Anything else is dropped. */
const SAFE_WIDTH =
  /^(?:\d{1,3}(?:\.\d{1,2})?%|\d{1,4}(?:\.\d{1,2})?(?:mm|cm|pt|px|em|rem))$/

export function isImageAlign(value: string): value is ImageAlign {
  return (IMAGE_ALIGNMENTS as readonly string[]).includes(value)
}

export function isSafeImageWidth(value: string): boolean {
  return SAFE_WIDTH.test(value)
}

/**
 * URL of an uploaded image (GET /assets/{id}/content, only its uploader can read it for now).
 * The API says `contentUrl` is built by the server, but the Markdown only keeps the id, so the
 * path is built here, in this ONE place. Change it here when the files move (e.g. to R2).
 */
export function imageUrl(id: string): string {
  return `/api/v1/assets/${encodeURIComponent(id)}/content`
}

export interface ParsedImageAlt {
  alt: string
  width: string | null
  align: ImageAlign | null
}

/** "Circle diagram|60%|center" -> { alt, width, align }. Invalid parts become null. */
export function parseImageAlt(raw: string): ParsedImageAlt {
  const [alt = '', width = '', align = ''] = raw.split('|').map((part) => part.trim())

  return {
    alt,
    width: isSafeImageWidth(width) ? width : null,
    align: isImageAlign(align) ? align : null,
  }
}

const ALIGN_STYLE: Record<ImageAlign, string> = {
  left: 'display:block;margin-left:0;margin-right:auto',
  center: 'display:block;margin-left:auto;margin-right:auto',
  right: 'display:block;margin-left:auto;margin-right:0',
}

function createMarkdown(): MarkdownIt {
  // `html: false` (the default, stated on purpose): raw HTML in the Markdown is
  // escaped, so the output is safe to put into v-html.
  const md = new MarkdownIt({ html: false })

  md.use(katex, { delimiters: 'all', throwOnError: false })

  md.renderer.rules.image = (tokens, idx, _options, env: MarkdownEnv | undefined) => {
    const token = tokens[idx]!
    const rawSrc = token.attrGet('src') ?? ''

    let src = rawSrc

    if (rawSrc.startsWith(IMAGE_SRC_PREFIX)) {
      const id = rawSrc.slice(IMAGE_SRC_PREFIX.length)
      src = env?.pendingImages?.[id] ?? imageUrl(id)
    }

    // `token.content` is the raw alt text, pipes included.
    const { alt, width, align } = parseImageAlt(token.content)

    const style = [
      width ? `width:${width}` : '',
      'max-width:100%',
      'height:auto',
      'break-inside:avoid',
      align ? ALIGN_STYLE[align] : '',
    ]
      .filter(Boolean)
      .join(';')

    const title = token.attrGet('title')
    const e = md.utils.escapeHtml

    return (
      `<img src="${e(src)}" alt="${e(alt)}"` +
      (title ? ` title="${e(title)}"` : '') +
      (align ? ` class="img-${align}"` : '') +
      ` style="${style}" loading="lazy">`
    )
  }

  return md
}

const md = createMarkdown()

export function renderMarkdown(source: string, env: MarkdownEnv = {}): string {
  return md.render(source ?? '', env)
}
