<script setup lang="ts">

import { computed } from 'vue'
import MarkdownIt from 'markdown-it'
import { katex as katexPlugin } from '@mdit/plugin-katex'
import 'katex/dist/katex.min.css'

const md = new MarkdownIt().use(katexPlugin, {
  delimiters: 'all',
  throwOnError: false })
  
const props = defineProps<{ source: string }>()
const html = computed(() => md.render(props.source))
</script>

<template>
  <div class="markdown" v-html="html" />
</template>
<style scoped>
.markdown {
  font-family: var(--font-problem);
}

/* KaTeX defaults to 1.21em, which makes math larger than the surrounding text */
.markdown :deep(.katex) {
  font-size: 1em;
}
</style>