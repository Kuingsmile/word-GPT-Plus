<template>
  <div class="composer-dock">
    <slot />
    <ComposerAttachments
      :key="controller.sessionVersion"
      v-model:tool="tool"
      :controller="controller"
      :busy="busy"
      @tasks="tasksOpen = true"
      @clear-task="clearTask"
      @focus-toolbar="toolbar?.focus()"
    />
    <TaskPicker
      v-if="tasksOpen"
      :tasks="controller.tasks"
      :library="controller.repository.recipes"
      :has-message="composerEdited && !!input.trim()"
      :can-edit="!!controller.context.port"
      @pick="applyTask"
      @close="closeTasks"
    />

    <form class="composer" @submit.prevent="send">
      <ComposerInput
        ref="composerInput"
        v-model="input"
        :visible="visible"
        :placeholder="placeholder"
        :send-disabled="sendDisabled"
        @edit="editComposer"
        @send="send"
      />
      <ComposerToolbar
        ref="toolbar"
        :key="controller.sessionVersion"
        v-model="workflow"
        v-model:tool="tool"
        :controller="controller"
        :visible="visible"
        :busy="busy"
        :send-disabled="sendDisabled"
        @tasks="tasksOpen = true"
        @stop="stop"
        @connection="emit('connection')"
      />
    </form>
    <ComposerFooter :controller="controller" :models="models" :busy="busy" @connection="emit('connection')" />
  </div>
</template>
<script setup lang="ts">
import type { LibraryRecipe } from '@word-gpt-plus/core'
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'

import type { Starter } from './ChatWelcome.vue'
import ComposerAttachments from './ComposerAttachments.vue'
import ComposerFooter from './ComposerFooter.vue'
import ComposerInput from './ComposerInput.vue'
import ComposerToolbar, { type ComposerTool } from './ComposerToolbar.vue'
import type { ConversationController } from './conversation-controller.ts'
import type { Workflow } from './document-pipeline.ts'
import type { ModelSession } from './model-session.ts'
import { useUiLanguage } from './ui-language.ts'

const TaskPicker = defineAsyncComponent(() => import('./TaskPicker.vue'))

const { ui } = useUiLanguage()
const { controller, visible, models } = defineProps<{
  controller: ConversationController
  visible: boolean
  models: ModelSession
}>()
const emit = defineEmits<{ connection: []; start: [] }>()

const view = computed(() => controller.chatView)

const input = ref('')

const workflow = ref<Workflow>('ask')
const settings = computed(() => controller.repository.settings)
const selectedRecipe = computed(() => controller.tasks.current)
watch(
  () => controller.sessionVersion,
  () => {
    submission++
    sending.value = false
    tool.value = ''
    tasksOpen.value = false
    workflow.value = 'ask'
    composerEdited = !!controller.session.message
    input.value = controller.session.message || promptSeed
  },
)

const composerInput = ref<InstanceType<typeof ComposerInput>>()
const toolbar = ref<InstanceType<typeof ComposerToolbar>>()
const sending = ref(false)
const tool = ref<ComposerTool>('')
const tasksOpen = ref(false)

const busy = computed(() => controller.running || controller.edits.applying || sending.value)
let promptSeed = ''
let composerEdited = false
let composerRevision = 0
let submission = 0
watch(
  view,
  (next, previous) => {
    if (
      (previous && previous.conversation.id !== next?.conversation.id) ||
      (previous?.activeRunId && !next?.activeRunId)
    ) {
      submission++
      sending.value = false
    }
  },
  { flush: 'sync' },
)
watch(
  [selectedRecipe, () => settings.value.defaultUserPrompt],
  () => {
    let seed = settings.value.defaultUserPrompt
    try {
      seed = controller.tasks.pin()?.userPrompt ?? seed
    } catch {
      seed = ''
    }
    if (!composerEdited && (input.value === promptSeed || !input.value)) input.value = seed
    promptSeed = seed
  },
  { immediate: true },
)
const sendDisabled = computed(
  () =>
    busy.value ||
    controller.sources.reading ||
    !controller.transport ||
    !['persistent', 'memory'].includes(controller.repository.mode) ||
    !input.value.trim() ||
    (workflow.value === 'agent' && !controller.agent.available),
)
const placeholder = computed(() =>
  workflow.value === 'agent'
    ? ui('Describe the document task for the agent')
    : ui(controller.context.attachment ? 'Ask anything about your document' : 'Write a message…'),
)
async function useStarter(starter: Starter): Promise<void> {
  if (input.value.trim() && composerEdited) {
    input.value = starter.prompt.trim() + '\n\n' + input.value
  } else input.value = starter.prompt
  workflow.value = starter.workflow
  editComposer()
  await nextTick()

  composerInput.value?.focus(true)
}
function send(): void {
  if (sendDisabled.value) return
  const text = input.value
  input.value = ''
  controller.session.setMessage('')
  composerEdited = true
  const savedComposerRevision = ++composerRevision
  sending.value = true
  const current = ++submission
  emit('start')
  void controller
    .send(text, workflow.value)
    .catch(error => {
      if (current === submission && composerRevision === savedComposerRevision && !input.value) {
        input.value = text
        controller.session.setMessage(text)
      }
      controller.error(error)
    })
    .finally(() => {
      if (current === submission) sending.value = false
    })
}

function closeTasks(): void {
  tasksOpen.value = false
  void nextTick(() => composerInput.value?.focus())
}
function applyTask(recipe: LibraryRecipe, replace: boolean): void {
  if (recipe.task.style) {
    closeTasks()
    void controller.edits.organize({ recipe: recipe.task.style }).catch(error => controller.error(error))
    return
  }
  workflow.value = recipe.task.workflow
  if (replace || !composerEdited || !input.value.trim()) {
    input.value = recipe.userPrompt
    controller.session.setMessage('')
    composerEdited = false
    composerRevision++
  }
  closeTasks()
}
function clearTask(): void {
  controller.tasks.clear()
  workflow.value = 'ask'
  closeTasks()
}
function editComposer(): void {
  controller.session.setMessage(input.value)
  composerEdited = true
  composerRevision++
}

function stop(): void {
  controller.stop()
  // Local acknowledgement is synchronous, independent of when the upstream transport settles.
  sending.value = false
}

function focus() {
  composerInput.value?.focus()
}
function restore(prompt: string) {
  input.value = prompt
  editComposer()
  void nextTick(() => composerInput.value?.focus(true))
}
defineExpose({
  workflow,
  useStarter,
  restore,
  focus,
  hasContext: computed(() => !!tool.value || !!controller.sources.entries.length),
  hasText: computed(() => !!input.value.trim()),
})
</script>
