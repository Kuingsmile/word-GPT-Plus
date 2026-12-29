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
        {{ ui(statuses[view.phase]) }}
      </p>
      <span v-else class="card-title">{{ ui('Agent tools') }}</span>
      <button
        v-if="view && view.phase !== 'idle'"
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
      {{ ui('Enable tool calling in Connection or use Ask.') }}
    </p>
    <ComposerAgentControls
      v-if="controller.agent.available && (!view || view.phase === 'idle' || expanded)"
      :controller="controller"
    />
    <template v-if="expanded">
      <ol v-if="view?.activity.length" class="activity-list" data-testid="agent-activity">
        <li v-for="(item, index) in view.activity" :key="index">
          {{ ui(agentToolLabel(item.tool)) }} · {{ valueText(item.status) }}
        </li>
      </ol>
    </template>
    <p v-if="view?.phase === 'failed' && !controller.chatView?.error" role="alert" class="fine">
      {{ ui('The agent could not finish. Check the last tool result and try again.') }}
    </p>
    <div v-if="view?.phase === 'running'" class="button-row">
      <button type="button" @click="controller.stop()">{{ ui('Stop agent') }}</button>
    </div>
  </fieldset>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ComposerAgentControls from './ComposerAgentControls.vue'
import type { ConversationController } from './conversation-controller.ts'
import { agentToolLabel } from './locales/agent.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller } = defineProps<{ controller: ConversationController }>()
const view = computed(() => controller.agent.view)
const { ui, valueText } = useUiLanguage()
const statuses = {
  idle: 'Ready',
  running: 'Working',
  completed: 'Completed',
  cancelled: 'Stopped',
  failed: 'Stopped with partial progress',
}
const expanded = ref(false)
watch(
  () => view.value?.phase,
  () => {
    expanded.value = false
  },
)
</script>
