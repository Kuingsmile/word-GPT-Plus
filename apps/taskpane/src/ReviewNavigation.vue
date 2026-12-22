<template>
  <nav class="review-navigation" :aria-label="ui(revisions ? 'Review Word revisions' : 'Review edits')">
    <button
      type="button"
      class="btn-sm"
      :disabled="busy"
      :aria-label="ui(focused ? 'Show chat' : revisions ? 'Review Word revisions' : 'Review edits')"
      @click="emit('toggle')"
    >
      <AppIcon :name="focused ? 'chat' : 'pencil'" :size="15" />
      <span>{{ ui(focused ? 'Show chat' : revisions ? 'Review Word revisions' : 'Review edits') }}</span>
    </button>
    <select
      v-if="focused && count > 1"
      class="chip-select"
      :aria-label="ui(revisions ? 'Jump to revision' : 'Jump to change')"
      :disabled="busy"
      @change="jump"
    >
      <option value="" disabled selected>{{ ui(revisions ? 'Revisions' : 'Changes') }} · {{ count }}</option>
      <option v-for="index in count" :key="index" :value="index - 1">
        {{ ui(revisions ? 'Revision {0}' : 'Change {0}', index) }}
      </option>
    </select>
    <button v-if="focused" type="button" class="btn-sm" :disabled="busy" @click="emit('actions')">
      {{ ui('Actions') }}<AppIcon name="arrowDown" :size="14" />
    </button>
  </nav>
</template>

<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { useUiLanguage } from './ui-language.ts'

defineProps<{ focused: boolean; count: number; busy: boolean; revisions: boolean }>()
const emit = defineEmits<{ toggle: []; jump: [index: number]; actions: [] }>()
const { ui } = useUiLanguage()

function jump(event: Event): void {
  const select = event.target as HTMLSelectElement
  if (!select.value) return
  emit('jump', Number(select.value))
  select.value = ''
}
</script>
