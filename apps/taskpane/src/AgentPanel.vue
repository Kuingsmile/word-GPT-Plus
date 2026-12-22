<template>
  <fieldset class="card agent-panel" data-testid="agent-panel">
    <legend class="sr-only">{{ ui('Agent tools and activity') }}</legend>
    <header class="card-header">
      <span class="card-icon"><AppIcon name="sparkles" :size="16" /></span>
      <p
        v-if="view"
        role="status"
        aria-live="polite"
        data-testid="agent-status"
        class="card-status"
        :data-phase="view.phase"
      >
        {{ ui(statuses[view.phase]) }} · {{ view.steps }}/{{ view.maxSteps }}
      </p>
      <span v-else class="card-title">{{ ui('Agent tools') }}</span>
      <button
        v-if="view?.activity.length || view?.phase === 'completed'"
        type="button"
        class="btn-sm"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ ui(expanded ? 'Hide details' : 'Show details') }}
        <AppIcon name="chevronDown" :size="13" />
      </button>
    </header>
    <p v-if="!controller.agent.available" class="notice notice-warning" data-testid="agent-limited">
      {{ ui('Enable tool calling in Connection or use Ask, Draft or Propose edits.') }}
    </p>
    <div v-if="view?.phase === 'running'" class="agent-progress" aria-hidden="true">
      <span :style="{ width: progress + '%' }" />
    </div>
    <p v-if="compact" class="fine agent-mode-summary">
      {{ ui(modeLabel) }} · {{ ui('Enabled tools · {0}', controller.agent.tools.length) }}
    </p>
    <ComposerAgentControls v-else-if="controller.agent.available" :controller="controller" />
    <template v-if="expanded">
      <ol v-if="view?.activity.length" class="activity-list" data-testid="agent-activity">
        <li v-for="(item, index) in view.activity" :key="index">
          {{ ui(agentToolLabel(item.tool)) }} · {{ valueText(item.status) }}
        </li>
      </ol>
    </template>
    <p v-if="view?.phase === 'waiting_review'" class="notice">
      {{ ui('You can revise the preview. Apply or reject the current version to continue automatically.') }}
    </p>
    <p v-else-if="view?.code && view.phase === 'failed' && !controller.chatView?.error" role="alert" class="fine">
      {{ ui(agentRecovery[view.code] ?? 'Check the document and edit history before starting a new task.') }}
    </p>
    <div v-if="view && ['running', 'waiting_review'].includes(view.phase)" class="button-row">
      <button type="button" @click="controller.stop()">{{ ui('Stop agent') }}</button>
    </div>
  </fieldset>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ComposerAgentControls from './ComposerAgentControls.vue'
import type { ConversationController } from './conversation-controller.ts'
import { agentRecovery, agentToolLabel } from './locales/agent.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller } = defineProps<{ controller: ConversationController }>()
const view = computed(() => controller.agent.view)
const { ui, valueText } = useUiLanguage()
const statuses = {
  idle: 'Ready',
  running: 'Working',
  waiting_review: 'Waiting for your review',
  completed: 'Completed',
  cancelled: 'Stopped',
  failed: 'Stopped with partial progress',
}
const expanded = ref(false)
const compact = computed(
  () => !!view.value && !expanded.value && (controller.agent.busy || view.value.phase === 'completed'),
)
const modeLabel = computed(() =>
  !controller.agent.tools.some(t => t.risk === 'write_direct')
    ? 'Read or preview only'
    : controller.agent.executionMode === 'auto'
      ? 'Auto-apply safe edits'
      : 'Confirm before applying',
)
watch(
  () => view.value?.phase,
  () => {
    expanded.value = false
  },
)
const progress = computed(() =>
  view.value?.maxSteps ? Math.min(100, Math.round((view.value.steps / view.value.maxSteps) * 100)) : 0,
)
</script>
