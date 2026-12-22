<template>
  <div class="composer-footer">
    <ModelSwitcher
      v-if="connection && !reviewFocused"
      :models="models"
      :repository="controller.repository"
      :busy="busy"
      @manage="emit('connection')"
      @error="controller.error($event)"
    />
    <p v-if="status || controller.saveState === 'unsaved'" role="status" data-testid="chat-save-status">
      {{
        controller.saveState === 'unsaved'
          ? ui('Not saved. Keep this pane open and check storage in Preferences.')
          : statusText(status)
      }}
    </p>
    <p v-if="!connection && models.error" role="status">{{ ui(models.error) }}</p>
    <p v-if="storageMode === 'blocked'">
      {{ ui('Storage is blocked. Open Preferences for export and memory-only recovery.') }}
    </p>
    <p v-else-if="storageMode === 'memory'">
      {{ ui('Memory only. Export in Preferences to retain this conversation.') }}
    </p>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'

import type { ConversationController } from './conversation-controller.ts'
import type { ModelSession } from './model-session.ts'
import ModelSwitcher from './ModelSwitcher.vue'
import { useUiLanguage } from './ui-language.ts'

const { ui, statusText } = useUiLanguage()
const { controller } = defineProps<{
  controller: ConversationController
  models: ModelSession
  reviewFocused: boolean
  busy: boolean
}>()
const emit = defineEmits<{ connection: [] }>()
const status = computed(() => controller.message)
const storageMode = computed(() => controller.repository.mode)
const connection = computed(() => controller.transport?.label ?? '')
</script>
