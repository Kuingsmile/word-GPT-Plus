<template>
  <section class="chat-view" aria-labelledby="chat-title">
    <h2 id="chat-title" class="sr-only">{{ ui('Conversation') }}</h2>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="chat-phase">
      {{ phaseText }}
    </p>
    <div
      ref="transcript"
      class="chat-scroll"
      tabindex="0"
      role="region"
      :aria-label="ui('Conversation messages')"
      @scroll="updateFollow"
    >
      <div ref="column" class="chat-column">
        <ChatWelcome
          v-if="showEmptyState"
          :in-word="!!controller.context.port"
          :attached="!!controller.context.attachment"
          :connected="!!connection"
          :allow-edits="controller.agent.available"
          :compact="!!composer?.hasContext"
          :busy="running || applying"
          @choose="composer?.useStarter($event)"
        />
        <ol class="turns">
          <ConversationTurn v-for="turn in turns" :key="turn.id" v-bind="turnProps(turn)" v-on="turnActions" />
        </ol>
        <p v-if="requestRecipe" class="fine" data-testid="pinned-task">
          {{ recipeText.request }} · {{ taskName(language, requestRecipe) }} · r{{ requestRecipe.revision }} ·
          {{ valueText(requestRecipe.provenance.origin) }}
        </p>
        <div v-if="awaitingFirstToken" class="response-progress" aria-hidden="true">
          <div class="typing"><span /><span /><span /></div>
          <span v-if="progressLabel">{{ ui(progressLabel) }}</span>
        </div>
        <ChatFailure
          v-if="view?.error"
          :key="view.error.correlationId"
          :error="view.error"
          :retry-available="view.retryAvailable && (controller.selectionOnly || controller.attachmentsReady)"
          :can-edit="!!failedPrompt"
          :busy="running || applying"
          @edit="restorePrompt"
          @retry="act(() => controller.retry())"
          @connection="repairConnection"
        />
        <div
          v-else-if="view?.retryAvailable && !running && (controller.selectionOnly || controller.attachmentsReady)"
          class="button-row"
        >
          <button type="button" class="btn-sm" @click="act(() => controller.retry())">
            <AppIcon name="retry" :size="14" />{{ ui('Retry generation') }}
          </button>
        </div>
        <AgentPanel v-if="workflow === 'agent' || controller.agentBusy" :controller="controller" />
        <details v-if="receiptHistory.length" class="disclosure history-receipts" data-testid="saved-edit-receipts">
          <summary>{{ ui('Edit history ·') }} {{ receiptHistory.length }}</summary>
          <ul>
            <li v-for="receipt in receiptHistory" :key="receipt.id">
              <time :datetime="receipt.at" :title="receipt.at">{{ dateTime(receipt.at) }}</time> ·
              {{ receipt.schemaVersion === 2 ? ui(agentToolLabel(receipt.action)) : valueText(receipt.direction) }} ·
              {{ valueText(receipt.outcome) }}
              <span v-if="receipt.schemaVersion === 2 && receipt.code !== 'ok'">
                {{ wordError(language, receipt.code, receipt.officeCode) }}
              </span>
            </li>
          </ul>
        </details>
      </div>
    </div>

    <ConfirmDialog
      :open="!!regenerateId"
      :title="ui('Replace this reply?')"
      :description="revisionHint"
      :confirm="ui('Regenerate')"
      :busy="!canResend"
      @confirm="regenerate(regenerateId)"
      @cancel="regenerateId = ''"
      @focus-fallback="composer?.focus()"
    />
    <MessageComposer
      ref="composer"
      :controller="controller"
      :models="models"
      :visible="visible"
      @start="onSend"
      @connection="emit('connection')"
    >
      <button v-if="!followTail && !showEmptyState" type="button" class="jump-latest" @click="jumpToLatest">
        <AppIcon name="arrowDown" :size="14" />{{ ui('Jump to latest') }}
      </button>
      <p class="toast" :class="{ 'sr-only': !copyStatus }" role="status" aria-live="polite">
        {{ statusText(copyStatus) }}
      </p>
    </MessageComposer>
  </section>
</template>

<script setup lang="ts">
import type { WordEdit } from '@word-gpt-plus/core'
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ChatWelcome from './ChatWelcome.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import type { ConversationController } from './conversation-controller.ts'
import ConversationTurn from './ConversationTurn.vue'
import { agentToolLabel } from './locales/agent.ts'
import { recipeMessages } from './locales/recipes.ts'
import { taskName } from './locales/tasks.ts'
import { wordError } from './locales/word.ts'
import MessageComposer from './MessageComposer.vue'
import type { ModelSession } from './model-session.ts'
import { useUiLanguage } from './ui-language.ts'
import { useTranscript } from './use-transcript.ts'

const ChatFailure = defineAsyncComponent(() => import('./ChatFailure.vue'))
const AgentPanel = defineAsyncComponent(() => import('./AgentPanel.vue'))
const { language, ui, statusText, valueText, dateTime } = useUiLanguage()

const { controller, visible, models } = defineProps<{
  controller: ConversationController
  visible: boolean
  models: ModelSession
}>()
const emit = defineEmits<{ connection: [] }>()
const view = computed(() => controller.chatView)
const connection = computed(() => controller.transport?.label ?? '')
const copyStatus = ref('')
const requestRecipe = computed(() => controller.requestRecipe)
const recipeText = computed(() => recipeMessages(language.value))
const applying = computed(() => controller.edits.applying)
const receiptHistory = computed(() => {
  const id = controller.runtime?.conversationId
  return controller.repository.data.operations.filter(r => r.conversationId === id).reverse()
})
const editingId = ref('')
const { transcript, column, followTail, updateFollow, jumpToLatest, followLatest } = useTranscript(
  () => visible && !showEmptyState.value && !editingId.value,
)

const composer = ref<InstanceType<typeof MessageComposer>>()
const workflow = computed(() => composer.value?.workflow ?? 'ask')
const running = computed(() => controller.running)
const regenerateId = ref('')
const canResend = computed(
  () =>
    !running.value &&
    !applying.value &&
    !!connection.value &&
    controller.attachmentsReady &&
    ['persistent', 'memory'].includes(controller.repository.mode) &&
    (workflow.value === 'ask' || controller.agent.available),
)
const revisionHint = computed(() => {
  const hint = ui('This replaces the reply and all later messages using the current model and attachments.')
  return workflow.value === 'agent' && controller.context.port
    ? hint + ' ' + ui('Previous Word edits remain. Agent may edit Word again.')
    : hint
})
let copyTimer: ReturnType<typeof setTimeout> | undefined
function onSend(): void {
  copyStatus.value = ''
  editingId.value = ''
  regenerateId.value = ''
  jumpToLatest()
}
watch(
  () => controller.sessionVersion,
  () => void nextTick(onSend),
)
watch(
  () => visible,
  shown => {
    if (shown) void followLatest()
  },
)
const turns = computed(() => view.value?.conversation.turns.filter(turn => turn.role !== 'tool') ?? [])
// Announce the phase change once. The disclosure itself shows the live character count.
const phaseText = computed(() => {
  const last = turns.value.at(-1)
  return view.value?.phase === 'streaming' &&
    last?.reasoning &&
    !last.parts.some(part => part.type === 'text' && part.text)
    ? ui('Thinking…')
    : valueText(view.value?.phase ?? 'idle')
})
function submitRevision(work: () => Promise<void>) {
  if (!canResend.value) return
  onSend()
  void act(work)
  void nextTick(() => {
    jumpToLatest()
    composer.value?.focus()
  })
}
function regenerate(id: string) {
  submitRevision(() => controller.regenerate(id, workflow.value))
}
const turnActions = {
  edit: (id: string) => {
    editingId.value = id
  },
  resend: (id: string, text: string) => submitRevision(() => controller.editAndResend(id, text, workflow.value)),
  regenerate: (id: string) => {
    if (turns.value.at(-1)?.id !== id || (workflow.value === 'agent' && controller.context.port))
      regenerateId.value = id
    else regenerate(id)
  },
  branch: (id: string) => act(() => controller.branch(id)),
  navigate: (id: string) => act(() => controller.edits.navigate(id)),
  insert: (edit: Extract<WordEdit, { kind: 'insert_content' }>) => act(() => controller.edits.insert(edit)),
  copy: copyResponse,
}
function turnProps(turn: (typeof turns.value)[number]) {
  const outcome = outcomes.value.get(turn.id)
  return {
    turn,
    outcome,
    editing: editingId.value === turn.id,
    canResend: canResend.value && (!editingId.value || editingId.value === turn.id),
    regeneratable: outcome
      ? outcome.outcome === 'completed'
      : view.value?.conversation.turns[turn.sequence - 1]?.role === 'user',
    revisionHint: revisionHint.value,
    context: contexts.value.get(turn.id),
    toolResults: toolResults.value,
    activity: activity.value,
    navigable: controller.agent.canNavigate && !applying.value,
    waitingForTools: view.value?.phase === 'waiting_tools' && turn === turns.value.at(-1),
    busy: running.value || applying.value,
    connected: !!controller.context.port,
    preference: controller.repository.settings.insertionMode,
    streaming: !!view.value?.activeRunId && turn === turns.value.at(-1),
  }
}
const activity = computed(() => new Map(controller.agent.view?.activity.map(item => [item.callId, item] as const)))
const toolResults = computed<ReadonlyMap<string, { outcome: string; resultJson: string }>>(previous => {
  if (previous && view.value?.activeRunId && view.value.phase === 'streaming') return previous
  const results = new Map<string, { outcome: string; resultJson: string }>()
  for (const turn of view.value?.conversation.turns ?? [])
    if (turn.role === 'tool')
      for (const part of turn.parts) if (part.type === 'tool_result') results.set(part.callId, part)
  return results
})
const showEmptyState = computed(() => !turns.value.length && !view.value?.error)
watch(showEmptyState, async empty => {
  if (!empty) return
  await nextTick()
  if (transcript.value) transcript.value.scrollTop = 0
})
const contexts = computed(
  () => new Map(view.value?.contexts.map(context => [context.assistantTurnId, context] as const)),
)
const outcomes = computed(
  () => new Map(view.value?.outcomes.map(outcome => [outcome.assistantTurnId, outcome] as const)),
)
const awaitingFirstToken = computed(() => {
  if (!running.value) return false
  const last = turns.value.at(-1)
  return (
    !last ||
    last.role !== 'assistant' ||
    (!last.reasoning && !last.parts.some(part => part.type === 'tool_call' || (part.type === 'text' && part.text)))
  )
})
const progressLabel = computed(() => {
  if (view.value?.phase === 'preparing_context') {
    if (controller.selectionOnly) return 'Reading Word selection…'
    if (controller.context.attachment) return 'Reading Word document…'
  }
  if (workflow.value === 'agent') return 'Working on your request…'
  return ''
})
const failedPrompt = computed(() => {
  if (!view.value?.error || composer.value?.hasText) return ''
  const id = view.value.outcomes.find(o => o.correlationId === view.value?.error?.correlationId)?.requestTurnId
  const turn = turns.value.find(t => t.id === id && t.role === 'user')
  return (
    turn?.parts
      .filter(p => p.type === 'text')
      .map(p => p.text)
      .join('\n') ?? ''
  )
})
function restorePrompt(): void {
  if (!failedPrompt.value) return
  composer.value?.restore(failedPrompt.value)
}
function repairConnection(): void {
  restorePrompt()
  emit('connection')
}
watch(() => view.value?.conversation.turns, followLatest)
async function act(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    controller.error(error)
  }
}
async function copyResponse(text: string): Promise<void> {
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(text)
    copyStatus.value = 'Response copied.'
  } catch {
    copyStatus.value = 'Copy unavailable. Select and copy the response text.'
  }
  copyTimer = setTimeout(() => (copyStatus.value = ''), 4000)
}
onUnmounted(() => clearTimeout(copyTimer))
</script>
