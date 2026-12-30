<script setup lang="ts">
import { computed } from 'vue'

import {
  ALIGNMENT_LABELS,
  FONT_SIZE_OPTIONS,
  SPACING_OPTIONS,
} from '../lib/worksheetOptions'
import type { WorksheetLayout } from '../types'
import WorksheetSegmented from './WorksheetSegmented.vue'
import WorksheetSwitch from './WorksheetSwitch.vue'

// How the sheet is typeset. It used to be the right-hand panel; now it is the
// second row of the editor header.
defineProps<{ pageCount: number }>()

const layout = defineModel<WorksheetLayout>('layout', { required: true })

function set<K extends keyof WorksheetLayout>(key: K, value: WorksheetLayout[K]) {
  layout.value = { ...layout.value, [key]: value }
}

// The switch is "on" when the parts of a problem run side by side.
const sideBySide = computed({
  get: () => layout.value.alignment === 'horizontal',
  set: (value: boolean) => set('alignment', value ? 'horizontal' : 'vertical'),
})
</script>

<template>
  <div class="layout-bar" role="group" aria-label="Vzhled stránky">

    <WorksheetSegmented
      inline
      legend="Velikost písma"
      :options="FONT_SIZE_OPTIONS"
      :model-value="layout.fontSizePt"
      @update:model-value="set('fontSizePt', $event)"
    />

    <WorksheetSegmented
      inline
      legend="Mezery mezi úlohami"
      :options="SPACING_OPTIONS"
      :model-value="layout.spacing"
      @update:model-value="set('spacing', $event)"
    />

    <WorksheetSwitch v-model="sideBySide">
      Zarovnání: {{ ALIGNMENT_LABELS[layout.alignment] }}
    </WorksheetSwitch>

    <WorksheetSwitch
      :model-value="layout.showTitle"
      @update:model-value="set('showTitle', $event)"
    >
      Název listu nahoře
    </WorksheetSwitch>

    <WorksheetSwitch
      :model-value="layout.showStudentLine"
      @update:model-value="set('showStudentLine', $event)"
    >
      Řádek pro jméno, třídu a datum
    </WorksheetSwitch>

    <WorksheetSwitch
      :model-value="layout.numberProblems"
      @update:model-value="set('numberProblems', $event)"
    >
      Číslovat úlohy
    </WorksheetSwitch>
  </div>
</template>

<style scoped>
.layout-bar {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1.25rem;
  min-width: 0;
}

.layout-bar__pages {
  flex: none;
  color: var(--color-muted);
  font-size: 0.9rem;
  font-variant-numeric: tabular-nums;
}
</style>
