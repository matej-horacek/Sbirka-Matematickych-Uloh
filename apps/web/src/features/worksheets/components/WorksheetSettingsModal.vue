<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'

import { useAuthStore } from '@/features/auth/stores/authStore'
import { useUserProblemsStore } from '@/features/editor/stores/userProblems'
import type { Sqid } from '@/features/editor/types'

import { printComponent } from '../../../../shared/lib/printComponent'

import { toWorksheetDraft, worksheetsApi } from '../api/worksheetsApi'
import { authorName } from '../lib/formatAuthor'
import { createEmptyWorksheetDraft } from '../lib/createEmptyWorksheetDraft'
import type { WorksheetDetail, WorksheetDraft } from '../types'
import WorksheetDifficultyPicker from './WorksheetDifficultyPicker.vue'
import WorksheetOptionSelect from './WorksheetOptionSelect.vue'
import WorksheetPaper from './WorksheetPaper.vue'
import WorksheetShareModal from './WorksheetShareModal.vue'
import WorksheetSwitch from './WorksheetSwitch.vue'

// The window on the /worksheets page: the details of one worksheet (or of a new
// one). It loads the worksheet itself and saves its own changes, so the user can
// look, change something and stay on the list, or go on to the editor.
//
//   Uložit      saves the changes and closes the window
//   Pokračovat  saves the changes (if there are any) and opens the editor
//   ✕ / Esc     closes without saving (asks first when something was changed)
//
// A new worksheet is created (empty) the first time it is saved.
const props = defineProps<{
  /** null = a new worksheet. */
  worksheetId: Sqid | null
}>()

const emit = defineEmits<{
  /** The worksheet was created or changed; the list can show the new details. */
  saved: [worksheet: WorksheetDetail]
  /** "Pokračovat": open the editor for this worksheet. */
  edit: [id: Sqid]
}>()

const open = defineModel<boolean>('open', { required: true })

const dialog = ref<HTMLDialogElement | null>(null)
const draft = reactive<WorksheetDraft>(createEmptyWorksheetDraft())
const status = ref<'loading' | 'ready' | 'error'>('ready')
const error = ref<string | null>(null)
const isSaving = ref(false)
const isSharing = ref(false)

const isNew = computed(() => props.worksheetId === null)

// ---------- author ----------
// A saved worksheet has its author from the API. A new one has none yet, and
// its author will be the logged-in user, so that name is shown right away.

const auth = useAuthStore()

const authorLabel = computed(() => {
  const loggedIn = (auth as unknown as { user?: object | null }).user
  return authorName(draft.author ?? loggedIn) || '—'
})

// ---------- okruhy and štítky on offer ----------
// Taken from the user's own problems (loaded the first time the window opens).
// The dropdown adds whatever the worksheet already has, so nothing picked ever
// disappears from the list.

const userProblems = useUserProblemsStore()
let optionsRequested = false

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()]
}

const chapterOptions = computed(() =>
  uniqueById(userProblems.problems.flatMap((problem) => problem.chapters)),
)
const tagOptions = computed(() =>
  uniqueById(userProblems.problems.flatMap((problem) => problem.tags)),
)

// ---------- preview ----------
// The same A4 sheet the editor shows, scaled down to the width of the left column.

const pageCount = ref(1)

// 1 strana, 2-4 strany, 5+ stran
const previewCaption = computed(() => {
  if (draft.problems.length === 0) return 'Zatím bez úloh'
  if (pageCount.value === 1) return '1 strana'
  if (pageCount.value <= 4) return `${pageCount.value} strany`
  return `${pageCount.value} stran`
})

// ---------- printing ----------
// Prints what the preview shows, unsaved changes included.

function print() {
  void printComponent(
    WorksheetPaper,
    { title: draft.name, problems: draft.problems, layout: draft.layout },
    draft.name,
  )
}

// ---------- loading ----------

// What the fields looked like when the window opened, to tell if anything changed.
function snapshot(): string {
  return JSON.stringify([
    draft.name,
    draft.difficulty,
    draft.chapters.map((chapter) => chapter.id),
    draft.tags.map((tag) => tag.id),
    draft.isPublic,
  ])
}

const initial = ref('')
const isDirty = computed(() => status.value === 'ready' && snapshot() !== initial.value)

let loadToken = 0 // a slow answer for a window that was closed or reopened is ignored

async function prepare() {
  const token = ++loadToken

  error.value = null
  isSaving.value = false
  isSharing.value = false

  if (props.worksheetId === null) {
    Object.assign(draft, createEmptyWorksheetDraft())
    initial.value = snapshot()
    status.value = 'ready'
    return
  }

  status.value = 'loading'

  try {
    const detail = await worksheetsApi.get(props.worksheetId)
    if (token !== loadToken) return

    Object.assign(draft, toWorksheetDraft(detail))
    initial.value = snapshot()
    status.value = 'ready'
  } catch (cause) {
    if (token !== loadToken) return

    status.value = 'error'
    error.value = cause instanceof Error ? cause.message : 'List se nepodařilo načíst.'
  }
}

watch(
  open,
  (isOpen) => {
    if (!isOpen) {
      loadToken++
      return
    }

    if (!optionsRequested) {
      optionsRequested = true
      void userProblems.fetchAll()
    }

    void prepare()
  },
  { immediate: true },
)

// ---------- the <dialog> ----------

onMounted(() => {
  if (open.value) dialog.value?.showModal()
})

watch(
  open,
  (isOpen) => {
    const element = dialog.value
    if (!element) return

    if (isOpen && !element.open) element.showModal()
    if (!isOpen && element.open) element.close()
  },
  { flush: 'post' },
)

// ✕, Esc and a click on the dimmed backdrop (it lands on the <dialog> itself).
function requestClose() {
  if (isSaving.value) return
  if (isDirty.value && !window.confirm('Zahodit neuložené změny?')) return

  open.value = false
}

function onBackdropClick(event: MouseEvent) {
  if (event.target === dialog.value) requestClose()
}

// ---------- saving ----------

const canSave = computed(
  () => status.value === 'ready' && !isSaving.value && (isNew.value || isDirty.value),
)
const canContinue = computed(() => status.value === 'ready' && !isSaving.value)

async function submit(after: 'close' | 'edit') {
  if (status.value !== 'ready' || isSaving.value) return

  error.value = null

  if (!draft.name.trim()) {
    error.value = 'Zadejte název listu.'
    return
  }

  isSaving.value = true

  try {
    let saved: WorksheetDetail | null = null

    if (props.worksheetId === null) saved = await worksheetsApi.create(draft)
    else if (isDirty.value) saved = await worksheetsApi.update(props.worksheetId, draft)

    if (saved) emit('saved', saved)

    const id = saved?.id ?? props.worksheetId
    open.value = false

    if (after === 'edit' && id) emit('edit', id)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'List se nepodařilo uložit.'
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <!-- `close` fires when the dialog closes in any way, which keeps `open` in sync. -->
  <dialog
    ref="dialog"
    class="modal"
    aria-labelledby="worksheet-settings-title"
    @cancel.prevent="requestClose"
    @close="open = false"
    @click="onBackdropClick"
  >
    <div class="modal__box">
      <header class="modal__header">
        <h2 id="worksheet-settings-title">{{ isNew ? 'Nový list' : 'Detail listu' }}</h2>
        <button type="button" class="modal__close" aria-label="Zavřít" @click="requestClose">
          ✕
        </button>
      </header>

      <div class="modal__content">
        <p v-if="status === 'loading'" class="modal__hint">Načítám list...</p>

        <p v-else-if="status === 'error'" class="modal__hint" role="alert">{{ error }}</p>

        <div v-else class="modal__body">
          <aside class="preview" aria-label="Náhled listu">
            <!-- Absolutely placed, so a long worksheet scrolls here and does not stretch the window. -->
            <div class="preview__scroll" tabindex="0">
              <!-- Only while open: a closed dialog has no size to measure. -->
              <WorksheetPaper
                v-if="open"
                :title="draft.name"
                :problems="draft.problems"
                :layout="draft.layout"
                :gutter="12"
                @page-count="pageCount = $event"
              />
            </div>

            <p class="preview__caption">{{ previewCaption }}</p>
          </aside>

          <div class="modal__fields">
            <label class="field">
              <span class="field__label">Název listu</span>
              <input
                v-model="draft.name"
                class="field__input"
                type="text"
                maxlength="255"
                placeholder="Např. Kvadratické rovnice – opakování"
                autocomplete="off"
                autofocus
                @keydown.enter.prevent="submit('edit')"
              />
            </label>

            <div class="field">
              <span class="field__label">Autor</span>
              <span class="field__static">{{ authorLabel }}</span>
            </div>

            <div class="field">
              <span class="field__label">Okruhy a štítky</span>

              <div class="field__row">
                <WorksheetOptionSelect
                  v-model="draft.chapters"
                  label="Okruhy"
                  :options="chapterOptions"
                  empty-text="Okruhy se nabízejí podle vašich úloh. Zatím žádné nemáte."
                />

                <WorksheetOptionSelect
                  v-model="draft.tags"
                  label="Štítky"
                  :options="tagOptions"
                  empty-text="Štítky se nabízejí podle vašich úloh. Zatím žádné nemáte."
                />
              </div>
            </div>

            <div class="field__pair">
              <div class="field">
                <span class="field__label">Obtížnost</span>
                <WorksheetDifficultyPicker v-model="draft.difficulty" />
              </div>

              <div class="field">
                <span class="field__label">Viditelnost</span>

                <WorksheetSwitch v-model="draft.isPublic">
                  {{ draft.isPublic ? 'Veřejný' : 'Soukromý' }}
                </WorksheetSwitch>
              </div>
            </div>
          </div>
        </div>
      </div>

      <footer class="modal__footer">
        <div v-if="status === 'ready'" class="modal__share">
          <button type="button" class="btn share" :disabled="!draft.id" @click="isSharing = true">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="3.5" r="1.8" />
              <circle cx="4" cy="8" r="1.8" />
              <circle cx="12" cy="12.5" r="1.8" />
              <path d="M5.7 7.1l4.6-2.7M5.7 8.9l4.6 2.7" />
            </svg>
            Sdílet list
          </button>

          <button type="button" class="btn share" :disabled="!draft.problems.length" @click="print">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4.5 6V2h7v4M4.5 12H2.5V6h11v6h-2M4.5 9.5h7V14h-7z" />
            </svg>
            Tisk
          </button>

          <span v-if="!draft.id" class="share__hint">
            Nejdřív list uložte.
          </span>
        </div>

        <p v-if="status === 'ready' && error" class="modal__error" role="alert">{{ error }}</p>

        <div class="modal__actions">
          <button type="button" class="btn" :disabled="!canSave" @click="submit('close')">
            {{ isSaving ? 'Ukládám…' : 'Uložit' }}
          </button>

          <button
            type="button"
            class="btn btn--primary"
            :disabled="!canContinue"
            @click="submit('edit')"
          >
            Upravit
          </button>
        </div>
      </footer>
    </div>
  </dialog>

  <WorksheetShareModal
    v-if="draft.id"
    v-model:open="isSharing"
    :worksheet-id="draft.id"
    :worksheet-name="draft.name"
  />
</template>

<style scoped>
.modal {
  width: min(60rem, calc(100vw - 2rem));
  padding: 0;
  /* The dropdowns of okruhy and štítky open over the edge of the box, not inside a scroll area. */
  overflow: visible;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 0;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-pop);
}

.modal::backdrop {
  background: rgba(6, 30, 38, 0.5);
}

.modal__box {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 2rem);
  border-radius: inherit;
}

.modal__header,
.modal__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.5rem;
}

.modal__header {
  border-bottom: 1px solid var(--color-border);
}

.modal__header h2 {
  margin: 0;
  font-size: 1.2rem;
}

.modal__footer {
  flex-wrap: wrap;
  border-top: 1px solid var(--color-border);
}

.modal__close {
  width: 2rem;
  height: 2rem;
  background: none;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
}

.modal__close:hover {
  background: var(--color-tint);
}

/* Same height while loading and when loaded, so the window does not jump. */
.modal__content {
  display: flex;
  flex-direction: column;
  min-height: min(30rem, calc(100dvh - 11rem));
}

.modal__hint {
  margin: 0;
  padding: 1.5rem;
  color: var(--color-muted);
}

.modal__body {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: 20rem minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
}

.modal__fields {
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
  min-height: 0;
  padding: 1.25rem 1.5rem 1.5rem;
}

/* Only a short screen scrolls the fields; otherwise a scroll area would clip or
   stretch around the dropdowns that open over it. */
@media (max-height: 42rem) {
  .modal__content {
    flex: 0 1 auto;
    height: 30rem;
    min-height: 0;
  }

  .modal__fields {
    overflow-y: auto;
  }
}

/* ---------- preview ---------- */
.preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--color-tint);
  border-right: 1px solid var(--color-border);
}

.preview__scroll {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  /* A visible scrollbar would narrow the column and rescale the sheet. */
  scrollbar-width: none;
}

.preview__scroll > :deep(.paper) {
  position: absolute;
  inset: 0 0 auto;
  padding: 0.75rem 0;
}

/* The captions are scaled down with the sheet and unreadable here. */
.preview :deep(.paper__caption) {
  display: none;
}

.preview__caption {
  margin: 0;
  padding: 0.35rem;
  color: var(--color-muted);
  font-size: 0.85rem;
  text-align: center;
}

/* A narrow screen has room for the fields only. */
@media (max-width: 48rem) {
  .modal {
    width: min(36rem, calc(100vw - 2rem));
  }

  .modal__body {
    grid-template-columns: minmax(0, 1fr);
  }

  .preview {
    display: none;
  }
}

/* ---------- fields ---------- */
.field {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.4rem;
}

.field__pair {
  display: flex;
  flex-wrap: wrap;
  gap: 1.1rem 2.5rem;
}

.field__label {
  font-size: 0.9rem;
  font-weight: 700;
}

/* Okruhy and štítky each on their own line. */
.field__row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.6rem;
  width: 100%;
}

.field__row > * {
  max-width: 100%;
}

.field__input {
  box-sizing: border-box;
  width: 100%;
  padding: 0.55rem 0.8rem;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  font: inherit;
  font-size: 1.1rem;
}

.field__input::placeholder {
  color: var(--color-muted);
}

.field__input:focus-visible {
  border-color: var(--color-primary);
  outline: none;
  box-shadow: 0 0 0 3px var(--color-primary-soft);
}

.field__static {
  color: var(--color-muted);
}

/* ---------- share (placeholder) ---------- */
.modal__share {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.share {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.share__hint {
  color: var(--color-muted);
  font-size: 0.9rem;
}

/* ---------- footer ---------- */
.modal__error {
  flex: 1 1 auto;
  margin: 0;
  color: #991b1b;
  font-size: 0.9rem;
  font-weight: 600;
}

.modal__actions {
  display: flex;
  flex: none;
  gap: 0.5rem;
  margin-left: auto;
}

.btn {
  padding: 0.55rem 1.4rem;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.btn:hover:not(:disabled) {
  background: var(--color-tint);
}

.btn--primary {
  color: var(--color-on-primary);
  background: var(--color-primary);
  border-color: var(--color-primary);
  font-weight: 800;
}

.btn--primary:hover:not(:disabled) {
  background: var(--color-primary-hover);
}

.btn:disabled {
  color: var(--color-muted-soft);
  cursor: not-allowed;
}

.btn--primary:disabled {
  color: var(--color-on-primary);
  opacity: 0.55;
}

.btn:focus-visible {
  outline: 3px solid var(--color-accent-ink);
  outline-offset: 3px;
}
</style>