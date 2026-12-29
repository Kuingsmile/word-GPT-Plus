<template>
  <li class="turn" :data-role="turn.role" :data-turn-id="turn.id">
    <span class="sr-only">{{
      turn.role === 'user' ? ui('You') : turn.role === 'assistant' ? ui('Assistant') : ui('Tool record')
    }}</span>
    <form v-if="editing" class="turn-editor" @submit.prevent="resend" @keydown.esc="cancelEdit">
      <textarea
        ref="editor"
        v-model="draft"
        :aria-label="ui('Edit message')"
        :aria-describedby="editHint"
        rows="4"
        @keydown="editKey"
      />
      <p :id="editHint" class="fine">{{ revisionHint }}</p>
      <div class="button-row button-row-end">
        <button type="button" class="btn-sm" @click="cancelEdit">{{ ui('Cancel') }}</button>
        <button
          type="submit"
          class="btn-sm btn-primary"
          aria-keyshortcuts="Control+Enter Meta+Enter"
          :disabled="!canResend || !draft.trim()"
        >
          {{ ui('Resend') }}
        </button>
      </div>
    </form>
    <div v-else-if="turn.role === 'user'" class="user-message">
      <button
        v-if="text"
        ref="editButton"
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="ui('Edit & resend')"
        :title="ui('Edit & resend')"
        :disabled="!canResend"
        @click="editMessage"
      >
        <AppIcon name="pencil" :size="15" />
      </button>
      <p class="bubble message-plain">{{ text }}</p>
    </div>
    <div v-else class="assistant-body">
      <details v-if="turn.reasoning" class="thinking disclosure" data-testid="thinking">
        <summary>{{ thinkingLabel }}</summary>
        <p class="message-plain" tabindex="0">{{ turn.reasoning }}</p>
      </details>
      <template v-for="(part, index) in turn.parts" :key="index">
        <template v-if="part.type === 'text'">
          <MarkdownMessage
            v-if="part.text"
            :text="part.text"
            :citations="citations"
            :class="{ streaming }"
            :placement="connected && complete ? preference : undefined"
            :busy="busy"
            @insert="emit('insert', $event)"
            @copy="emit('copy', $event)"
            @cite="showSource"
          />
        </template>
        <ToolRecord
          v-else-if="part.type === 'tool_call'"
          :call="part"
          :result="toolResults.get(part.callId)"
          :activity="activity.get(part.callId)"
          :navigable="navigable"
          :pending="waitingForTools"
          @navigate="emit('navigate', $event)"
        />
      </template>
    </div>
    <aside v-if="context && context.sources.length" ref="sources" class="sources" :aria-label="ui('Document sources')">
      <details ref="sourceList" class="source-list">
        <summary>
          <AppIcon name="book" :size="15" />{{ ui('Sources') }} · {{ context.sources.length
          }}<AppIcon name="chevronDown" :size="14" />
        </summary>
        <ReferenceDetails
          v-for="source in context.sources"
          :key="source.label"
          class="source-item"
          :data-source="source.label"
        >
          <template #summary>
            <span class="source-label">[{{ source.label }}]</span> {{ source.source.title }}
          </template>
          <p tabindex="0">{{ source.source.excerpt }}</p>
          <p class="fine">{{ valueText(source.source.origin) }}</p>
        </ReferenceDetails>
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
        v-if="text && regeneratable"
        type="button"
        class="icon-button icon-button-sm"
        :title="ui('Regenerate')"
        :aria-label="ui('Regenerate')"
        :disabled="!canResend"
        @click="emit('regenerate', turn.id)"
      >
        <AppIcon name="retry" :size="15" />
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
      <ReplyActions
        v-if="complete"
        :text="text"
        :busy="busy"
        :connected="connected"
        :preference="preference"
        @insert="emit('insert', $event)"
      />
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
import type {
  AgentActivity,
  ConversationOutcome,
  ConversationRuntime,
  Settings,
  Turn,
  WordEdit,
} from '@word-gpt-plus/core'
import { computed, type DeepReadonly, defineAsyncComponent, defineComponent, h, nextTick, ref, useId } from 'vue'

import AppIcon from './AppIcon.vue'
import ReferenceDetails from './ReferenceDetails.vue'
import ReplyActions from './ReplyActions.vue'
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
      emits: ['copy', 'cite', 'insert'],
      setup: props => () => h('p', { class: 'message-plain' }, props.text),
    })
  }
})
const { ui, valueText } = useUiLanguage()
const { turn, context, outcome, streaming, canResend } = defineProps<{
  turn: DeepReadonly<Turn> & { reasoning?: string }
  toolResults: ReadonlyMap<string, { outcome: string; resultJson: string }>
  activity: ReadonlyMap<string, AgentActivity>
  navigable: boolean
  waitingForTools: boolean
  outcome: ConversationOutcome | undefined
  context: DeepReadonly<ConversationRuntime['view']['contexts'][number]> | undefined
  busy: boolean
  editing: boolean
  canResend: boolean
  regeneratable: boolean
  revisionHint: string
  streaming: boolean
  connected: boolean
  preference: Settings['insertionMode']
}>()
const emit = defineEmits<{
  copy: [text: string]
  edit: [id: string]
  resend: [id: string, text: string]
  regenerate: [id: string]
  branch: [id: string]
  navigate: [id: string]
  insert: [edit: Extract<WordEdit, { kind: 'insert_content' }>]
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
const editor = ref<HTMLTextAreaElement>()
const editButton = ref<HTMLButtonElement>()
const editHint = useId()
const draft = ref('')
async function editMessage() {
  // A Word read can fail before dispatch. Reopening the editor should recover the unsent change.
  draft.value ||= text.value
  emit('edit', turn.id)
  await nextTick()
  editor.value?.form?.scrollIntoView({ block: 'nearest' })
  editor.value?.focus()
}
async function cancelEdit(event: MouseEvent | KeyboardEvent) {
  if ('isComposing' in event && event.isComposing) return
  draft.value = ''
  emit('edit', '')
  await nextTick()
  editButton.value?.focus()
}
function resend() {
  if (canResend && draft.value.trim()) emit('resend', turn.id, draft.value)
}
function editKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    resend()
  }
}
const thinkingLabel = computed(() =>
  streaming && !text.value && turn.reasoning
    ? ui('Thinking… · {0} chars', Array.from(turn.reasoning).length)
    : ui('Thinking'),
)
const citations = computed(() => context?.sources.map(s => s.label) ?? [])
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
