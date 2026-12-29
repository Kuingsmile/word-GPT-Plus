<template>
  <details class="disclosure" @toggle="expanded = ($event.currentTarget as HTMLDetailsElement).open">
    <summary><slot name="summary" /></summary>
    <slot v-if="expanded" />
  </details>
</template>

<script setup lang="ts">
import { ref } from 'vue'

// A file may contain several megabytes. Only mount its text while the user is reading it.
const expanded = ref(false)
</script>
