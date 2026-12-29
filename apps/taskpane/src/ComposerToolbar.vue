<template>
  <div class="composer-toolbar" @keydown.esc="escape">
    <div class="composer-options">
      <span class="tool-anchor" @focusout="closeToolMenu">
        <button
          ref="toolButton"
          type="button"
          class="icon-button"
          :aria-label="ui('Add references and tools')"
          :title="ui('Add references and tools')"
          :aria-expanded="toolMenu"
          aria-controls="tool-menu"
          @click="toggleToolMenu"
        >
          <AppIcon name="plus" />
        </button>
        <ul v-show="toolMenu" id="tool-menu" class="tool-menu" :aria-label="ui('Add references and tools')">
          <li>
            <button type="button" :disabled="busy" aria-haspopup="dialog" @click="openTasks">
              <AppIcon name="sparkles" :size="16" />{{ ui('Writing tasks') }}<kbd aria-hidden="true">/</kbd>
            </button>
          </li>
          <li>
            <button type="button" :aria-pressed="tool === 'sources'" @click="openTool('sources')">
              <AppIcon name="book" :size="16" /><span>{{ sourceText.title }}</span>
              <span v-if="sourceCount" class="badge">{{ sourceCount }}</span>
            </button>
          </li>
          <li>
            <button type="button" :aria-pressed="tool === 'organization'" @click="openTool('organization')">
              <AppIcon name="styles" :size="16" /><span>{{ ui('Organization and styles') }}</span>
            </button>
          </li>
          <li>
            <button type="button" :aria-pressed="tool === 'template'" @click="openTool('template')">
              <AppIcon name="copy" :size="16" /><span>{{ ui('Apply DOCX template') }}</span>
            </button>
          </li>
        </ul>
      </span>
      <div class="segmented workflow" role="group" :aria-label="ui('Workflow')">
        <button
          v-for="mode in modes"
          :key="mode"
          type="button"
          :disabled="busy"
          :aria-pressed="workflow === mode"
          @click="workflow = mode"
        >
          <AppIcon v-if="mode === 'agent'" name="bolt" :size="13" />
          {{ ui(mode === 'ask' ? 'Ask' : 'Agent') }}
        </button>
      </div>
    </div>
    <div class="composer-actions">
      <button
        v-if="stoppable"
        type="button"
        class="round-button round-button-outline"
        :title="ui('Stop response')"
        @click="emit('stop')"
      >
        <AppIcon name="stop" :size="14" /><span class="sr-only">{{ ui('Stop response') }}</span>
      </button>
      <button
        v-if="!connection && !stoppable"
        type="button"
        class="btn-primary connect-model"
        data-testid="chat-connection"
        @click="emit('connection')"
      >
        {{ ui('Connect model') }}
      </button>
      <button
        v-else-if="!stoppable"
        type="submit"
        class="round-button"
        :title="ui('Send message')"
        :disabled="sendDisabled"
      >
        <AppIcon name="arrowUp" :size="17" /><span class="sr-only">{{ ui('Send message') }}</span>
      </button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import type { Workflow } from './document-pipeline.ts'
import { sourceMessages } from './locales/sources.ts'
import { useUiLanguage } from './ui-language.ts'

const { language, ui } = useUiLanguage()
const { controller, visible, busy } = defineProps<{
  controller: ConversationController
  visible: boolean
  busy: boolean
  sendDisabled: boolean
}>()
const workflow = defineModel<Workflow>({ required: true })
const modes = ['ask', 'agent'] as const
export type ComposerTool = '' | 'sources' | 'organization' | 'template'
const tool = defineModel<ComposerTool>('tool', { required: true })
const emit = defineEmits<{ connection: []; tasks: []; stop: [] }>()
const running = computed(() => controller.running)
const connection = computed(() => controller.transport?.label ?? '')
const sourceText = computed(() => sourceMessages(language.value))
const sourceCount = computed(() => controller.sources.entries.length)
const toolMenu = ref(false)
const toolButton = ref<HTMLButtonElement>()

const stoppable = computed(() => running.value || controller.edits.applying)
watch(
  () => visible,
  v => {
    if (!v) toolMenu.value = false
  },
)
function openTasks() {
  toolMenu.value = false
  emit('tasks')
}
function openTool(name: ComposerTool) {
  tool.value = name
  toolMenu.value = false
}
function toggleToolMenu(): void {
  toolMenu.value = !toolMenu.value
}
function closeToolMenu(event: FocusEvent): void {
  const anchor = event.currentTarget as HTMLElement
  if (!(event.relatedTarget instanceof Node) || !anchor.contains(event.relatedTarget)) toolMenu.value = false
}

function focus() {
  toolButton.value?.focus()
}
function escape(event: KeyboardEvent) {
  if (toolMenu.value) {
    event.preventDefault()
    toolMenu.value = false
    focus()
  }
}
defineExpose({ focus })
</script>
