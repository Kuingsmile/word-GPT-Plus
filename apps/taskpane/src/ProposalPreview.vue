<template>
  <section
    ref="section"
    class="card proposal-preview"
    :aria-label="t.preview"
    :aria-busy="edits.reviewing || edits.applying"
    data-testid="proposal-preview"
  >
    <header class="card-header">
      <span class="card-icon" aria-hidden="true"><AppIcon name="pencil" :size="16" /></span>
      <h3 class="card-title">
        {{ t.title }} <span class="fine">v{{ proposal.plan.proposal.version }}</span>
      </h3>
      <p
        ref="announcement"
        class="card-status"
        role="status"
        aria-live="polite"
        tabindex="-1"
        data-testid="proposal-status"
        :data-status="proposal.status"
        :data-plan="proposal.plan.status"
      >
        {{ proposal.status === 'proposed' ? t.planStatuses[proposal.plan.status] : t.statuses[proposal.status] }}
      </p>
    </header>
    <button v-if="settled" class="btn-sm" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
      {{ ui(expanded ? 'Hide details' : 'Show details') }}
    </button>
    <template v-if="!settled || expanded">
      <p class="card-intro">{{ edits.insertionMode === null ? proposal.plan.proposal.intent : t.draftReview }}</p>
      <div class="button-row">
        <p role="status" class="fine" data-testid="selected-count">
          {{ t.selected(selectedIds.length, choices.length) }}
        </p>
        <button
          v-if="choices.length > 1"
          class="btn-sm"
          type="button"
          :disabled="!editable || dirty"
          @click="toggleAll"
        >
          {{ selectedIds.length === choices.length ? t.deselectAll : t.selectAll }}
        </button>
      </div>
      <p
        v-if="edits.insertionMode !== null && !choices.some(change => change.anchor.local?.kind === 'draft')"
        class="fine"
        data-testid="review-insertion-mode"
      >
        {{ t.placement }} · {{ t.modes[edits.insertionMode] }}
      </p>
      <p v-if="proposal.plan.status === 'noop' && selectedIds.length === choices.length" class="notice">
        {{ t.noChanges }}
      </p>
      <ol class="change-list">
        <li
          v-for="(change, index) in choices"
          :key="change.id"
          class="change"
          :class="{ excluded: !selectedIds.includes(change.id) }"
          :data-change-id="change.id"
          tabindex="-1"
          :aria-label="ui('Change {0}', index + 1)"
        >
          <div class="change-head">
            <label
              ><input
                type="checkbox"
                :checked="selectedIds.includes(change.id)"
                :disabled="!editable || dirty"
                @change="select(change.id, ($event.target as HTMLInputElement).checked)"
              />{{ t.include(index) }}</label
            >
            <span class="badge">{{ t.operations[change.suggestion.operation] }}</span>
          </div>
          <p class="change-meta">{{ t.target }}: {{ change.anchor.source.title }}</p>
          <p v-if="change.textSpan !== undefined" class="fine">{{ t.picturePosition(change.textSpan) }}</p>
          <template v-if="change.anchor.local?.kind === 'draft'">
            <p data-testid="proposal-placement">{{ t.placements[change.anchor.local.placement] }}</p>
            <pre v-if="change.anchor.reference.expectedText" class="diff-del" data-testid="proposal-placement-anchor">{{
              change.anchor.reference.expectedText
            }}</pre>
          </template>
          <p v-if="change.anchor.local?.kind === 'cell'" data-testid="proposal-cell-position">
            {{ t.cellPosition(change.anchor.local.row + 1, change.anchor.local.column + 1) }}
          </p>
          <p v-if="change.suggestion.rationale">{{ change.suggestion.rationale }}</p>
          <p v-if="change.original === change.replacement && textual(change)" class="fine">
            {{ t.unchanged }}
          </p>
          <div class="diff">
            <p class="diff-label">{{ t.original }}</p>
            <pre class="diff-del" data-testid="proposal-original">{{ change.original }}</pre>
            <template v-if="change.destination">
              <p class="diff-label">{{ t.moveAfter }} · ¶{{ change.destination.ordinal + 1 }}</p>
              <pre class="diff-ins" data-testid="proposal-move-destination">{{
                change.destination.reference.expectedText
              }}</pre>
            </template>
            <template v-else>
              <p class="diff-label">{{ t.proposed }}</p>
              <pre class="diff-ins" data-testid="proposal-replacement">{{ change.replacement }}</pre>
            </template>
          </div>
          <NewContentPreview v-if="change.richContent" :content="change.richContent" :language="language" />
          <p v-if="change.suggestion.operation === 'set_style'">
            {{ t.style }}: {{ change.anchor.style ?? t.unknownStyle }} → {{ change.suggestion.style }}
          </p>
          <div
            v-if="change.suggestion.operation === 'organize'"
            class="card-section"
            data-testid="organization-properties"
          >
            <p v-if="change.suggestion.format.style">
              {{ t.style }}: {{ change.anchor.organization?.style.name }} →
              {{
                typeof change.suggestion.format.style === 'string'
                  ? change.suggestion.format.style
                  : change.suggestion.format.style.name
              }}
            </p>
            <template v-if="change.suggestion.format.kind === 'paragraph'">
              <p v-if="change.suggestion.format.leftIndent !== undefined">
                {{ t.leftIndent }}: {{ change.anchor.organization?.leftIndent }} →
                {{ change.suggestion.format.leftIndent }}
              </p>
              <p v-if="change.suggestion.format.firstLineIndent !== undefined">
                {{ t.firstLineIndent }}: {{ change.anchor.organization?.firstLineIndent }} →
                {{ change.suggestion.format.firstLineIndent }}
              </p>
              <p v-if="change.suggestion.format.list">
                {{ t.level }}: {{ change.anchor.organization?.list?.level ?? '—' }} →
                {{ change.suggestion.format.list.level }} ·
                {{
                  change.suggestion.format.list.type === 'number'
                    ? t.numbered
                    : change.suggestion.format.list.type === 'bullet'
                      ? t.bulleted
                      : t.existingList
                }}
              </p>
              <p v-if="change.suggestion.format.pageBreak">{{ t.pageBreakAtStart }}</p>
            </template>
          </div>
          <details
            v-if="
              !settled &&
              selectedIds.includes(change.id) &&
              (change.suggestion.operation === 'replace_text' ||
                change.suggestion.operation === 'insert_text' ||
                change.suggestion.operation === 'insert_content' ||
                change.suggestion.operation === 'replace_cell')
            "
            class="disclosure revise"
          >
            <summary>{{ t.revise }}</summary>
            <textarea
              v-model="replacements[change.id]"
              :aria-label="t.revise + ' ' + (index + 1)"
              :disabled="!editable || (dirty && replacements[change.id] === change.replacement)"
              :maxlength="proposalLimits.text"
              rows="3"
            />
            <div class="button-row">
              <button
                type="button"
                class="btn-sm"
                :disabled="!editable || replacements[change.id] === change.replacement"
                @click="act(() => edits.reviseProposal(change.id, replacements[change.id] ?? ''))"
              >
                {{ t.update }}
              </button>
              <button
                v-if="replacements[change.id] !== change.replacement"
                type="button"
                class="btn-sm"
                :disabled="!editable"
                @click="replacements[change.id] = change.replacement"
              >
                {{ ui('Discard revision') }}
              </button>
            </div>
          </details>
          <details class="disclosure fine-print">
            <summary>{{ t.sources }}</summary>
            <p v-if="change.preservation === 'new_content_only'">{{ t.richBoundary }}</p>
            <p v-else-if="textual(change)">{{ t.plainFormatting }}</p>
            <p v-for="source in change.sources" :key="source.id">{{ source.title }}: {{ source.excerpt }}</p>
            <p>{{ t.preservation }}</p>
          </details>
        </li>
      </ol>
      <p v-if="dirty" role="status" class="notice notice-warning">{{ t.unsaved }}</p>
      <div v-if="proposal.status === 'stale' || proposal.status === 'partially_applied'" class="notice notice-warning">
        <AppIcon name="warning" :size="16" />
        <div class="notice-body">
          <p>{{ proposal.status === 'stale' ? t.stale : t.partialRefresh }}</p>
          <p class="fine">{{ t.refreshNote }}</p>
          <div class="button-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="running || edits.applying || edits.reviewing || !controller.canRefreshProposal"
              @click="act(() => controller.refreshProposal())"
            >
              <AppIcon name="retry" :size="14" />{{ t.refresh }}
            </button>
          </div>
        </div>
      </div>
      <div class="card-section">
        <label
          ><input
            type="checkbox"
            data-testid="native-tracking"
            :checked="proposal.plan.proposal.tracking === 'native'"
            :disabled="!editable || dirty || !edits.nativeTrackingAvailable"
            @change="act(() => edits.setNativeTracking(($event.target as HTMLInputElement).checked))"
          />{{ t.trackEdits }}</label
        >
        <p v-if="proposal.status === 'proposed' && !edits.nativeTrackingAvailable" role="status" class="fine">
          {{ t.trackingUnavailable }}
        </p>
      </div>
      <details class="disclosure fine-print">
        <summary>{{ t.about }}</summary>
        <p>{{ t.guidance }}</p>
        <p>{{ t.nativeRevision }}</p>
        <p>{{ t.support }}</p>
        <p>{{ t.trackingScope }}</p>
        <p>{{ t.limits }}</p>
        <ul>
          <li v-for="limit in proposal.plan.limitations" :key="limit">{{ reviewLimit(limit, language) }}</li>
        </ul>
      </details>
      <footer v-if="!settled" ref="actions" class="card-footer" tabindex="-1" :aria-label="ui('Review actions')">
        <div class="button-row button-row-end">
          <button type="button" :disabled="!editable" @click="act(() => edits.rejectProposal(), true)">
            {{ t.reject }}
          </button>
          <button v-if="edits.applying" type="button" class="btn-danger" @click="edits.stopApply()">
            {{ t.stop }}
          </button>
          <button
            type="button"
            class="btn-primary"
            data-testid="apply-proposal"
            :disabled="
              !editable ||
              dirty ||
              controller.repository.mode !== 'persistent' ||
              !edits.proposalWritesAvailable ||
              proposal.plan.status === 'noop'
            "
            @click="act(() => edits.applyProposal(), true)"
          >
            <AppIcon name="check" :size="15" />
            {{ selectedIds.length === choices.length ? t.applyAll : t.applySelected }}
          </button>
        </div>
        <p v-if="proposal.status === 'proposed' && !edits.proposalWritesAvailable" role="status" class="fine">
          {{ t.writesUnavailable }}
        </p>
        <p v-if="controller.repository.mode !== 'persistent'" class="notice notice-warning">{{ t.storage }}</p>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { type PlannedChange, type ProposalLifecycle, proposalLimits, type Settings } from '@word-gpt-plus/core'
import { computed, nextTick, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { reviewLimit, reviewMessages } from './locales/review.ts'
import NewContentPreview from './NewContentPreview.vue'
import { useUiLanguage } from './ui-language.ts'

const props = defineProps<{
  proposal: ProposalLifecycle
  controller: ConversationController
  running: boolean
  language: Settings['language']
}>()
const { ui } = useUiLanguage()
const settled = computed(() => ['applied', 'rejected'].includes(props.proposal.status))
const expanded = ref(false)
const edits = props.controller.edits
const choices = computed(() => edits.proposalChoices)
const t = computed(() => reviewMessages(props.language))
const replacements = ref<Record<string, string>>({})
const section = ref<HTMLElement>()
const announcement = ref<HTMLElement>()
const actions = ref<HTMLElement>()
function focusStart(): void {
  section.value?.scrollIntoView({ block: 'start' })
  announcement.value?.focus({ preventScroll: true })
}
function focusChange(index: number): void {
  const row = section.value?.querySelectorAll<HTMLElement>('[data-change-id]')[index]
  row?.scrollIntoView({ block: 'start' })
  row?.focus({ preventScroll: true })
}
function focusActions(): void {
  actions.value?.scrollIntoView({ block: 'end' })
  actions.value?.focus({ preventScroll: true })
}
defineExpose({ focusChange, focusActions, focusStart })
const editable = computed(
  () => !props.running && !edits.applying && !edits.reviewing && props.proposal.status === 'proposed',
)
const selectedIds = computed(() => props.proposal.plan.proposal.changes.map(c => c.id))
const dirty = computed(() => choices.value.some(c => replacements.value[c.id] !== c.replacement))
watch(
  () => [props.proposal.plan.proposal.id, props.proposal.plan.proposal.version],
  () => {
    replacements.value = Object.fromEntries(choices.value.map(c => [c.id, c.replacement]))
  },
  { immediate: true },
)
async function act(work: () => Promise<void> | void, focusResult = false): Promise<void> {
  const initiating = document.activeElement
  try {
    await work()
  } catch (error) {
    props.controller.error(error)
  }
  await nextTick()
  if (
    !focusResult &&
    document.activeElement === document.body &&
    initiating instanceof HTMLElement &&
    initiating.isConnected
  )
    initiating.focus()
  if (
    focusResult &&
    !edits.execution.receipt &&
    (document.activeElement === initiating ||
      (document.activeElement === document.body &&
        (!initiating?.isConnected || (initiating instanceof HTMLElement && initiating.matches(':disabled')))))
  )
    announcement.value?.focus({ preventScroll: props.controller.agent.view?.phase === 'completed' })
}
function toggleAll(): void {
  const ids = selectedIds.value.length === choices.value.length ? [] : choices.value.map(item => item.id)
  void act(() => edits.selectProposalChanges(ids))
}
function select(changeId: string, checked: boolean): void {
  const ids = selectedIds.value.filter(id => id !== changeId)
  if (checked) ids.push(changeId)
  void act(() => edits.selectProposalChanges(ids))
}
function textual(change: PlannedChange): boolean {
  return !['set_style', 'organize', 'move_paragraph'].includes(change.suggestion.operation)
}
</script>
