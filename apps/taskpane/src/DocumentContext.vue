<template>
  <div class="context-pills">
    <label class="document-toggle" :title="ui('Include the full body and any selected text with each message.')">
      <input v-model="included" type="checkbox" :disabled="busy" :aria-label="ui('Include current document')" />
      {{ ui('Current document') }}
    </label>
    <span v-if="selection" class="selection-pill" :title="selection.snippet" data-testid="selection-pill">
      {{ ui('Selected {0} chars', selection.characters) }}
      <span class="sr-only">{{ selection.snippet }}</span>
    </span>
  </div>
  <div v-if="selection" class="selection-actions" role="group" :aria-label="ui('Actions for selected text')">
    <button
      v-for="action in actions"
      :key="action.label"
      type="button"
      class="btn-sm"
      :title="prompt(action)"
      :disabled="busy || !canSend"
      @click="emit('quick', prompt(action))"
    >
      {{ ui(action.label) }}
    </button>
  </div>
</template>
<script setup lang="ts">
import type { SelectionSummary } from '@word-gpt-plus/core'

import type { Workflow } from './document-pipeline.ts'
import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
const { replyLanguage, workflow } = defineProps<{
  busy: boolean
  selection: SelectionSummary | null
  canSend: boolean
  replyLanguage: string
  workflow: Workflow
}>()
const emit = defineEmits<{ quick: [prompt: string] }>()
const included = defineModel<boolean>({ required: true })
const actions = [
  { label: 'Polish', prompt: 'Polish the selected text for clarity and preserve its meaning and tone.' },
  { label: 'Translate', prompt: 'Translate the selected text into {0}.' },
  { label: 'Condense', prompt: 'Shorten the selected text while preserving the main ideas.' },
  { label: 'Key points', prompt: 'Extract the key points of the selected text as a short list.' },
]
function prompt(action: (typeof actions)[number]) {
  const instruction =
    workflow === 'agent' ? 'Replace only the current selection in Word with the result.' : 'Return only the result.'
  return ui(action.prompt, replyLanguage) + ' ' + ui(instruction)
}
</script>
