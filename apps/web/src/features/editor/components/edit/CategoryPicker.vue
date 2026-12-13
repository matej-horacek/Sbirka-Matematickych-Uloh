<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useCategoriesStore } from '../../stores/categoriesStore'
import type { ChapterRef, TagRef } from '../../types'

/**
 * Puts a problem into chapters (okruhy) and gives it tags (štítky).
 * Only existing ones can be chosen: the API has no way to create new ones.
 * Subproblems inherit both from the main problem.
 */
const props = defineProps<{
  chapters: ChapterRef[]
  tags: TagRef[]
  /** Show the note that subproblems inherit the categories. */
  hasSubproblems?: boolean
}>()

const emit = defineEmits<{
  'update:chapters': [value: ChapterRef[]]
  'update:tags': [value: TagRef[]]
}>()

const categories = useCategoriesStore()

// Only one dropdown is open at a time.
type Panel = 'chapters' | 'tags'

const root = ref<HTMLElement | null>(null)
const openPanel = ref<Panel | null>(null)

function togglePanel(panel: Panel) {
  openPanel.value = openPanel.value === panel ? null : panel
}

function onPointerDown(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) openPanel.value = null
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') openPanel.value = null
}

onMounted(() => {
  void categories.load()
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})

const chapterFilter = ref('')
const tagFilter = ref('')

function normalize(text: string): string {
  // Compare without diacritics and case: "ro" finds "Rovnice", "zlomky" finds "Zlomky".
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

const selectedChapterIds = computed(() => new Set(props.chapters.map((c) => c.id)))
const selectedTagIds = computed(() => new Set(props.tags.map((t) => t.id)))

// Tree rows that match the filter, together with their parents (so the path stays visible).
const visibleChapterRows = computed(() => {
  const query = normalize(chapterFilter.value.trim())
  const rows = categories.chapterRows

  if (!query) return rows

  const keep = new Set<string>()

  rows.forEach((row, index) => {
    if (!normalize(row.chapter.name).includes(query)) return

    keep.add(row.chapter.id)

    // Walk up to the parents: the closest earlier row with a smaller depth.
    let depth = row.depth

    for (let i = index - 1; i >= 0 && depth > 0; i--) {
      const earlier = rows[i]

      if (earlier && earlier.depth < depth) {
        keep.add(earlier.chapter.id)
        depth = earlier.depth
      }
    }
  })

  return rows.filter((row) => keep.has(row.chapter.id))
})

const suggestedTags = computed(() => {
  const query = normalize(tagFilter.value.trim())

  return categories.tags
    .filter((tag) => !selectedTagIds.value.has(tag.id))
    .filter((tag) => !query || normalize(tag.name).includes(query))
    .slice(0, 12)
})

function toggleChapter(chapter: ChapterRef) {
  const { id, name, scope } = chapter

  emit(
    'update:chapters',
    selectedChapterIds.value.has(id)
      ? props.chapters.filter((item) => item.id !== id)
      : [...props.chapters, { id, name, scope }],
  )
}

function addTag(tag: TagRef) {
  emit('update:tags', [...props.tags, { id: tag.id, name: tag.name, scope: tag.scope }])
  tagFilter.value = ''
}

function removeTag(id: string) {
  emit(
    'update:tags',
    props.tags.filter((tag) => tag.id !== id),
  )
}

function removeChapter(id: string) {
  emit(
    'update:chapters',
    props.chapters.filter((chapter) => chapter.id !== id),
  )
}
</script>

<template>
  <div ref="root" class="category-picker" role="group" aria-label="Zařazení úloh">
    <div class="dropdown">
      <button
        type="button"
        class="dropdown__trigger"
        :aria-expanded="openPanel === 'chapters'"
        @click="togglePanel('chapters')"
      >
        Okruhy
        <span v-if="chapters.length" class="dropdown__count">{{ chapters.length }}</span>
        <span aria-hidden="true">▾</span>
      </button>

      <div v-show="openPanel === 'chapters'" class="dropdown__panel">
        <input
          v-model="chapterFilter"
          type="search"
          class="category-input"
          placeholder="Hledat okruh…"
          aria-label="Hledat okruh"
        />

        <div class="chapter-tree">
          <p v-if="categories.status === 'loading'" class="category-hint">
            Načítám okruhy…
          </p>

          <p
            v-else-if="visibleChapterRows.length === 0"
            class="category-hint"
          >
            Žádný okruh nenalezen.
          </p>

          <label
            v-for="row in visibleChapterRows"
            :key="row.chapter.id"
            class="chapter-row"
            :style="{ paddingLeft: `${row.depth * 18 + 6}px` }"
          >
            <input
              type="checkbox"
              :checked="selectedChapterIds.has(row.chapter.id)"
              @change="toggleChapter(row.chapter)"
            />
            {{ row.chapter.name }}
          </label>
        </div>

        <p v-if="hasSubproblems" class="category-hint">
          Podúlohy mají stejné okruhy a štítky jako hlavní úloha.
        </p>
      </div>
    </div>

    <div class="dropdown">
      <button
        type="button"
        class="dropdown__trigger"
        :aria-expanded="openPanel === 'tags'"
        @click="togglePanel('tags')"
      >
        Štítky
        <span v-if="tags.length" class="dropdown__count">{{ tags.length }}</span>
        <span aria-hidden="true">▾</span>
      </button>

      <div v-show="openPanel === 'tags'" class="dropdown__panel">
        <input
          v-model="tagFilter"
          type="search"
          class="category-input"
          placeholder="Hledat štítek…"
          aria-label="Hledat štítek"
        />

        <ul class="chip-list chip-list--suggest">
          <li v-for="tag in suggestedTags" :key="tag.id">
            <button type="button" class="chip chip--add" @click="addTag(tag)">
              + {{ tag.name }}
            </button>
          </li>
        </ul>

        <p
          v-if="
            categories.status === 'ready' &&
            suggestedTags.length === 0 &&
            tagFilter.trim()
          "
          class="category-hint"
        >
          Takový štítek neexistuje. Vybírat lze jen z existujících štítků.
        </p>

        <p v-if="hasSubproblems" class="category-hint">
          Podúlohy mají stejné okruhy a štítky jako hlavní úloha.
        </p>
      </div>
    </div>

    <ul v-if="chapters.length || tags.length" class="chip-list chip-list--selected">
      <li v-for="chapter in chapters" :key="chapter.id" class="chip">
        {{ chapter.name }}
        <button
          type="button"
          :aria-label="`Odebrat okruh ${chapter.name}`"
          @click="removeChapter(chapter.id)"
        >
          ✕
        </button>
      </li>

      <li v-for="tag in tags" :key="tag.id" class="chip chip--tag">
        #{{ tag.name }}
        <button
          type="button"
          :aria-label="`Odebrat štítek ${tag.name}`"
          @click="removeTag(tag.id)"
        >
          ✕
        </button>
      </li>
    </ul>

    <p v-if="categories.status === 'error'" class="category-error" role="alert">
      {{ categories.error }}
      <button type="button" @click="categories.load(true)">Zkusit znovu</button>
    </p>
  </div>
</template>

<style scoped>
.category-picker {
  display: flex;
  flex: 1 1 240px;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.dropdown {
  position: relative;
}

.dropdown__trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-ink);
  font: inherit;
  cursor: pointer;
}

.dropdown__count {
  padding: 0 8px;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-on-primary);
  font-size: 0.85rem;
  font-weight: 700;
}

.dropdown__panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: min(340px, calc(100vw - 32px));
  padding: 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 18%);
}

.category-input {
  box-sizing: border-box;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-ink);
  font: inherit;
}

.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  background: var(--color-tint);
  color: var(--color-ink);
  font-size: 0.9rem;
}

.chip button {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
}

.chip--add {
  background: var(--color-surface);
  cursor: pointer;
}

.chip--add:hover {
  background: var(--color-tint);
}

.chapter-tree {
  max-height: 40vh;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.chapter-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-block: 3px;
  cursor: pointer;
}

.category-hint {
  margin: 4px 0 0;
  color: var(--color-muted);
  font-size: 0.85rem;
}

.category-error {
  margin: 0;
  color: var(--color-danger);
}
</style>
