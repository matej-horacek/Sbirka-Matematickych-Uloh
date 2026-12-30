<script setup lang="ts">
import { computed } from 'vue'
import 'katex/dist/katex.min.css'

import { renderMarkdown } from '../../lib/markdownRenderer'

const props = defineProps<{
  source: string
  /** blob: previews of just-uploaded images (id -> blob URL). */
  pendingImages?: Record<string, string>
}>()

const html = computed(() =>
  renderMarkdown(props.source, { pendingImages: props.pendingImages }),
)
</script>

<template>
  <!-- Safe: the renderer runs markdown-it with html: false and escapes every attribute. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div class="markdown-viewer" v-html="html" />
</template>

<style scoped>
.markdown-viewer {
  min-width: 0;
  overflow-wrap: anywhere;
}

.markdown-viewer > :deep(:first-child) {
  margin-top: 0;
}

.markdown-viewer > :deep(:last-child) {
  margin-bottom: 0;
}

.markdown-viewer :deep(.katex-display) {
  overflow-x: auto;
  overflow-y: hidden;
}
</style>
