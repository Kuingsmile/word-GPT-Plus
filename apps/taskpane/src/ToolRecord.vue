<template>
  <details class="tool-record disclosure">
    <summary>
      {{ ui(agentToolLabel(call.name))
      }}<template v-if="result"> · {{ valueText(result.outcome === 'ok' ? 'completed' : result.outcome) }}</template>
    </summary>
    <p v-if="request">
      <strong>{{ ui('Tool request') }}</strong> · {{ request }}
    </p>
    <p v-if="response">
      <strong>{{ ui('Tool result') }}</strong> · {{ response }}
    </p>
  </details>
</template>

<script setup lang="ts">
import type { ContentPart } from '@word-gpt-plus/core'
import { computed } from 'vue'

import { agentToolLabel } from './locales/agent.ts'
import { describeTool } from './locales/tool-record.ts'
import { useUiLanguage } from './ui-language.ts'

const { call, result } = defineProps<{
  call: Extract<ContentPart, { type: 'tool_call' }>
  result: { outcome: string; resultJson: string } | undefined
}>()
const { ui, valueText, language } = useUiLanguage()
const request = computed(() => describeTool(language.value, call.argumentsJson))
const response = computed(() => (result ? describeTool(language.value, result.resultJson) : ''))
</script>
