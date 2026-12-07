<script setup lang="ts">
import { ref, watch } from 'vue'

import MarkdownViewer from '../../../../../shared/ui/renderers/MarkdownViewer.vue'
import { useFormulaInsert } from '../../composables/useFormulaInsert'
import type { GeoGebraExport } from '../../composables/useGeoGebra'
import { useMarkdownEditor, type EditorViewMode } from '../../composables/useMarkdownEditor'
import { IMAGE_ALIGN_OPTIONS, IMAGE_WIDTH_PRESETS } from '../../lib/imageTag'

import EditorModal from './EditorModal.vue'
import FormulaEditor from './FormulaEditor.vue'
import GeoGebraModal from './GeoGebraModal.vue'

/**
 * One problem statement (or one subproblem) as a Markdown + KaTeX canvas.
 *
 * It is ready to type in as soon as it is on screen. Formulas, images and
 * GeoGebra graphs are inserted at the cursor:
 *
 *   formula   $...$ / $$...$$
 *   image     ![Alt|width|align](img:<id>)   (paste, drop or the toolbar button)
 *
 * Extra buttons of the parent (e.g. "Přidat podúlohu") go into the `toolbar` slot.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string
    label?: string
    placeholder?: string
  }>(),
  {
    label: 'Zadání',
    placeholder: 'Pište zde. Vzorce: $x^2 + 1$, obrázek vložíte Ctrl+V nebo přetažením.',
  },
)

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

// A local copy that is updated synchronously: the editor composable reads the
// text again right after it wrote it (two uploads can finish in one tick).
const text = ref(props.modelValue)

watch(
  () => props.modelValue,
  (value) => {
    if (value !== text.value) text.value = value
  },
)

function setText(value: string) {
  text.value = value
  emit('update:modelValue', value)
}

const area = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const editor = useMarkdownEditor(area, () => text.value, setText)
const { viewMode, pendingImages, activeImage, uploading, uploadError, isDraggingFiles } = editor

const {
  open: formulaOpen,
  draft: formulaDraft,
  start: startFormula,
  confirm: confirmFormula,
  cancel: cancelFormula,
} = useFormulaInsert(area, () => text.value, setText)

const geogebraOpen = ref(false)

const viewModes: { value: EditorViewMode; label: string }[] = [
  { value: 'source', label: 'Zdroj' },
  { value: 'rendered', label: 'Náhled' },
]

function onInput(event: Event) {
  setText((event.target as HTMLTextAreaElement).value)
  editor.syncCaret()
}

function onFilePicked(event: Event) {
  const input = event.target as HTMLInputElement

  editor.pickImages(input.files)
  input.value = '' // the same file can be picked again
}

// `xml` (the GeoGebra construction) is not stored yet: POST /assets accepts nothing but the file.
function onGeoGebraConfirm({ file }: GeoGebraExport) {
  void editor.insertImageFile(file, { alt: 'Graf' })
}
</script>

<template>
  <div class="md-editor">
    <div class="md-toolbar" role="toolbar" aria-label="Nástroje editoru">
      <!-- mousedown.prevent keeps the focus (and the selection) in the textarea. -->
      <div class="md-group">
        <button
          type="button"
          title="Tučně (Ctrl+B)"
          aria-label="Tučně"
          :disabled="viewMode !== 'source'"
          @mousedown.prevent
          @click="editor.bold()"
        >
          <strong>B</strong>
        </button>

        <button
          type="button"
          title="Kurzíva (Ctrl+I)"
          aria-label="Kurzíva"
          :disabled="viewMode !== 'source'"
          @mousedown.prevent
          @click="editor.italic()"
        >
          <em>I</em>
        </button>

        <button
          type="button"
          title="Odrážky"
          aria-label="Odrážky"
          :disabled="viewMode !== 'source'"
          @mousedown.prevent
          @click="editor.bulletList()"
        >
          • Seznam
        </button>

        <button
          type="button"
          title="Číslovaný seznam"
          aria-label="Číslovaný seznam"
          :disabled="viewMode !== 'source'"
          @mousedown.prevent
          @click="editor.numberedList()"
        >
          1. Seznam
        </button>
      </div>

      <div class="md-group">
        <button
          type="button"
          title="Vzorec v textu: $…$"
          aria-label="Vzorec v textu"
          :disabled="viewMode !== 'source'"
          @mousedown.prevent
          @click="editor.inlineMath()"
        >
          $…$
        </button>

        <button
          type="button"
          title="Vzorec na samostatném řádku: $$…$$"
          aria-label="Vzorec na samostatném řádku"
          :disabled="viewMode !== 'source'"
          @mousedown.prevent
          @click="editor.displayMath()"
        >
          $$…$$
        </button>

        <button
          type="button"
          title="Vložit vzorec (klávesnice nebo LaTeX)"
          :disabled="viewMode !== 'source'"
          @click="startFormula"
        >
          ∑ Vzorec
        </button>
      </div>

      <div class="md-group">
        <button
          type="button"
          title="Vložit obrázek"
          :disabled="viewMode !== 'source'"
          @click="fileInput?.click()"
        >
          Obrázek
        </button>

        <button
          type="button"
          title="Nakreslit graf v GeoGebře"
          :disabled="viewMode !== 'source'"
          @click="geogebraOpen = true"
        >
          GeoGebra
        </button>
      </div>

      <slot name="toolbar" />

      <div class="md-segmented" role="group" aria-label="Zobrazení">
        <button
          v-for="mode in viewModes"
          :key="mode.value"
          type="button"
          :class="{ 'md-segmented__item--active': viewMode === mode.value }"
          :aria-pressed="viewMode === mode.value"
          @click="viewMode = mode.value"
        >
          {{ mode.label }}
        </button>
      </div>

      <input
        ref="fileInput"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        hidden
        @change="onFilePicked"
      />
    </div>

    <!-- Size and alignment of the image at the cursor. -->
    <div v-if="activeImage" class="md-image-bar" role="group" aria-label="Obrázek">
      <span class="md-image-bar__title">Obrázek</span>

      <div class="md-group">
        <button
          v-for="preset in IMAGE_WIDTH_PRESETS"
          :key="preset.value"
          type="button"
          :class="{ 'is-active': activeImage.width === preset.value }"
          :title="`Šířka ${preset.value}`"
          @mousedown.prevent
          @click="editor.setImageWidth(preset.value)"
        >
          {{ preset.label }}
        </button>
      </div>

      <div class="md-group">
        <button
          v-for="option in IMAGE_ALIGN_OPTIONS"
          :key="option.value"
          type="button"
          :class="{ 'is-active': activeImage.align === option.value }"
          @mousedown.prevent
          @click="editor.setImageAlign(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <textarea
      v-show="viewMode === 'source'"
      ref="area"
      class="md-textarea"
      :class="{ 'md-textarea--dragging': isDraggingFiles }"
      :value="text"
      :placeholder="placeholder"
      :aria-label="label"
      spellcheck="false"
      rows="8"
      @input="onInput"
      @click="editor.syncCaret()"
      @keyup="editor.syncCaret()"
      @focus="editor.syncCaret()"
      @keydown="editor.onKeydown"
      @paste="editor.onPaste"
      @dragover="editor.onDragOver"
      @dragleave="editor.onDragLeave"
      @drop="editor.onDrop"
    />

    <div v-if="viewMode === 'rendered'" class="md-rendered" aria-live="polite">
      <MarkdownViewer v-if="text.trim()" :source="text" :pending-images="pendingImages" />

      <p v-else class="md-empty">Zatím tu není nic k zobrazení.</p>
    </div>

    <p v-if="uploading > 0" class="md-status" role="status">Nahrávám obrázek…</p>

    <p v-if="uploadError" class="md-error" role="alert">{{ uploadError }}</p>

    <EditorModal :open="formulaOpen" title="Vložit vzorec" @close="cancelFormula">
      <FormulaEditor v-model="formulaDraft" @confirm="confirmFormula" @cancel="cancelFormula" />
    </EditorModal>

    <GeoGebraModal v-model:open="geogebraOpen" @confirm="onGeoGebraConfirm" />
  </div>
</template>

<style scoped>
.md-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.md-toolbar,
.md-image-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.md-image-bar {
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-tint);
}

.md-image-bar__title {
  font-weight: 600;
}

.md-group {
  display: flex;
  gap: 4px;
}

.md-toolbar button,
.md-image-bar button {
  padding: 6px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-ink);
  font: inherit;
  cursor: pointer;
}

.md-toolbar button:hover:not(:disabled),
.md-image-bar button:hover {
  background: var(--color-tint);
}

.md-toolbar button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.md-image-bar button.is-active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-on-primary);
}

/* Source | Rendered, pushed to the right end of the toolbar. */
.md-segmented {
  display: inline-flex;
  margin-left: auto;
}

.md-segmented button {
  border-radius: 0;
}

.md-segmented button:first-child {
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);
}

.md-segmented button:last-child {
  margin-left: -1px;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.md-segmented .md-segmented__item--active {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: #fff;
}

.md-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 9rem;
  padding: 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-ink);
  font: inherit;
  line-height: 1.5;
  resize: vertical;
  /* Grows with the text where the browser supports it. */
  field-sizing: content;
}

.md-textarea--dragging {
  border-color: var(--color-primary);
  outline: 2px dashed var(--color-primary);
  outline-offset: 2px;
}

.md-rendered {
  min-height: 9rem;
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  font-family: var(--font-problem);
}

.md-empty,
.md-status {
  margin: 0;
  color: var(--color-muted);
}

.md-error {
  margin: 0;
  color: #991b1b;
}
</style>
