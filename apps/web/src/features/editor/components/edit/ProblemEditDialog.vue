<script setup lang="ts">
defineProps<{
  open: boolean
  title: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  cancel: []
}>()

function closeDialog() {
  emit('cancel')
  emit('update:open', false)
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-backdrop">
      <section
        class="problem-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
      >
        <header class="modal-header">
          <h2>{{ title }}</h2>

          <div class="modal-header__fields">
            <slot name="header" />
          </div>

          <button
            type="button"
            class="close-button"
            aria-label="Zavřít editor"
            @click="closeDialog"
          >
            ✕
          </button>
        </header>

        <div class="modal-content">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="modal-footer">
          <slot name="footer" />
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  justify-content: center;
  /* Anchored at the top: the window grows downwards and the header stays put. */
  align-items: flex-start;
  padding-top: 4vh;
  background: rgb(0 0 0 / 55%);
}

.problem-modal {
  display: flex;
  flex-direction: column;
  width: 90%;
  max-height: 92vh;
  background: white;
  border-radius: 12px;
  box-shadow: 0 20px 60px rgb(0 0 0 / 25%);
}

.modal-header {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  flex-shrink: 0;
  padding: 12px 24px;
  border-bottom: 1px solid var(--color-border, #e5e7eb);
  background: var(--color-tint, #f8fafc);
  border-radius: 12px 12px 0 0;
}

.modal-header h2 {
  margin: 0;
  font-size: 1.25rem;
  line-height: 40px;
  white-space: nowrap;
}

.modal-header__fields {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px 16px;
  min-width: 0;
}

.close-button {
  height: 40px;
  border: none;
  background: transparent;
  font-size: 1.4rem;
  cursor: pointer;
}

.modal-content {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px;
}

.modal-footer {
  flex-shrink: 0;
  max-height: 30vh;
  overflow-y: auto;
  padding: 12px 24px;
  border-top: 1px solid var(--color-border, #e5e7eb);
}

@media (max-width: 700px) {
  .problem-modal {
    width: calc(100% - 16px);
  }

  .modal-header {
    flex-wrap: wrap;
    padding: 12px 16px;
  }

  .modal-header h2 {
    flex: 1;
  }

  .modal-header__fields {
    flex-basis: 100%;
    order: 1;
  }

  .modal-content,
  .modal-footer {
    padding-inline: 16px;
  }
}
</style>
