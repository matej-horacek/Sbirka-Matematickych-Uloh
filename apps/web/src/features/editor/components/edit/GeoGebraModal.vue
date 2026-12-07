<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

import { useGeoGebra, type GeoGebraExport } from '../../composables/useGeoGebra'
import EditorModal from './EditorModal.vue'

/**
 * Draw a graph in GeoGebra. On "Vložit graf" the drawing is exported as a PNG
 * (see useGeoGebra) and handed to the parent, which uploads it like any other
 * image and inserts its `img:<id>` pointer at the cursor.
 */
const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{ confirm: [result: GeoGebraExport] }>()

const container = ref<HTMLElement | null>(null)
const { loading, error, mount, exportPng, destroy } = useGeoGebra()

watch(open, async (isOpen) => {
  if (!isOpen) {
    destroy()
    return
  }

  // Wait until the modal (and with it the container) is in the DOM.
  await nextTick()
  if (container.value) await mount(container.value)
})

function confirm() {
  const result = exportPng()
  if (!result) return

  emit('confirm', result)
  open.value = false
}
</script>

<template>
  <EditorModal :open="open" title="Vložit graf (GeoGebra)" wide @close="open = false">
    <p v-if="loading" class="ggb-status">Načítám GeoGebru…</p>

    <p v-if="error" class="ggb-error" role="alert">{{ error }}</p>

    <div ref="container" class="ggb-container" />

    <footer class="ggb-actions">
      <button type="button" class="secondary-button" @click="open = false">Zrušit</button>
      <button type="button" class="primary-button" :disabled="loading" @click="confirm">
        Vložit graf
      </button>
    </footer>
  </EditorModal>
</template>

<style scoped>
.ggb-container {
  width: 100%;
  min-height: 460px;
}

.ggb-status {
  margin: 0 0 8px;
  color: var(--color-muted);
}

.ggb-error {
  margin: 0 0 8px;
  color: #991b1b;
}

.ggb-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 16px;
}
</style>
