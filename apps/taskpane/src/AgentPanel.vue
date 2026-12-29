<template>
  <p
    v-if="controller.transport && !controller.agent.available"
    class="notice notice-warning fine"
    data-testid="agent-limited"
  >
    {{ ui('Enable tool calling in Connection or use Ask.') }}
  </p>
  <p v-if="view" role="status" data-testid="agent-status" :data-phase="view.phase" class="sr-only">
    {{ ui(statuses[view.phase]) }}
  </p>
  <p v-if="view?.phase === 'failed' && !controller.chatView?.error" role="alert" class="notice notice-warning fine">
    {{ ui('The agent could not finish. Check the last tool result and try again.') }}
  </p>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { ConversationController } from './conversation-controller.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller } = defineProps<{ controller: ConversationController }>()
const view = computed(() => controller.agent.view)
const { ui } = useUiLanguage()
const statuses = {
  idle: 'Ready',
  running: 'Working',
  completed: 'Completed',
  cancelled: 'Stopped',
  failed: 'Stopped with partial progress',
}
</script>
