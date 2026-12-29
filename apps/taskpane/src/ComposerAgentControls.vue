<template>
  <div v-if="controller.context.port" class="agent-configuration">
    <span :title="warning"><AppIcon name="bolt" :size="13" />{{ ui('Agent can edit Word') }}</span>
    <label>
      <input v-model="agent.trackChanges" type="checkbox" :disabled="busy" />
      {{ ui('Edit with Track Changes') }}
    </label>
    <p v-if="!controller.context.includeDocument" class="fine">{{ warning }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller } = defineProps<{ controller: ConversationController; busy: boolean }>()
const agent = controller.agent
const { ui } = useUiLanguage()
const warning = computed(() =>
  ui('Agent can read and edit Word directly, even when automatic document sharing is off.'),
)
</script>
