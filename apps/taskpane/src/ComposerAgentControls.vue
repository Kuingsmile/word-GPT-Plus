<template>
  <div class="agent-configuration">
    <p v-if="controller.context.port" class="fine">
      {{ ui('Agent can read and edit Word directly, even when automatic document sharing is off.') }}
    </p>
    <details class="disclosure fine-print">
      <summary>{{ ui('Enabled tools · {0}', controller.agent.tools.length) }}</summary>
      <ul class="agent-tools">
        <li v-for="tool in controller.agent.tools" :key="tool.name" :data-testid="'agent-tool-' + tool.name">
          {{ ui(agentToolLabel(tool.name)) }}
        </li>
      </ul>
    </details>
  </div>
</template>

<script setup lang="ts">
import type { ConversationController } from './conversation-controller.ts'
import { agentToolLabel } from './locales/agent.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller } = defineProps<{ controller: ConversationController }>()
const { ui } = useUiLanguage()
</script>
