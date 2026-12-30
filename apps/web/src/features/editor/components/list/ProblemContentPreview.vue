<script setup lang="ts">
import MarkdownViewer from '../../../../../shared/ui/renderers/MarkdownViewer.vue'

// The same renderer as the editor's "Rendered" view and the A4 worksheet, so a
// problem looks identical in the bank, in the editor and on paper.
defineProps<{
  markdown: string
}>()
</script>

<template>
  <div class="problem-preview">
    <MarkdownViewer :source="markdown" />
  </div>
</template>

<style scoped>
.problem-preview {
  width: 100%;
  min-width: 0;
}
</style>
