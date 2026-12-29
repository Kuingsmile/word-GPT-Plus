<template>
  <div class="composer-footer">
    <ModelSwitcher
      v-if="connection"
      :models="models"
      :repository="controller.repository"
      :busy="busy"
      @manage="emit('connection')"
      @error="controller.error($event)"
    />
    <p v-if="receipt" class="word-result" role="status" data-testid="edit-receipt" :data-outcome="receipt.outcome">
      <span v-if="receipt.outcome === 'completed' && receipt.count">
        {{ ui(receipt.count === 1 ? 'Updated 1 place' : 'Updated {0} places', receipt.count) }}
        <span class="undo-hint"> · {{ ui('Press {0} in Word to undo', edits.undoShortcut) }}</span>
      </span>
      <template v-else>{{ wordError(language, receipt.code, receipt.officeCode) }}</template>
      <span v-if="receipt.outcome === 'unknown' && receipt.code !== 'sync_failed'">{{
        ui('Check the document before trying again.')
      }}</span>
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="ui('Dismiss')"
        @click="edits.receipt = null"
      >
        <AppIcon name="close" :size="13" />
      </button>
    </p>
    <p v-if="status || controller.saveState === 'unsaved'" role="status" data-testid="chat-save-status">
      {{
        controller.saveState === 'unsaved'
          ? ui('Not saved. Keep this pane open and check storage in Preferences.')
          : statusText(status)
      }}
    </p>
    <p v-if="!connection && models.error" role="status">{{ ui(models.error) }}</p>
    <p v-if="edits.trackingNotice" class="notice notice-warning" role="alert" data-testid="tracking-notice">
      {{ ui(trackingWarnings[edits.trackingNotice]) }}
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="ui('Dismiss')"
        @click="edits.trackingNotice = null"
      >
        <AppIcon name="close" :size="13" />
      </button>
    </p>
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

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { wordError } from './locales/word.ts'
import type { ModelSession } from './model-session.ts'
import ModelSwitcher from './ModelSwitcher.vue'
import { useUiLanguage } from './ui-language.ts'

const { language, ui, statusText } = useUiLanguage()
const { controller } = defineProps<{
  controller: ConversationController
  models: ModelSession
  busy: boolean
}>()
const emit = defineEmits<{ connection: [] }>()
const edits = controller.edits
const trackingWarnings = {
  unsupported: 'This Word host cannot enable Track Changes. Edits use the current Word setting.',
  restore_failed: 'Check Track Changes in Word. The previous setting could not be restored.',
  external_change: 'The tracking mode changed during the edit. Word kept the new setting.',
}
const receipt = computed(() => edits.receipt)
const status = computed(() => controller.message)
const storageMode = computed(() => controller.repository.mode)
const connection = computed(() => controller.transport?.label ?? '')
</script>
