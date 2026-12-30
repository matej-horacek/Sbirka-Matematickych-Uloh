<script setup lang="ts">
import { computed } from 'vue'

import { blocksToMarkdown } from '@/features/editor/lib/blocksToMarkdown'
import type { ProblemEditorDraft } from '@/features/editor/types'
// Same relative route to shared/ as api/worksheetsApi.ts uses.
import MarkdownRender from '../../../../shared/ui/renderers/MarkdownRender.vue'

import type { WorksheetLayout } from '../types'

// One problem as printed: its number, the assignment and the a), b), c) parts
// under it. WorksheetPaperBlock puts it alone in a block, or three in a row.
const props = defineProps<{
  number: number
  problem: ProblemEditorDraft
  layout: WorksheetLayout
}>()

// The one place that knows how MarkdownRender takes its text.
function markdownProps(source: string) {
  return { source }
}

const assignment = computed(() => blocksToMarkdown(props.problem.assignment))

const subproblems = computed(() =>
  props.problem.subproblems.map((sub) => blocksToMarkdown(sub.assignment)),
)

// a), b), c) ...
function letter(index: number): string {
  return index < 26 ? String.fromCharCode(97 + index) : String(index + 1)
}
</script>

<template>
  <div class="problem">
    <div class="problem__row">
      <span v-if="layout.numberProblems" class="problem__number">{{ number }}.</span>

      <div class="problem__text">
        <MarkdownRender v-bind="markdownProps(assignment)" />
      </div>
    </div>

    <ol
      v-if="subproblems.length > 0"
      class="problem__subs"
      :class="{ 'problem__subs--indented': layout.numberProblems }"
    >
      <li v-for="(text, index) in subproblems" :key="index" class="problem__sub">
        <span class="problem__letter">{{ letter(index) }})</span>

        <div class="problem__text">
          <MarkdownRender v-bind="markdownProps(text)" />
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.problem {
  min-width: 0;
}

.problem__row,
.problem__sub {
  display: flex;
  align-items: baseline;
  gap: 0.5em;
}

.problem__number {
  flex: none;
  min-width: 1.5em;
  font-weight: 700;
}

.problem__letter {
  flex: none;
  min-width: 1.2em;
}

.problem__text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

.problem__subs {
  display: flex;
  flex-direction: column;
  gap: 0.35em;
  margin: 0.4em 0 0;
  padding: 0;
  list-style: none;
}

.problem__subs--indented {
  margin-left: 2em;
}

/* The rendered markdown: tight paragraphs, images never wider than the page. */
.problem__text :deep(p) {
  margin: 0 0 0.4em;
}

.problem__text :deep(p:last-child) {
  margin-bottom: 0;
}

.problem__text :deep(img) {
  max-width: 100%;
  height: auto;
}
</style>
