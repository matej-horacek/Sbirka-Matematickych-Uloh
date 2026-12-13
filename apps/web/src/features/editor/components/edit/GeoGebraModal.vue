<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

import { useGeoGebra, type GeoGebraExport } from '../../composables/useGeoGebra'
import EditorModal from './EditorModal.vue'

/**
 * Draw a graph in GeoGebra. On "Vložit graf" the drawing is exported as a PNG
 * (see useGeoGebra) and handed to the parent, which uploads it like any other
 * image and inserts its `img:<id>` pointer at the cursor.
 */
const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{ confirm: [result: GeoGebraExport] }>()

const frame = ref<HTMLElement | null>(null)
const container = ref<HTMLElement | null>(null)
const { loading, error, mount, resize, exportPng, destroy } = useGeoGebra()

// The applet has a fixed pixel size, so it is told when the window changes.
const observer = new ResizeObserver(() => {
  const el = frame.value
  if (el?.clientWidth && el.clientHeight) resize(el.clientWidth, el.clientHeight)
})

onBeforeUnmount(() => observer.disconnect())

watch(open, async (isOpen) => {
  if (!isOpen) {
    observer.disconnect()
    destroy()
    return
  }

  // Wait until the modal (and with it the container) is in the DOM.
  await nextTick()
  if (!frame.value || !container.value) return

  const { clientWidth, clientHeight } = frame.value
  observer.observe(frame.value)
  await mount(container.value, clientWidth, clientHeight)
})

function confirm() {
  const result = exportPng()
  if (!result) return

  emit('confirm', result)
  open.value = false
}
</script>

<template>
  <EditorModal :open="open" title="Vložit graf (GeoGebra)" full @close="open = false">
    <p v-if="loading" class="ggb-status">Načítám GeoGebru…</p>

    <p v-if="error" class="ggb-error" role="alert">{{ error }}</p>

    <div ref="frame" class="ggb-frame">
      <div ref="container" />
    </div>

    <footer class="ggb-actions">
      <button type="button" class="secondary-button" @click="open = false">Zrušit</button>
      <button type="button" class="primary-button" :disabled="loading" @click="confirm">
        Vložit graf
      </button>
    </footer>
  </EditorModal>
</template>

<style scoped>
.ggb-frame {
  flex: 1;
  min-height: 0;
  overflow: hidden;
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
  margin-top: 12px;
}
</style>
