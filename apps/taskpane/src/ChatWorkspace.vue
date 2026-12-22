<template>
  <section class="chat-view" aria-labelledby="chat-title">
    <h2 id="chat-title" class="sr-only">{{ ui('Conversation') }}</h2>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="chat-phase">
      {{ valueText(view?.phase ?? 'idle') }}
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
          :scopes="documentScopes"
          :connected="!!connection"
          :allow-edits="proposalAvailable"
          :compact="!!composer?.hasContext"
          :busy="running || applying || reviewing"
          @choose="composer?.useStarter($event)"
        />
        <ol class="turns">
          <ConversationTurn v-for="turn in messageTurns" :key="turn.id" v-bind="turnProps(turn)" v-on="turnActions" />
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
          :retry-available="view.retryAvailable"
          :can-edit="!!failedPrompt"
          :busy="running || applying || reviewing || agentBusy"
          @edit="restorePrompt"
          @retry="act(() => controller.retry())"
          @connection="repairConnection"
        />
        <div v-else-if="view?.retryAvailable && !running" class="button-row">
          <button type="button" class="btn-sm" @click="act(() => controller.retry())">
            <AppIcon name="retry" :size="14" />{{ ui('Retry generation') }}
          </button>
        </div>
        <p v-if="view?.eligibleCalls && !agent" class="notice">
          <AppIcon name="info" :size="16" />
          <span>{{
            ui(
              'Past tool actions are read-only. To use document tools again, start a new Agent task and review its permissions.',
            )
          }}</span>
        </p>
        <AgentPanel v-if="workflow === 'agent' || agentBusy" :controller="controller" />
        <ProposalPreview
          v-if="proposal"
          ref="previewCard"
          :key="proposal.plan.proposal.id"
          :proposal="proposal"
          :controller="controller"
          :running="running"
          :language="language"
          @vue:mounted="onReviewMounted"
        />
        <EditReceipt
          v-if="execution"
          ref="receiptCard"
          :receipt="execution"
          :controller="controller"
          :follow-agent="agentBusy || (!!agentReply && execution.direction === 'apply')"
          :language="language"
          :running="running"
        />
        <DraftInsertion
          v-if="draft"
          :key="draft.runId"
          :text="draft.text"
          :local="draft.local"
          :format="draftFormat"
          :controller="controller"
          :settings="{ ...settings, language }"
          :busy="running || applying || reviewing || controller.drafts.binding"
          :available="proposalAvailable"
          @close="closeDraft"
          @vue:mounted="onDraftMounted"
        />
        <DocumentPreview
          v-if="controller.context.previewed && snapshot && workflow !== 'agent' && !running"
          :key="snapshot.id"
          :snapshot="snapshot"
          :ordinal="previewOrdinal"
          :busy="reviewing || applying || agentBusy"
          @read="readGroup"
        />
        <details
          v-if="receiptHistory.length"
          class="card disclosure history-receipts"
          data-testid="saved-edit-receipts"
        >
          <summary>{{ ui('Edit history ·') }} {{ receiptHistory.length }}</summary>
          <p class="fine">
            {{ ui('Restore is available while Word can still verify a change. You can also use Undo in Word.') }}
          </p>
          <ul>
            <li v-for="receipt in receiptHistory" :key="receipt.id" :data-receipt-id="receipt.id">
              <code :title="receipt.id">#{{ receipt.id.slice(-8) }}</code> ·
              <time :datetime="receipt.at" :title="receipt.at">{{ dateTime(receipt.at) }}</time> ·
              {{ valueText(receipt.direction) }} · {{ reviewText.results[receipt.outcome] }} ·
              {{ reviewText.codes[receipt.code] }}
              <button
                v-if="controller.edits.execution.canRecover(receipt.id)"
                type="button"
                class="btn-sm"
                :disabled="running || applying || reviewing || agentBusy || !controller.edits.execution.available"
                @click="act(() => controller.edits.execution.recover(receipt))"
              >
                {{ reviewText.restore }}
              </button>
              <span v-else-if="controller.edits.execution.hasNewerEdits(receipt.id)" class="fine">
                {{ ui('Undo newer edits to this paragraph first.') }}
              </span>
              <button
                v-else-if="controller.edits.execution.canReviewRevisions(receipt.id)"
                type="button"
                class="btn-sm"
                :disabled="running || applying || reviewing || agentBusy"
                @click="act(() => showRevisions(receipt))"
              >
                {{ ui('Review Word revisions') }}
              </button>
              <p v-if="receipt.tracking">
                {{ reviewText.trackingMode }}: {{ valueText(receipt.tracking.original) }} ·
                {{ reviewText.trackingCleanup[receipt.tracking.cleanup] }}
              </p>
              <ul>
                <li v-for="operation in receipt.operations" :key="operation.changeId">
                  {{ reviewText.operationResults[operation.status] }} · {{ reviewText.codes[operation.code] }}
                </li>
              </ul>
            </li>
          </ul>
        </details>
        <ol v-if="agentReply" class="turns">
          <ConversationTurn :key="agentReply.id" v-bind="turnProps(agentReply)" v-on="turnActions" />
        </ol>
      </div>
    </div>

    <MessageComposer
      ref="composer"
      :controller="controller"
      :models="models"
      :visible="visible"
      :review-focused="reviewFocused || (!!draft?.local && !canFocusReview)"
      @start="onSend"
      @local-draft="openLocalDraft"
      @connection="emit('connection')"
    >
      <ReviewNavigation
        v-if="canFocusReview"
        :count="revisionCount || controller.edits.proposalCount"
        :revisions="!!revisionCount"
        :focused="reviewFocused"
        :busy="applying || reviewing"
        @toggle="toggleReview"
        @jump="reviewCard?.focusChange($event)"
        @actions="reviewCard?.focusActions()"
      />
      <button
        v-else-if="draft?.local"
        type="button"
        class="btn-sm local-draft-return"
        :disabled="running || applying || reviewing || controller.drafts.binding"
        @click="closeDraft"
      >
        <AppIcon name="back" :size="14" />{{ ui('Back to conversation') }}
      </button>
      <button
        v-else-if="!followTail && !showEmptyState && !controller.context.previewed && !draft"
        type="button"
        class="jump-latest"
        @click="jumpToLatest"
      >
        <AppIcon name="arrowDown" :size="14" />{{ ui('Jump to latest') }}
      </button>
      <p class="toast" :class="{ 'sr-only': !copyStatus }" role="status" aria-live="polite">
        {{ statusText(copyStatus) }}
      </p>
    </MessageComposer>
  </section>
</template>

<script setup lang="ts">
import type { EvidenceSource, ExecutionReceipt } from '@word-gpt-plus/core'
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ChatWelcome from './ChatWelcome.vue'
import type { ConversationController } from './conversation-controller.ts'
import ConversationTurn from './ConversationTurn.vue'
import { recipeMessages } from './locales/recipes.ts'
import { reviewMessages } from './locales/review.ts'
import { taskName } from './locales/tasks.ts'
import MessageComposer from './MessageComposer.vue'
import type { ModelSession } from './model-session.ts'
import ReviewNavigation from './ReviewNavigation.vue'
import { useUiLanguage } from './ui-language.ts'
import { useTranscript } from './use-transcript.ts'

const DocumentPreview = defineAsyncComponent(() => import('./DocumentPreview.vue'))
const ChatFailure = defineAsyncComponent(() => import('./ChatFailure.vue'))
const AgentPanel = defineAsyncComponent(() => import('./AgentPanel.vue'))
const ProposalPreview = defineAsyncComponent(() => import('./ProposalPreview.vue'))
const DraftInsertion = defineAsyncComponent(() => import('./DraftInsertion.vue'))
const EditReceipt = defineAsyncComponent(() => import('./EditReceipt.vue'))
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
const agent = computed(() => controller.agent.view)
const agentBusy = computed(() => controller.agentBusy)
const proposal = computed(() => controller.edits.proposalView)
const reviewing = computed(() => controller.edits.reviewing)
const draft = computed(() => controller.drafts.active)
const draftFormat = computed(() => controller.drafts.format)
const settings = computed(() => controller.repository.settings)
const requestRecipe = computed(() => controller.requestRecipe)
const recipeText = computed(() => recipeMessages(language.value))
const reviewText = computed(() => reviewMessages(language.value))
const proposalAvailable = computed(() => controller.edits.proposalAvailable)
const applying = computed(() => controller.edits.applying)
const execution = computed(() => controller.edits.execution.receipt)
const receiptHistory = computed(() => controller.edits.execution.history(controller.repository.data.operations))
const documentScopes = computed(() => controller.context.scopes)
const snapshot = computed(() => controller.context.snapshot)
// A draft owns its own scroll position, especially when a format change adds a long preview.
const { transcript, column, followTail, updateFollow, jumpToLatest, followLatest } = useTranscript(
  () => visible && !draft.value,
)
const previewOrdinal = ref<number>()

const composer = ref<InstanceType<typeof MessageComposer>>()
const workflow = computed(() => composer.value?.workflow ?? 'ask')
const running = computed(() => controller.running)
let copyTimer: ReturnType<typeof setTimeout> | undefined
function onSend(): void {
  copyStatus.value = ''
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
watch(
  () => controller.context.previewed,
  shown => {
    if (shown) followTail.value = false
  },
)
async function readGroup(group: number, ordinal?: number): Promise<void> {
  previewOrdinal.value = ordinal
  await composer.value?.readGroup(group)
  await nextTick()
  previewOrdinal.value = undefined
}
const turns = computed(() => view.value?.conversation.turns.filter(turn => turn.role !== 'tool') ?? [])
// Keep the final answer visible below the cards for the edits it describes.
const agentReply = computed(() => {
  const last = turns.value.at(-1)
  if (workflow.value === 'agent' && agent.value?.phase === 'completed' && proposal.value && last?.role === 'assistant')
    return last
  return undefined
})
// Opening a review pauses transcript following. The decision returns to the live conversation.
watch(
  () => agent.value?.phase,
  (phase, previous) => {
    if (!visible || draft.value) return
    if (previous === 'waiting_review' && phase === 'running') jumpToLatest()
    if (phase === 'completed' && agentReply.value && followTail.value) jumpToLatest()
  },
  { flush: 'post' },
)
const messageTurns = computed(() => (agentReply.value ? turns.value.slice(0, -1) : turns.value))
const turnActions = {
  branch: (id: string) => act(() => controller.branch(id)),
  draft: useAsDraft,
  copy: copyResponse,
  navigate: (source: EvidenceSource) => act(() => controller.context.navigate(source)),
}
function turnProps(turn: (typeof turns.value)[number]) {
  const outcome = outcomes.value.get(turn.id)
  return {
    turn,
    outcome,
    context: contexts.value.get(turn.id),
    toolResults: toolResults.value,
    busy: running.value || applying.value || reviewing.value || agentBusy.value,
    sessionId: snapshot.value?.binding.sessionId,
    streaming: !!view.value?.activeRunId && turn === turns.value.at(-1),
    hasRevision: controller.drafts.hasRevision(turn.conversationId, outcome?.correlationId),
    canDraft:
      draft.value?.runId !== outcome?.correlationId && proposal.value?.plan.proposal.runId !== outcome?.correlationId,
  }
}
const toolResults = computed<ReadonlyMap<string, { outcome: string; resultJson: string }>>(previous => {
  if (previous && view.value?.activeRunId) return previous
  const results = new Map<string, { outcome: string; resultJson: string }>()
  for (const turn of view.value?.conversation.turns ?? [])
    if (turn.role === 'tool')
      for (const part of turn.parts) if (part.type === 'tool_result') results.set(part.callId, part)
  return results
})
// Tool previews and receipts can exist before any message; the greeting only shows on a truly empty pane.
const showEmptyState = computed(
  () =>
    !turns.value.length &&
    !controller.context.previewed &&
    !proposal.value &&
    !execution.value &&
    !draft.value &&
    !agent.value &&
    workflow.value !== 'agent' &&
    !view.value?.error,
)
const contexts = computed(
  () => new Map(view.value?.contexts.map(context => [context.assistantTurnId, context] as const)),
)
const outcomes = computed(
  () => new Map(view.value?.outcomes.map(outcome => [outcome.assistantTurnId, outcome] as const)),
)
const awaitingFirstToken = computed(() => {
  if (!running.value) return false
  const last = turns.value.at(-1)
  return !last || last.role !== 'assistant' || !last.parts.some(part => part.type === 'text' && part.text)
})
const progressLabel = computed(() => {
  if (view.value?.phase === 'preparing_context' && composer.value?.hasScope) return 'Reading Word excerpts…'
  if (workflow.value === 'propose') return 'Preparing an edit proposal…'
  if (workflow.value === 'agent') return 'Working on your request…'
  if (contexts.value.has(turns.value.at(-1)?.id ?? '')) return 'Preparing a response with checked sources…'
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
const previewCard = ref<InstanceType<typeof ProposalPreview>>()
const receiptCard = ref<InstanceType<typeof EditReceipt>>()
async function showRevisions(receipt: ExecutionReceipt) {
  controller.edits.execution.showRevisions(receipt)
  showComposer.value = false
  followTail.value = false
  await nextTick()
  receiptCard.value?.focusStart()
}
const revisionCount = computed(() => controller.edits.execution.nativeRevisions.length)
const reviewCard = computed(() => (revisionCount.value ? receiptCard.value : previewCard.value))
const canFocusReview = computed(
  () =>
    !running.value &&
    (!agentBusy.value || agent.value?.phase === 'waiting_review') &&
    (!!revisionCount.value || (proposal.value?.status === 'proposed' && !!controller.edits.proposalCount)),
)
const showComposer = ref(false)
const reviewFocused = computed(() => canFocusReview.value && !showComposer.value)
async function toggleReview(): Promise<void> {
  showComposer.value = !showComposer.value
  await nextTick()
  if (reviewFocused.value) {
    followTail.value = false
    reviewCard.value?.focusStart()
  } else {
    composer.value?.focus()
  }
}
// Wait for lazy-loaded review controls before scrolling. Keep the reader's position if they moved away.
let reviewFromTray = false
let pendingReview = false
function onReviewMounted(): void {
  if (pendingReview) revealReview()
}
watch(
  () =>
    proposal.value?.status === 'proposed' && agent.value?.phase !== 'running'
      ? proposal.value.plan.proposal.id
      : undefined,
  async (id, previous) => {
    if (!id || id === previous) return
    pendingReview = false
    reviewFromTray = !!composer.value?.dismissTool()
    showComposer.value = !!composer.value?.hasText && !reviewFromTray
    if (reviewFromTray || followTail.value || controller.edits.proposalOrigin === 'draft') {
      followTail.value = false
      pendingReview = true
      await nextTick()
      revealReview()
    }
  },
)
function revealReview(): void {
  const card = transcript.value?.querySelector<HTMLElement>('[data-testid="proposal-preview"]')
  if (!card || !visible) return
  pendingReview = false
  card.scrollIntoView({ block: 'start' })
  if (reviewFromTray || reviewFocused.value) previewCard.value?.focusStart()
  reviewFromTray = false
  void nextTick(updateFollow)
}
async function act(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    controller.error(error)
  }
}
let draftRequested = false
function openLocalDraft(): void {
  controller.drafts.openLocal()
  draftRequested = !!draft.value?.local
}
async function closeDraft(): Promise<void> {
  controller.drafts.update(null)
  await nextTick()
  if (!draft.value) composer.value?.focus()
}
function useAsDraft(turnId: string): void {
  try {
    const same = draft.value?.runId
    controller.drafts.open(turnId)
    if (same && same === draft.value?.runId) focusDraft()
    else draftRequested = true
  } catch (error) {
    controller.error(error)
  }
}
function onDraftMounted(): void {
  if (followTail.value || draftRequested) focusDraft()
  draftRequested = false
}
function focusDraft(): void {
  const draft = transcript.value?.querySelector<HTMLElement>('[data-testid="draft-insertion"]')
  if (!draft) return
  followTail.value = false
  draft.scrollIntoView({ block: 'start' })
  if (draftRequested) (draft.querySelector('textarea') ?? draft).focus({ preventScroll: true })
  void nextTick(updateFollow)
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
