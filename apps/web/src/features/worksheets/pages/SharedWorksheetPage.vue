<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { ApiError } from '../../../../shared/api/http'

import { printComponent } from '../../../../shared/lib/printComponent'

import { studentLinksApi, toPaperProblems, type SharedLink } from '../api/studentLinksApi'
import StudentNavbar from '../components/StudentNavbar.vue'
import WorksheetPaper from '../components/WorksheetPaper.vue'
import WorksheetPaperProblem from '../components/WorksheetPaperProblem.vue'
import { authorName } from '../lib/formatAuthor'
import { DEFAULT_LAYOUT } from '../lib/worksheetOptions'

const props = defineProps<{ code: string }>()

const link = ref<SharedLink | null>(null)
const error = ref('')
const problems = computed(() => (link.value ? toPaperProblems(link.value) : []))

// Always the A4 sheet, also on a phone, which shows the problems as a list.
function print() {
  if (!link.value) return

  const { name } = link.value.worksheet
  void printComponent(
    WorksheetPaper,
    { title: name, problems: problems.value, layout: DEFAULT_LAYOUT },
    name,
  )
}

// A phone gets the problems as flowing text: a scaled down A4 page is unreadable there.
const phoneQuery = window.matchMedia('(max-width: 720px)')
const isPhone = ref(phoneQuery.matches)
const onScreenChange = (event: MediaQueryListEvent) => (isPhone.value = event.matches)
phoneQuery.addEventListener('change', onScreenChange)
onBeforeUnmount(() => phoneQuery.removeEventListener('change', onScreenChange))

const MESSAGES: Record<number, string> = {
  404: 'Tento odkaz neexistuje. Zkontrolujte, že jste ho opsali celý.',
  410: 'Platnost odkazu skončila. Požádejte učitele o nový.',
  429: 'Příliš mnoho pokusů. Zkuste to za několik minut.',
}

watch(
  () => props.code,
  async (code) => {
    link.value = null
    error.value = ''
    try {
      const result = await studentLinksApi.open(code)
      if (code === props.code) link.value = result
    } catch (cause) {
      error.value =
        (cause instanceof ApiError && MESSAGES[cause.status]) ||
        'List se nepodařilo načíst. Obnovte stránku.'
    }
  },
  { immediate: true },
)
</script>

<template>
  <StudentNavbar
    v-if="link"
    :name="link.worksheet.name"
    :author="authorName(link.worksheet.author)"
    :difficulty="link.worksheet.difficulty"
    :chapters="link.worksheet.chapters ?? []"
    :tags="link.worksheet.tags ?? []"
    @print="print"
  />

  <main class="shared">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!link">Načítám list...</p>

    <ol v-else-if="isPhone" class="shared__list">
      <li v-for="(problem, index) in problems" :key="problem.id ?? index">
        <WorksheetPaperProblem :number="index + 1" :problem="problem" :layout="DEFAULT_LAYOUT" />
      </li>
    </ol>

    <WorksheetPaper
      v-else
      :title="link.worksheet.name"
      :problems="problems"
      :layout="DEFAULT_LAYOUT"
      :gutter="0"
    />
  </main>
</template>

<style scoped>
.shared { max-width: 56rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; color: var(--color-ink); }
.shared__list { display: flex; flex-direction: column; gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
.shared__list li {
  padding: 1rem;
  background: var(--color-surface);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-card);
  line-height: 1.5;
}
/* A long formula scrolls inside its card instead of widening the page. */
.shared__list :deep(.katex-display) { overflow-x: auto; overflow-y: hidden; }

@media (max-width: 720px) {
  .shared { padding: 0.75rem 0.75rem 2rem; }
}
</style>