<script setup lang="ts">
import type { ChapterRef, TagRef } from '@/features/editor/types'

import { DIFFICULTY_LEVELS, difficultyLabel } from '../lib/worksheetOptions'

defineProps<{
  name: string
  author: string
  difficulty: number | null
  chapters: ChapterRef[]
  tags: TagRef[]
}>()

const emit = defineEmits<{ print: [] }>()
</script>

<template>
  <header class="student-nav">
    <div class="student-nav__bar">
      <!-- Same logo, size and position as in the site Navbar.vue. Not a link: students have no login. -->
      <span class="student-nav__logo">ProUčitele.com</span>

      <div class="student-nav__info">
        <div>
          <h1>{{ name }}</h1>
          <p>{{ author }}</p>
        </div>

        <div
          v-if="difficulty !== null"
          class="student-nav__stars"
          role="img"
          :aria-label="`Obtížnost: ${difficultyLabel(difficulty)}`"
          :title="difficultyLabel(difficulty)"
        >
          <span v-for="level in DIFFICULTY_LEVELS" :key="level" aria-hidden="true">
            {{ level <= difficulty ? '★' : '☆' }}
          </span>
        </div>
      </div>

      <button type="button" class="student-nav__print" @click="emit('print')">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4.5 6V2h7v4M4.5 12H2.5V6h11v6h-2M4.5 9.5h7V14h-7z" />
        </svg>
        Tisk
      </button>
    </div>

    <dl v-if="chapters.length || tags.length" class="student-nav__meta">
      <div v-if="chapters.length">
        <dt>Okruhy</dt>
        <dd v-for="chapter in chapters" :key="chapter.id">{{ chapter.name }}</dd>
      </div>
      <div v-if="tags.length">
        <dt>Štítky</dt>
        <dd v-for="tag in tags" :key="tag.id">{{ tag.name }}</dd>
      </div>
    </dl>
  </header>
</template>

<style scoped>
.student-nav {
  position: sticky;
  top: 0;
  z-index: 50;
  color: #000;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.12);
}
.student-nav__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1.25rem;
  box-sizing: border-box;
  min-height: 3.2rem;
  padding: 0.35rem clamp(1rem, 4vw, 4rem);
  background: linear-gradient(90deg, #3ec8ff 0%, #70f2ff 100%);
}
.student-nav__logo {
  margin-right: auto;
  font-family: 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive;
  font-size: clamp(1.6rem, 3vw, 2.6rem);
  font-style: italic;
  font-weight: 700;
  line-height: 1;
}
.student-nav__info { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1.5rem; text-align: right; }
h1 { margin: 0; font-size: 1.1rem; line-height: 1.2; overflow-wrap: anywhere; }
p { margin: 0; font-size: 0.85rem; line-height: 1.2; }
.student-nav__stars { font-size: 1.9rem; line-height: 1; letter-spacing: 0.1em; white-space: nowrap; }
.student-nav__stars span { display: inline-block; }
/* The same outlined pill as "Sdílet list". */
.student-nav__print {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 1.2rem;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.student-nav__print:hover { background: var(--color-tint); }
.student-nav__meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem 2rem;
  margin: 0;
  padding: 0.45rem clamp(1rem, 4vw, 4rem);
  background: #fff;
  border-bottom: 1px solid var(--color-border);
}
.student-nav__meta div { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; }
dt { font-weight: 700; }
dd { margin: 0; padding: 0.2rem 0.8rem; border: 1px solid var(--color-border-strong); border-radius: 999px; }

@media (max-width: 720px) {
  /* Scrolls away with the page, so it does not cover a small screen. */
  .student-nav { position: static; }
  /* The button stays next to the logo; name and stars take the row below. */
  .student-nav__print { order: 1; }
  .student-nav__info { order: 2; width: 100%; justify-content: space-between; flex-wrap: nowrap; text-align: left; }
  .student-nav__info > div:first-child { min-width: 0; }
  .student-nav__meta { justify-content: flex-start; }
  dd { overflow-wrap: anywhere; }
}
</style>