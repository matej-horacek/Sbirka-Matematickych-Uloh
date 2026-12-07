import { computed, nextTick, onScopeDispose, reactive, ref, type Ref } from 'vue'

import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, imagesApi } from '../api/imagesApi'
import {
  TEMP_ID_PREFIX,
  findImageAt,
  formatImageTag,
  placeholderTag,
  removeTempImage,
  replaceTempImage,
  type TagEdit,
} from '../lib/imageTag'

import type { ImageAlign } from '../../../../shared/lib/markdownRenderer'

export type EditorViewMode = 'source' | 'rendered'

export interface InsertImageOptions {
  /** Alt text for the finished tag (default: the file name without extension). */
  alt?: string
}

/**
 * Everything the Markdown editor does with its textarea: inserting syntax at
 * the cursor, toolbar formatting, the Source / Rendered switch and the image
 * pipeline (paste, drop, file picker, GeoGebra PNG).
 *
 * `getMarkdown` has to return the CURRENT text synchronously, also right after
 * `setMarkdown` was called (the component keeps a local ref for that), because
 * two uploads can finish within the same tick.
 *
 * Images are never embedded as Base64. On paste/drop/pick:
 *   1. a `blob:` URL is made and kept in `pendingImages` (instant preview),
 *   2. `![Uploading...](img:temp_<uuid>)` is inserted at the cursor,
 *   3. the file is uploaded (POST /assets) and returns the Asset (`{ id, … }`),
 *   4. `img:temp_<uuid>` becomes `img:<id>` and `pendingImages[id]` gets the same
 *      blob URL, so the picture does not flicker when the real URL takes over.
 */
export function useMarkdownEditor(
  area: Ref<HTMLTextAreaElement | null>,
  getMarkdown: () => string,
  setMarkdown: (value: string) => void,
) {
  const viewMode = ref<EditorViewMode>('source')

  /** image id (or temp id) -> blob: URL, for instant previews. */
  const pendingImages = reactive<Record<string, string>>({})
  const uploading = ref(0)
  const uploadError = ref<string | null>(null)
  const isDraggingFiles = ref(false)

  /** Last known caret position; also valid while the textarea is not focused. */
  const caret = ref(0)

  const blobUrls = new Set<string>()

  onScopeDispose(() => {
    for (const url of blobUrls) URL.revokeObjectURL(url)
    blobUrls.clear()
  })

  // ---------------------------------------------------------------------------
  // Cursor and text edits
  // ---------------------------------------------------------------------------

  function selection() {
    const text = getMarkdown()
    const el = area.value
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? start

    return { text, start, end }
  }

  function syncCaret() {
    caret.value = area.value?.selectionStart ?? caret.value
  }

  /**
   * Replaces text[start, end) and puts the selection where the caller wants it.
   * Resolves once the textarea shows the new text, so the next edit can read
   * the right selection.
   */
  async function replace(
    start: number,
    end: number,
    insert: string,
    selectStart = start + insert.length,
    selectEnd = selectStart,
  ) {
    const text = getMarkdown()
    setMarkdown(text.slice(0, start) + insert + text.slice(end))
    caret.value = selectEnd

    await nextTick()

    const el = area.value
    if (!el) return

    el.focus()
    el.setSelectionRange(selectStart, selectEnd)
  }

  function insertText(text: string) {
    const { start, end } = selection()
    return replace(start, end, text)
  }

  /** `**bold**`: wraps the selection, or leaves the caret between the markers. */
  function wrapSelection(before: string, after = before) {
    const { text, start, end } = selection()
    const selected = text.slice(start, end)

    return replace(
      start,
      end,
      before + selected + after,
      start + before.length,
      start + before.length + selected.length,
    )
  }

  /** Puts a prefix in front of every line the selection touches. */
  function prefixLines(prefix: (lineIndex: number) => string) {
    const { text, start, end } = selection()

    // A selection that ends right after a line break does not include the next line.
    const effectiveEnd = end > start && text[end - 1] === '\n' ? end - 1 : end

    const lineStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1
    const nextBreak = text.indexOf('\n', effectiveEnd)
    const lineEnd = nextBreak === -1 ? text.length : nextBreak

    const block = text
      .slice(lineStart, lineEnd)
      .split('\n')
      .map((line, index) => prefix(index) + line)
      .join('\n')

    return replace(lineStart, lineEnd, block, lineStart, lineStart + block.length)
  }

  const bold = () => wrapSelection('**')
  const italic = () => wrapSelection('*')
  const inlineMath = () => wrapSelection('$')
  const bulletList = () => prefixLines(() => '- ')
  const numberedList = () => prefixLines((index) => `${index + 1}. `)

  /** `$$ ... $$` on lines of its own, so it renders as display math. */
  function displayMath() {
    const { text, start, end } = selection()
    const selected = text.slice(start, end)

    const before = `${start > 0 && text[start - 1] !== '\n' ? '\n' : ''}$$\n`
    const after = `\n$$${end < text.length && text[end] !== '\n' ? '\n' : ''}`

    return replace(
      start,
      end,
      before + selected + after,
      start + before.length,
      start + before.length + selected.length,
    )
  }

  /** Ctrl/Cmd + B and I, like in a word processor. */
  function onKeydown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return

    if (event.key === 'b') {
      event.preventDefault()
      void bold()
    } else if (event.key === 'i') {
      event.preventDefault()
      void italic()
    }
  }

  // ---------------------------------------------------------------------------
  // Size and alignment of the image at the caret
  // ---------------------------------------------------------------------------

  /** The image tag the caret is in or right behind (Source view only). */
  const activeImage = computed(() =>
    viewMode.value === 'source' ? findImageAt(getMarkdown(), caret.value) : null,
  )

  function setImageWidth(width: string | null) {
    return applyImageFormat({ width })
  }

  function setImageAlign(align: ImageAlign | null) {
    return applyImageFormat({ align })
  }

  function applyImageFormat(patch: { width?: string | null; align?: ImageAlign | null }) {
    const image = activeImage.value
    if (!image) return

    const tag = formatImageTag({ ...image, ...patch })
    return replace(image.start, image.end, tag, image.start + tag.length)
  }

  // ---------------------------------------------------------------------------
  // Image pipeline
  // ---------------------------------------------------------------------------

  /** Applies an edit that was computed later (after an upload) and keeps the caret in place. */
  function applyTagEdit(edit: TagEdit | null) {
    if (!edit) return

    const el = area.value
    const focused = el != null && document.activeElement === el
    const pos = focused ? el.selectionStart : caret.value

    const delta = edit.newEnd - edit.oldEnd
    const next = pos >= edit.oldEnd ? pos + delta : pos > edit.start ? edit.newEnd : pos

    setMarkdown(edit.markdown)
    caret.value = next

    if (el != null && focused) {
      void nextTick(() => el.setSelectionRange(next, next))
    }
  }

  function fileBaseName(file: File): string {
    return file.name.replace(/\.[^.]+$/, '') || 'Obrázek'
  }

  /**
   * Puts the placeholder at the cursor and starts the upload. Resolves as soon
   * as the placeholder is in the text; `done` resolves when the upload is over.
   * (Several files go in one after another, so each one gets its own cursor spot.)
   */
  async function queueImage(
    file: File,
    options: InsertImageOptions = {},
  ): Promise<{ done: Promise<void> }> {
    const tempId = `${TEMP_ID_PREFIX}${crypto.randomUUID()}`
    const blobUrl = URL.createObjectURL(file)

    blobUrls.add(blobUrl)
    pendingImages[tempId] = blobUrl

    await insertText(placeholderTag(tempId))

    uploading.value++

    const done = (async () => {
      try {
        const { id } = await imagesApi.upload(file)

        pendingImages[id] = blobUrl
        applyTagEdit(
          replaceTempImage(getMarkdown(), tempId, id, options.alt ?? fileBaseName(file)),
        )
      } catch (error) {
        applyTagEdit(removeTempImage(getMarkdown(), tempId))

        URL.revokeObjectURL(blobUrl)
        blobUrls.delete(blobUrl)

        uploadError.value =
          error instanceof Error && error.message
            ? error.message
            : 'Obrázek se nepodařilo nahrát.'
      } finally {
        delete pendingImages[tempId]
        uploading.value--
      }
    })()

    return { done }
  }

  /** One image (also used for the PNG exported from GeoGebra). Resolves after the upload. */
  async function insertImageFile(file: File, options: InsertImageOptions = {}) {
    const files = validImages([file])
    const [valid] = files
    if (!valid) return

    const { done } = await queueImage(valid, options)
    await done
  }

  async function insertImageFiles(files: File[]) {
    const jobs: Promise<void>[] = []

    for (const file of validImages(files)) {
      jobs.push((await queueImage(file)).done)
    }

    await Promise.all(jobs)
  }

  function validImages(files: File[]): File[] {
    uploadError.value = null

    const images = files.filter((file) =>
      (ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type),
    )

    if (images.length < files.length) {
      uploadError.value = 'Vložit lze pouze obrázky PNG, JPEG nebo WebP.'
    }

    return images.filter((file) => {
      if (file.size <= MAX_IMAGE_BYTES) return true

      uploadError.value = `Obrázek „${file.name}“ je větší než ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`
      return false
    })
  }

  /** The "Vložit obrázek" button (hidden <input type="file">). */
  function pickImages(files: FileList | null) {
    if (!files?.length) return
    void insertImageFiles(Array.from(files))
  }

  function onPaste(event: ClipboardEvent) {
    const data = event.clipboardData
    if (!data?.files.length) return

    // Text wins when both are there (copying from Word or a web page brings a
    // picture AND text); a screenshot or "Copy image" has no text.
    if (data.getData('text/plain')) return

    // Unsupported types are reported by insertImageFiles.
    const images = Array.from(data.files).filter((file) => file.type.startsWith('image/'))
    if (images.length === 0) return

    event.preventDefault()
    void insertImageFiles(images)
  }

  function hasFiles(event: DragEvent): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files')
  }

  function onDragOver(event: DragEvent) {
    if (!hasFiles(event)) return

    event.preventDefault()
    isDraggingFiles.value = true
  }

  function onDragLeave() {
    isDraggingFiles.value = false
  }

  /** The image goes in at the text cursor (a textarea cannot map the drop point to a position). */
  function onDrop(event: DragEvent) {
    isDraggingFiles.value = false

    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length === 0) return

    // Always prevented, or the browser would open the dropped file.
    event.preventDefault()
    void insertImageFiles(files)
  }

  return {
    viewMode,
    pendingImages,
    uploading,
    uploadError,
    isDraggingFiles,
    activeImage,

    syncCaret,
    insertText,

    bold,
    italic,
    bulletList,
    numberedList,
    inlineMath,
    displayMath,
    onKeydown,

    setImageWidth,
    setImageAlign,

    insertImageFile,
    pickImages,
    onPaste,
    onDragOver,
    onDragLeave,
    onDrop,
  }
}
