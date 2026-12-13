<script setup lang="ts">
import { ref, watch } from 'vue'

import MarkdownViewer from '../../../../../shared/ui/renderers/MarkdownViewer.vue'
import { useFormulaInsert } from '../../composables/useFormulaInsert'
import type { GeoGebraExport } from '../../composables/useGeoGebra'
import { useMarkdownEditor } from '../../composables/useMarkdownEditor'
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
const { pendingImages, activeImage, uploading, uploadError, isDraggingFiles } = editor

const {
  open: formulaOpen,
  draft: formulaDraft,
  start: startFormula,
  confirm: confirmFormula,
  cancel: cancelFormula,
} = useFormulaInsert(area, () => text.value, setText)

const geogebraOpen = ref(false)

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
          @mousedown.prevent
          @click="editor.bold()"
        >
          <strong>B</strong>
        </button>

        <button
          type="button"
          title="Kurzíva (Ctrl+I)"
          aria-label="Kurzíva"
          @mousedown.prevent
          @click="editor.italic()"
        >
          <em>I</em>
        </button>

        <button
          type="button"
          title="Odrážky"
          aria-label="Odrážky"
          @mousedown.prevent
          @click="editor.bulletList()"
        >
          • Seznam
        </button>

        <button
          type="button"
          title="Číslovaný seznam"
          aria-label="Číslovaný seznam"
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
          @mousedown.prevent
          @click="editor.inlineMath()"
        >
          $…$
        </button>

        <button
          type="button"
          title="Vzorec na samostatném řádku: $$…$$"
          aria-label="Vzorec na samostatném řádku"
          @mousedown.prevent
          @click="editor.displayMath()"
        >
          $$…$$
        </button>

        <button
          type="button"
          title="Vložit vzorec (klávesnice nebo LaTeX)"
          @click="startFormula"
        >
          ∑ Vzorec
        </button>
      </div>

      <div class="md-group">
        <button
          type="button"
          title="Vložit obrázek"
          @click="fileInput?.click()"
        >
          Obrázek
        </button>

        <button
          type="button"
          title="Nakreslit graf v GeoGebře"
          @click="geogebraOpen = true"
        >
          GeoGebra
        </button>
      </div>

      <slot name="toolbar" />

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

    <!-- Source on the left, live rendering on the right. -->
    <div class="md-panes" :class="{ 'md-panes--dragging': isDraggingFiles }">
      <!-- data-value feeds a hidden copy of the text that sets the height. -->
      <div class="md-source" :data-value="text">
        <textarea
          ref="area"
          class="md-textarea"
          :value="text"
          :placeholder="placeholder"
          :aria-label="label"
          spellcheck="false"
          rows="1"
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
      </div>

      <div class="md-rendered" aria-label="Náhled">
        <MarkdownViewer v-if="text.trim()" :source="text" :pending-images="pendingImages" />

        <p v-else class="md-empty">Zatím tu není nic k zobrazení.</p>
      </div>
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
.md-toolbar :slotted(button),
.md-image-bar button {
  padding: 6px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-ink);
  font: inherit;
  cursor: pointer;
}

.md-toolbar button:hover,
.md-toolbar :slotted(button:hover),
.md-image-bar button:hover {
  background: var(--color-tint);
}

.md-image-bar button.is-active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-on-primary);
}

/* One box, split by a line. It is as tall as the longer of the two halves. */
.md-panes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.md-panes:focus-within {
  border-color: var(--color-primary);
}

.md-panes--dragging {
  outline: 2px dashed var(--color-primary);
  outline-offset: 2px;
}

/* The textarea and the invisible copy of its text share one grid cell, so the
   cell (and with it the textarea) grows with the text in every browser. */
.md-source {
  display: grid;
  min-width: 0;
}

.md-source::after {
  content: attr(data-value) ' ';
  visibility: hidden;
  white-space: pre-wrap;
}

.md-source::after,
.md-textarea {
  grid-area: 1 / 1;
  box-sizing: border-box;
  min-width: 0;
  min-height: 6rem;
  padding: 12px;
  font: inherit;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.md-textarea {
  width: 100%;
  height: 100%;
  overflow: hidden;
  resize: none;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-ink);
}

.md-rendered {
  box-sizing: border-box;
  min-width: 0;
  overflow-x: auto;
  padding: 12px;
  border-left: 1px solid var(--color-border-strong);
  font-family: var(--font-problem);
}

/* No extra space above the first and below the last paragraph. */
.md-rendered :deep(p:first-child) {
  margin-top: 0;
}

.md-rendered :deep(p:last-child) {
  margin-bottom: 0;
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

@media (max-width: 800px) {
  .md-panes {
    grid-template-columns: minmax(0, 1fr);
  }

  .md-rendered {
    min-height: 6rem;
    border-top: 1px solid var(--color-border-strong);
    border-left: 0;
  }
}
</style>
