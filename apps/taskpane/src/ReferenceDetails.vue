<template>
  <details class="disclosure" @toggle="toggle">
    <summary><slot name="summary" /></summary>
    <slot v-if="expanded" />
  </details>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue'

// A file may contain several megabytes. Only mount its text while the user is reading it.
const expanded = ref(false)
async function toggle(event: Event) {
  const detail = event.currentTarget as HTMLDetailsElement
  expanded.value = detail.open
  if (!detail.open) return
  await nextTick()
  if (detail.open && detail.matches(':focus-within')) detail.scrollIntoView({ block: 'nearest' })
}
</script>
