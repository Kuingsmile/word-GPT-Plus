<template>
  <section ref="card" class="card receipt" :aria-label="t.receipt" data-testid="execution-receipt">
    <header class="card-header">
      <span class="card-icon" aria-hidden="true"
        ><AppIcon :name="receipt.code === 'ok' ? 'check' : 'warning'" :size="16"
      /></span>
      <h3 class="card-title">{{ t.receipt }}</h3>
      <p
        ref="status"
        class="card-status"
        role="status"
        aria-live="polite"
        tabindex="-1"
        data-testid="execution-status"
        :data-outcome="receipt.outcome"
        :data-code="receipt.code"
      >
        {{ t.results[receipt.outcome] }} · {{ t.codes[receipt.code] }}
      </p>
    </header>
    <p class="fine">
      {{
        receipt.direction === 'inverse'
          ? t.inverse
          : receipt.direction === 'accept_revisions'
            ? t.acceptRevisions
            : receipt.direction === 'reject_revisions'
              ? t.rejectRevisions
              : t.apply
      }}
      · {{ t.version }} {{ receipt.proposalVersion }}
    </p>
    <p v-if="receipt.tracking" class="fine" data-testid="tracking-cleanup">
      {{ t.trackingMode }}: {{ uiValue(language, receipt.tracking.original) }} ·
      {{ t.trackingCleanup[receipt.tracking.cleanup] }}
    </p>
    <ol v-if="receipt.operations.length > 1 || receipt.code !== 'ok'" class="receipt-ops">
      <li v-for="operation in receipt.operations" :key="operation.changeId" :data-change-id="operation.changeId">
        {{ t.operationResults[operation.status] }} · {{ t.codes[operation.code] }}
      </li>
    </ol>
    <section
      v-if="revisions.length"
      ref="revisionList"
      class="card-section"
      tabindex="-1"
      data-testid="native-revisions"
      :aria-label="t.revisionsTitle"
    >
      <h4>{{ t.revisionsTitle }}</h4>
      <p class="fine">{{ t.revisionAttribution }}</p>
      <ol class="plain-list">
        <li v-for="revision in revisions" :key="revision.changeId + revision.index" class="revision" tabindex="-1">
          <div class="revision-heading">
            <strong>{{ t.revisionTypes[revision.type] }}</strong>
            <button type="button" class="btn-sm" :disabled="disabled" @click="navigate(revision)">
              {{ t.navigateRevision }}
            </button>
          </div>
          <pre :class="revision.type === 'Deleted' ? 'diff-del' : 'diff-ins'">{{ revision.text }}</pre>
          <p class="fine">
            <bdi>{{ revision.author }}</bdi> ·
            <time :datetime="revision.date" :title="revision.date">{{ dateTime(revision.date) }}</time>
          </p>
        </li>
      </ol>
      <div ref="revisionActions" class="button-row revision-actions" tabindex="-1">
        <button type="button" :aria-label="t.rejectRevisions" :disabled="disabled" @click="review('reject')">
          <AppIcon name="close" :size="15" />{{ t.rejectListed }}
        </button>
        <button
          type="button"
          class="btn-primary"
          :aria-label="t.acceptRevisions"
          :disabled="disabled"
          @click="review('accept')"
        >
          <AppIcon name="check" :size="15" />{{ t.acceptListed }}
        </button>
      </div>
    </section>
    <div v-if="edits.execution.canRecover(receipt.id)" class="button-row">
      <button type="button" :disabled="disabled" @click="recover">
        <AppIcon name="undo" :size="15" />{{ t.restore }}
      </button>
    </div>
    <details class="disclosure fine-print">
      <summary>{{ t.checkWord }}</summary>
      <p>{{ t.nonAtomic }}</p>
      <p>{{ t.recovery }}</p>
      <p>{{ t.reference }}: {{ receipt.proposalId }} · {{ receipt.runId }} · {{ receipt.id }}</p>
    </details>
  </section>
</template>

<script setup lang="ts">
import type { ExecutionReceipt, NativeRevision, Settings } from '@word-gpt-plus/core'
import { computed, nextTick, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { reviewMessages } from './locales/review.ts'
import { uiValue } from './locales/ui.ts'
import { useUiLanguage } from './ui-language.ts'

const props = defineProps<{
  receipt: ExecutionReceipt
  controller: ConversationController
  followAgent: boolean
  language: Settings['language']
  running: boolean
}>()
const edits = props.controller.edits
const { dateTime } = useUiLanguage()
const revisions = computed(() => edits.execution.nativeRevisions)
const disabled = computed(
  () => edits.applying || props.running || props.controller.agentBusy || edits.reviewing || !edits.execution.available,
)
const t = computed(() => reviewMessages(props.language))
const status = ref<HTMLElement>()
const card = ref<HTMLElement>()
const revisionList = ref<HTMLElement>()
const revisionActions = ref<HTMLElement>()
function focus(node: HTMLElement | undefined, block: 'start' | 'end' = 'start') {
  node?.scrollIntoView({ block })
  node?.focus({ preventScroll: true })
}
defineExpose({
  focusStart: () => focus(revisionList.value),
  focusChange: (index: number) => focus(revisionList.value?.querySelectorAll<HTMLElement>('.revision')[index]),
  focusActions: () => focus(revisionActions.value, 'end'),
})
watch(
  () => edits.applying,
  async applying => {
    if (applying || props.receipt.outcome === 'planned') return
    await nextTick()
    if (props.followAgent || !card.value?.getClientRects().length) return
    const active = document.activeElement
    if (active !== document.body && !card.value.contains(active) && !active?.closest('.proposal-preview')) return
    card.value.scrollIntoView({ block: 'start' })
    status.value?.focus({ preventScroll: true })
  },
  { immediate: true },
)
async function recover(): Promise<void> {
  const initiating = document.activeElement
  try {
    await edits.execution.recover(props.receipt)
  } catch (error) {
    props.controller.error(error)
  }
  await nextTick()
  if (
    document.activeElement === initiating ||
    !initiating?.isConnected ||
    (document.activeElement === document.body && initiating instanceof HTMLElement && initiating.matches(':disabled'))
  )
    status.value?.focus()
}
async function review(action: 'accept' | 'reject'): Promise<void> {
  const initiating = document.activeElement
  try {
    await edits.execution.reviewNativeRevisions(action)
  } catch (error) {
    props.controller.error(error)
  }
  await nextTick()
  if (
    document.activeElement === initiating ||
    !initiating?.isConnected ||
    (document.activeElement === document.body && initiating instanceof HTMLElement && initiating.matches(':disabled'))
  )
    status.value?.focus()
}
async function navigate(revision: NativeRevision): Promise<void> {
  try {
    await edits.execution.navigateNativeRevision(revision.changeId, revision.index)
  } catch (error) {
    props.controller.error(error)
  }
}
</script>
