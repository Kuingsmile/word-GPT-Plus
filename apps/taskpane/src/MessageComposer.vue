<template>
  <div class="composer-dock" :class="{ dragging }" @dragover="drag" @dragleave="leave" @drop="drop">
    <slot />
    <p v-if="dragging" class="drop-hint">{{ sourceText.drop }}</p>
    <ComposerAttachments
      :key="controller.sessionVersion"
      v-model:tool="tool"
      :controller="controller"
      :workflow="workflow"
      :busy="busy"
      @tasks="tasksOpen = true"
      @clear-task="clearTask"
      @quick="quick"
      @focus-toolbar="toolbar?.focus()"
    />
    <TaskPicker
      v-if="tasksOpen"
      :tasks="controller.tasks"
      :library="controller.repository.recipes"
      :has-message="composerEdited && !!input.trim()"
      :can-edit="!!controller.context.port"
      :slash="slash"
      @pick="applyTask"
      @close="closeTasks"
    />

    <form class="composer" :class="{ 'agent-mode': workflow === 'agent' }" @submit.prevent="send">
      <ComposerAgentControls v-if="workflow === 'agent'" :controller="controller" :busy="busy" />
      <ComposerInput
        ref="composerInput"
        v-model="input"
        :visible="visible"
        :placeholder="placeholder"
        :send-disabled="sendDisabled"
        @edit="editComposer"
        @images="attach"
        @tasks="openSlash"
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
import { sourceMessages } from './locales/sources.ts'
import type { ModelSession } from './model-session.ts'
import { useUiLanguage } from './ui-language.ts'

const TaskPicker = defineAsyncComponent(() => import('./TaskPicker.vue'))
const ComposerAgentControls = defineAsyncComponent(() => import('./ComposerAgentControls.vue'))

const { ui, language } = useUiLanguage()
const sourceText = computed(() => sourceMessages(language.value))
const { controller, visible, models } = defineProps<{
  controller: ConversationController
  visible: boolean
  models: ModelSession
}>()
const emit = defineEmits<{ connection: []; start: [] }>()

const view = computed(() => controller.chatView)

const input = ref('')

const settings = computed(() => controller.repository.settings)
const pendingMode = ref<Workflow>()
let modeRevision = 0
const workflow = computed<Workflow>({
  get: () => pendingMode.value ?? settings.value.workflow,
  set: mode => {
    if ((pendingMode.value ?? settings.value.workflow) === mode) return
    const revision = ++modeRevision
    pendingMode.value = mode
    void controller.repository
      .patchPreferences({ workflow: mode })
      .catch(error => controller.error(error))
      .finally(() => {
        if (modeRevision === revision) pendingMode.value = undefined
      })
  },
})
const selectedRecipe = computed(() => controller.tasks.current)
watch(
  () => controller.sessionVersion,
  () => {
    submission++
    sending.value = false
    tool.value = ''
    tasksOpen.value = false
    slash.value = false
    composerEdited = !!controller.session.message
    input.value = controller.session.message || promptSeed
  },
)

const composerInput = ref<InstanceType<typeof ComposerInput>>()
const toolbar = ref<InstanceType<typeof ComposerToolbar>>()
const sending = ref(false)
const tool = ref<ComposerTool>('')
const tasksOpen = ref(false)
const slash = ref(false)
const dragging = ref(false)
function openSlash() {
  if (busy.value) {
    input.value = '/'
    editComposer()
    return
  }
  slash.value = true
  tasksOpen.value = true
}
function drag(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = controller.sources.reading ? 'none' : 'copy'
  dragging.value = !controller.sources.reading
}
function leave(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget))
    dragging.value = false
}
function drop(event: DragEvent) {
  dragging.value = false
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  attach(Array.from(event.dataTransfer.files))
}
function attach(files: File[]) {
  if (!files.length || controller.sources.reading) return
  void controller.sources.attach(files)
}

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
    (controller.sources.images.length > 0 && !controller.transport?.visionSupported) ||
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
function quick(prompt: string) {
  if (busy.value || !controller.transport || (workflow.value === 'agent' && !controller.agent.available)) return
  emit('start')
  sending.value = true
  const current = ++submission
  void controller
    .send(prompt, workflow.value, true)
    .catch(error => controller.error(error))
    .finally(() => {
      if (current === submission) sending.value = false
    })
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
  slash.value = false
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
