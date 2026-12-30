<script setup lang="ts">
import type { PaperBlock } from '../lib/paper'
import type { WorksheetLayout } from '../types'
import WorksheetPaperProblem from './WorksheetPaperProblem.vue'

// One unbreakable piece of the printed sheet: the heading, one problem, or (with
// the horizontal alignment) one row of problems side by side.
// It is drawn twice: on the visible page and in the invisible copy that is measured.
defineProps<{
  block: PaperBlock
  title: string
  layout: WorksheetLayout
}>()
</script>

<template>
  <header v-if="block.kind === 'heading'" class="block heading">
    <h2 v-if="layout.showTitle" class="heading__title" :class="{ 'heading__title--empty': !title.trim() }">
      {{ title.trim() || 'Název listu' }}
    </h2>

    <p v-if="layout.showStudentLine" class="heading__student">
      <span>Jméno:</span>
      <span class="heading__fill heading__fill--wide" />
      <span>Třída:</span>
      <span class="heading__fill" />
      <span>Datum:</span>
      <span class="heading__fill" />
    </p>
  </header>

  <section v-else-if="block.kind === 'problem'" class="block">
    <WorksheetPaperProblem :number="block.number" :problem="block.problem" :layout="layout" />
  </section>

  <section v-else class="block row">
    <WorksheetPaperProblem
      v-for="item in block.items"
      :key="item.key"
      :number="item.number"
      :problem="item.problem"
      :layout="layout"
    />
  </section>
</template>

<style scoped>
/* The gap below a block is padding, not margin, so the measured height includes it. */
.block {
  padding-bottom: var(--paper-gap);
}

/* ---------- heading ---------- */
.heading {
  padding-bottom: 1.4em;
}

.heading__title {
  margin: 0 0 0.9em;
  font-size: 1.5em;
  font-weight: 700;
  line-height: 1.2;
  text-align: center;
  overflow-wrap: anywhere;
}

/* The placeholder is a hint for the editor, not something to print. */
.heading__title--empty {
  color: #9aa5ab;
  font-weight: 400;
}

.heading__student {
  display: flex;
  align-items: flex-end;
  gap: 0.5em;
  margin: 0;
  white-space: nowrap;
}

.heading__fill {
  flex: 1 1 0;
  height: 1em;
  border-bottom: 1px solid currentColor;
}

.heading__fill--wide {
  flex-grow: 3;
}

/* ---------- a row of problems side by side ---------- */
/* --problem-columns comes with the other paper variables. A last row with fewer
   problems leaves its remaining columns empty. */
.row {
  display: grid;
  grid-template-columns: repeat(var(--problem-columns, 3), minmax(0, 1fr));
  align-items: start;
  column-gap: 1.5em;
}
</style>
