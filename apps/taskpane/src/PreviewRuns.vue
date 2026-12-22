<template>
  <template v-for="(run, index) in runs" :key="index">
    <span
      :class="run.marks.map(mark => 'content-' + mark)"
      :data-link="run.link ?? undefined"
      :title="run.link ?? undefined"
      >{{ run.text }}</span
    ><sup v-if="run.link && run.link !== runs[index + 1]?.link">[{{ links.get(run.link) }}]</sup>
  </template>
</template>

<script setup lang="ts">
import type { RichRun } from '@word-gpt-plus/core'

// Render inert references for inspection. Loading the preview must never open a link.
defineProps<{ runs: RichRun[]; links: ReadonlyMap<string, number> }>()
</script>
