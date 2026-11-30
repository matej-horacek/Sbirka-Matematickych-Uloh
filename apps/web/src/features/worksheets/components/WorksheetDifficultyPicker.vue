<script setup lang="ts">
import { DIFFICULTY_LEVELS, difficultyLabel } from '../lib/worksheetOptions'

// Five dots, like a rating. Clicking the chosen level again clears it.
const difficulty = defineModel<number | null>({ required: true })

function pick(level: number) {
  difficulty.value = difficulty.value === level ? null : level
}
</script>

<template>
  <div class="difficulty" role="radiogroup" aria-label="Obtížnost">
    <button
      v-for="level in DIFFICULTY_LEVELS"
      :key="level"
      type="button"
      role="radio"
      class="difficulty__dot"
      :class="{ 'difficulty__dot--on': difficulty !== null && level <= difficulty }"
      :aria-checked="difficulty === level"
      :aria-label="difficultyLabel(level)"
      :title="difficultyLabel(level)"
      @click="pick(level)"
    />

    <span class="difficulty__value">{{ difficultyLabel(difficulty) }}</span>
  </div>
</template>

<style scoped>
.difficulty {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

.difficulty__dot {
  width: 1.15rem;
  height: 1.15rem;
  padding: 0;
  background: var(--color-surface);
  border: 2px solid var(--color-border-strong);
  border-radius: 50%;
  cursor: pointer;
}

.difficulty__dot:hover {
  border-color: var(--color-primary);
}

.difficulty__dot--on {
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.difficulty__dot:focus-visible {
  outline: 2px solid var(--color-accent-ink);
  outline-offset: 2px;
}

.difficulty__value {
  min-width: 5.5rem;
  margin-left: 0.35rem;
  color: var(--color-muted);
  font-size: 0.9rem;
}
</style>
