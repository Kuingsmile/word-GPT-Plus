<template>
  <div class="agent-configuration">
    <label class="agent-execution">
      {{ ui('Agent execution') }}
      <select
        v-model="agent.executionMode"
        :disabled="agent.busy || !canApply"
        :aria-label="ui('Agent execution')"
        data-testid="agent-execution-mode"
      >
        <option value="confirm">{{ ui('Confirm before applying') }}</option>
        <option value="auto">{{ ui('Auto-apply safe edits') }}</option>
      </select>
    </label>
    <p v-if="!canApply" class="fine">
      {{ ui('The agent can only use the enabled tools below. It cannot apply edits here.') }}
    </p>
    <p v-else-if="agent.executionMode === 'auto'" class="fine">
      {{
        ui(
          'Only verified plain text additions and replacements in the document body apply automatically. Other edits wait for review.',
        )
      }}
    </p>
    <details class="disclosure fine-print">
      <summary>{{ ui('Enabled tools · {0}', active.size) }}</summary>
      <div class="agent-tools">
        <label v-for="tool in agentTools.tools" :key="tool.name" :data-risk="tool.risk">
          <input
            type="checkbox"
            :checked="active.has(tool.name)"
            :disabled="agent.busy || !agent.enabled(tool)"
            :data-testid="'agent-tool-' + tool.name"
            @change="agent.toggle(tool.name, ($event.target as HTMLInputElement).checked)"
          />
          {{ ui(agentToolLabel(tool.name)) }}
        </label>
      </div>
      <p>{{ ui('The selected model receives tool results. Choose a Word range to enable document tools.') }}</p>
      <p>
        {{
          ui(
            'Each model request or tool action counts as one step. Up to {0} steps in {1} seconds.',
            agent.view?.maxSteps ?? Math.min(agentCeilings.steps, controller.repository.settings.maxIterations),
            agentCeilings.timeMs / 1000,
          )
        }}
      </p>
    </details>
  </div>
</template>

<script setup lang="ts">
import { agentCeilings, agentTools } from '@word-gpt-plus/core'
import { computed } from 'vue'

import type { ConversationController } from './conversation-controller.ts'
import { agentToolLabel } from './locales/agent.ts'
import { useUiLanguage } from './ui-language.ts'

const { controller } = defineProps<{ controller: ConversationController }>()
const { ui } = useUiLanguage()
const agent = controller.agent
const active = computed(() => new Set(agent.tools.map(t => t.name)))
const canApply = computed(() => agent.tools.some(t => t.risk === 'write_direct'))
</script>
