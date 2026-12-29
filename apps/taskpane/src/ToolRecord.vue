<template>
  <div class="tool-record" :data-state="state" :data-tool="call.name">
    <span class="tool-marker" aria-hidden="true">
      <AppIcon v-if="state === 'completed'" name="check" :size="13" />
      <AppIcon v-else-if="state === 'failed' || state === 'denied'" name="warning" :size="13" />
      <AppIcon v-else-if="state === 'running'" name="bolt" :size="13" />
      <AppIcon v-else name="stop" :size="11" />
    </span>
    <details class="disclosure" @toggle="toggle">
      <summary :id="summaryId">{{ title }}</summary>
      <p v-if="request">
        <strong>{{ ui('Tool request') }}</strong> · {{ request }}
      </p>
      <p v-if="response">
        <strong>{{ ui('Tool result') }}</strong> · {{ response }}
      </p>
      <label v-if="expanded && navigable && targets.length > 1">
        {{ ui('Word location') }}
        <select v-model="index" :aria-label="ui('Word location')">
          <option v-for="(item, i) in targets" :key="item.id" :value="i">{{ location(item) }}</option>
        </select>
      </label>
    </details>
    <button
      v-if="navigable && target"
      type="button"
      class="btn-sm btn-ghost tool-jump"
      :title="jumpLabel"
      :aria-label="jumpLabel"
      :aria-describedby="summaryId"
      @click="emit('navigate', target.id)"
    >
      {{ location(target) }}<AppIcon name="arrowDiagonal" :size="13" />
    </button>
  </div>
</template>

<script setup lang="ts">
import type { ActivityTarget, AgentActivity, ContentPart } from '@word-gpt-plus/core'
import { computed, ref, useId } from 'vue'

import AppIcon from './AppIcon.vue'
import { describeTool, toolProgress } from './locales/tool-record.ts'
import { useUiLanguage } from './ui-language.ts'

const { call, result, activity, pending } = defineProps<{
  call: Extract<ContentPart, { type: 'tool_call' }>
  result: { outcome: string; resultJson: string } | undefined
  activity: AgentActivity | undefined
  pending: boolean
  navigable: boolean
}>()
const emit = defineEmits<{ navigate: [id: string] }>()
const { ui, language } = useUiLanguage()
const summaryId = useId()
const expanded = ref(false)
function toggle(event: Event) {
  expanded.value = (event.currentTarget as HTMLDetailsElement).open
}
const state = computed(
  () =>
    activity?.status ??
    (result?.outcome === 'ok' ? 'completed' : result?.outcome) ??
    (pending ? 'queued' : 'interrupted'),
)
const index = ref(0)
const targets = computed(() => activity?.targets ?? [])
const target = computed(() => targets.value[index.value])
const args = computed(() => JSON.parse(call.argumentsJson) as Record<string, unknown>)
const data = computed(() => (result ? (JSON.parse(result.resultJson) as Record<string, unknown>) : undefined))
const title = computed(() =>
  toolProgress(language.value, call.name, state.value, targets.value, args.value, data.value),
)
function location(item: ActivityTarget) {
  return item.paragraph ? ui('Paragraph {0}', item.paragraph) : (item.label ?? ui('Word location'))
}
const jumpLabel = computed(() =>
  target.value?.paragraph
    ? ui('Go to paragraph {0}', target.value.paragraph)
    : ui('Select {0} in Word', target.value?.label ?? ui('Word location')),
)
const request = computed(() => describeTool(language.value, args.value))
const response = computed(() => (data.value ? describeTool(language.value, data.value) : ''))
</script>
