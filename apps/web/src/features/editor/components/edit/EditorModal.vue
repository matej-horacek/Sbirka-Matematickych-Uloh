<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'

/**
 * Small modal that opens ON TOP of the problem dialog (formula editor,
 * GeoGebra). Escape and a click on the backdrop close it.
 */
const props = defineProps<{
  open: boolean
  title: string
  /** Covers the whole window; the body fills the free height. */
  full?: boolean
}>()

const emit = defineEmits<{ close: [] }>()

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return

  event.stopPropagation()
  emit('close')
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) window.addEventListener('keydown', onKeydown, true)
    else window.removeEventListener('keydown', onKeydown, true)
  },
  { immediate: true },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="editor-modal-backdrop"
      :class="{ 'editor-modal-backdrop--full': full }"
      @click.self="emit('close')"
    >
      <section
        class="editor-modal"
        :class="{ 'editor-modal--full': full }"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
      >
        <header class="editor-modal__header">
          <h3>{{ title }}</h3>

          <button
            type="button"
            class="editor-modal__close"
            aria-label="Zavřít"
            @click="emit('close')"
          >
            ✕
          </button>
        </header>

        <div class="editor-modal__body">
          <slot />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
/* Above ProblemEditDialog (z-index 1000). */
.editor-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgb(0 0 0 / 45%);
}

.editor-modal {
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: 90vh;
  overflow: hidden;
  background: var(--color-surface, #fff);
  border-radius: var(--radius-md, 12px);
  box-shadow: 0 20px 60px rgb(0 0 0 / 30%);
}

.editor-modal-backdrop--full {
  padding: 0;
}

.editor-modal--full {
  width: 100%;
  height: 100%;
  max-height: none;
  border-radius: 0;
}

.editor-modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  border-bottom: 1px solid var(--color-border, #e5e7eb);
}

.editor-modal__header h3 {
  margin: 0;
  font-size: 1.1rem;
}

.editor-modal__close {
  border: 0;
  background: transparent;
  font-size: 1.2rem;
  cursor: pointer;
}

.editor-modal__body {
  overflow-y: auto;
  padding: 20px;
}

.editor-modal--full .editor-modal__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 12px 20px;
}
</style>
