<template>
  <li class="turn" :data-role="turn.role" :data-turn-id="turn.id">
    <span class="sr-only">{{
      turn.role === 'user' ? ui('You') : turn.role === 'assistant' ? ui('Assistant') : ui('Tool record')
    }}</span>
    <div :class="turn.role === 'user' ? 'bubble' : 'assistant-body'">
      <template v-for="(part, index) in turn.parts" :key="index">
        <template v-if="part.type === 'text'">
          <MarkdownMessage
            v-if="turn.role === 'assistant' && part.text && !streaming"
            :text="part.text"
            :citations="citations"
            @copy="emit('copy', $event)"
            @cite="showSource"
          />
          <p v-else-if="part.text" class="message-plain" :class="{ streaming }">{{ part.text }}</p>
        </template>
        <ToolRecord v-else-if="part.type === 'tool_call'" :call="part" :result="toolResults.get(part.callId)" />
      </template>
    </div>
    <aside v-if="context && context.sources.length" ref="sources" class="sources" :aria-label="ui('Document sources')">
      <details ref="sourceList" class="source-list">
        <summary>
          <AppIcon :name="context.checked ? 'book' : 'warning'" :size="15" />{{ ui('Sources') }} ·
          {{ context.sources.length }}<AppIcon name="chevronDown" :size="14" />
        </summary>
        <p class="sources-status" :data-checked="context.checked">
          {{
            context.checked
              ? ui('Source IDs and exact quotations checked. Review paraphrase accuracy.')
              : ui('Source checks have yet to pass.')
          }}
        </p>
        <p v-if="context.missing.length" class="fine">
          {{ ui('Missing or limited context:') }} {{ context.missing.map(valueText).join(', ') }}
        </p>
        <details
          v-for="source in context.sources"
          :key="source.label"
          class="source-item disclosure"
          :data-source="source.label"
        >
          <summary>
            <span class="source-label">[{{ source.label }}]</span> {{ source.source.title }}
          </summary>
          <p>{{ source.source.excerpt }}</p>
          <p class="fine">
            <template v-if="'pages' in source && source.pages">
              {{ ui(source.pages.length === 1 ? 'Page {0}' : 'Pages {0}', source.pages.join(', ')) }} ·
            </template>
            {{ valueText(source.source.origin) }} ·
            <time :datetime="source.source.retrievedAt">{{ dateTime(source.source.retrievedAt) }}</time>
          </p>
          <a v-if="source.source.publicUri" :href="source.source.publicUri" target="_blank" rel="noopener noreferrer">{{
            source.source.publicUri
          }}</a>
          <button
            v-if="'target' in source"
            type="button"
            class="btn-sm"
            :disabled="busy || source.target.binding.sessionId !== sessionId"
            @click="emit('navigate', source)"
          >
            {{ ui('Go to {0} in Word', source.label) }}
          </button>
        </details>
      </details>
    </aside>
    <div v-if="turn.role === 'assistant' && !streaming && outcome?.outcome !== 'tool_requests'" class="turn-actions">
      <button
        v-if="text"
        type="button"
        class="icon-button icon-button-sm"
        :title="ui('Copy response')"
        :aria-label="ui('Copy response')"
        @click="emit('copy', text)"
      >
        <AppIcon name="copy" :size="15" />
      </button>
      <button
        v-if="complete"
        type="button"
        class="icon-button icon-button-sm"
        :title="ui('Branch conversation')"
        :aria-label="ui('Branch conversation')"
        :disabled="busy"
        @click="emit('branch', turn.id)"
      >
        <AppIcon name="branch" :size="15" />
      </button>
      <button
        v-if="complete && canDraft && !outcome?.proposal"
        type="button"
        class="use-draft"
        :title="ui('Edit or insert this response')"
        :disabled="busy"
        @click="emit('draft', turn.id)"
      >
        <AppIcon name="document" :size="14" />{{ ui(hasRevision ? 'Resume draft' : 'Use as draft') }}
      </button>
      <span v-if="outcome && outcome.outcome !== 'completed'" class="badge turn-outcome">{{
        valueText(outcome.outcome)
      }}</span>
      <span
        v-if="outcome?.usage"
        class="token-count"
        :title="ui('{0} input · {1} output tokens', outcome.usage.inputTokens, outcome.usage.outputTokens)"
        >{{ ui('{0} tokens', outcome.usage.inputTokens + outcome.usage.outputTokens) }}</span
      >
    </div>
  </li>
</template>

<script setup lang="ts">
import type { ConversationOutcome, ConversationRuntime, EvidenceSource, Turn } from '@word-gpt-plus/core'
import { computed, type DeepReadonly, defineAsyncComponent, defineComponent, h, nextTick, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import { useUiLanguage } from './ui-language.ts'

const ToolRecord = defineAsyncComponent(() => import('./ToolRecord.vue'))
const MarkdownMessage = defineAsyncComponent(async () => {
  try {
    return (await import('./MarkdownMessage.ts')).default
  } catch {
    // A missing renderer must never hide a completed response or inject it as HTML.
    return defineComponent({
      name: 'PlainMessage',
      inheritAttrs: false,
      props: { text: { type: String, required: true }, citations: { type: Array, required: true } },
      emits: ['copy', 'cite'],
      setup: props => () => h('p', { class: 'message-plain' }, props.text),
    })
  }
})
const { ui, valueText, dateTime } = useUiLanguage()
const { turn, context, outcome } = defineProps<{
  turn: DeepReadonly<Turn>
  toolResults: ReadonlyMap<string, { outcome: string; resultJson: string }>
  outcome: ConversationOutcome | undefined
  context: DeepReadonly<ConversationRuntime['view']['contexts'][number]> | undefined
  busy: boolean
  streaming: boolean
  canDraft: boolean
  hasRevision: boolean
  sessionId: string | undefined
}>()
const emit = defineEmits<{
  copy: [text: string]
  branch: [id: string]
  draft: [id: string]
  navigate: [source: EvidenceSource]
}>()
const sources = ref<HTMLElement>()
const sourceList = ref<HTMLDetailsElement>()
const text = computed(() =>
  turn.parts
    .filter(p => p.type === 'text')
    .map(p => p.text)
    .join('\n'),
)
const complete = computed(() => !!text.value && outcome?.outcome === 'completed')
const citations = computed(() => (context?.checked ? context.sources.map(s => s.label) : []))
async function showSource(label: string): Promise<void> {
  if (!sourceList.value || !citations.value.includes(label)) return
  const detail = sources.value?.querySelector<HTMLDetailsElement>(`[data-source="${label}"]`)
  if (!detail) return
  sourceList.value.open = true
  detail.open = true
  await nextTick()
  detail.querySelector('summary')?.focus({ preventScroll: true })
  detail.scrollIntoView({ block: 'nearest' })
}
</script>
