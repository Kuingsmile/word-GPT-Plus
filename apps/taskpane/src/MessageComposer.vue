<template>
  <div class="composer-dock">
    <slot />
    <ComposerAttachments
      ref="attachments"
      :key="controller.sessionVersion"
      v-model="scopeMode"
      v-model:strategy="strategy"
      v-model:tool="tool"
      :controller="controller"
      :input="input"
      :workflow="workflow"
      :review-focused="reviewFocused"
      :busy="busy"
      :blocking-reason="blockingReason"
      @tasks="tasksOpen = true"
      @clear-task="clearTask"
      @focus-toolbar="toolbar?.focus()"
    />
    <TaskPicker
      v-if="tasksOpen"
      :tasks="controller.tasks"
      :library="controller.repository.recipes"
      :has-message="composerEdited && !!input.trim()"
      :can-edit="proposalAvailable"
      @pick="applyTask"
      @close="closeTasks"
    />

    <form v-show="!reviewFocused" class="composer" @submit.prevent="send">
      <ComposerInput
        ref="composerInput"
        v-model="input"
        :visible="visible && !reviewFocused"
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
        :visible="visible && !reviewFocused"
        :busy="busy"
        :send-disabled="sendDisabled"
        @tasks="tasksOpen = true"
        @stop="stop"
        @local-draft="emit('localDraft')"
        @connection="emit('connection')"
      />
    </form>
    <ComposerFooter
      :controller="controller"
      :models="models"
      :review-focused="reviewFocused"
      :busy="busy"
      @connection="emit('connection')"
    />
  </div>
</template>
<script setup lang="ts">
import { type ContextScope, type LibraryRecipe, limits } from '@word-gpt-plus/core'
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
const { controller, visible, models, reviewFocused } = defineProps<{
  controller: ConversationController
  visible: boolean
  models: ModelSession
  reviewFocused: boolean
}>()
const emit = defineEmits<{ connection: []; start: []; localDraft: [] }>()

const view = computed(() => controller.chatView)

const input = ref('')

const workflow = ref<Workflow>('ask')
const settings = computed(() => controller.repository.settings)
const selectedRecipe = computed(() => controller.tasks.current)
const proposalAvailable = computed(() => controller.edits.proposalAvailable)
const scopeMode = ref<'none' | ContextScope['mode']>('none')
const strategy = ref<NonNullable<ContextScope['strategy']>>('relevant')
watch(
  scopeMode,
  () => {
    strategy.value = 'relevant'
  },
  { flush: 'sync' },
)

const documentScopes = computed(() => controller.context.scopes)
const validScope = computed(
  () =>
    scopeMode.value === 'none' ||
    (controller.context.scope?.mode === scopeMode.value && documentScopes.value.includes(scopeMode.value)),
)
watch(
  () => controller.sessionVersion,
  () => {
    submission++
    sending.value = false
    tool.value = ''
    tasksOpen.value = false
    scopeMode.value = 'none'
    workflow.value = 'ask'
    composerEdited = !!controller.drafts.message
    input.value = controller.drafts.message || promptSeed
  },
)

const composerInput = ref<InstanceType<typeof ComposerInput>>()
const toolbar = ref<InstanceType<typeof ComposerToolbar>>()
const attachments = ref<InstanceType<typeof ComposerAttachments>>()
const sending = ref(false)
const tool = ref<ComposerTool>('')
const tasksOpen = ref(false)

const busy = computed(
  () =>
    controller.running ||
    controller.edits.applying ||
    controller.edits.reviewing ||
    controller.agentBusy ||
    sending.value,
)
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
const blockingReason = computed(() => {
  if (input.value.length > limits.text) return 'Shorten your message to 32,768 characters or fewer.'
  if (controller.sources.selected.length) {
    if (['agent', 'propose'].includes(workflow.value)) return 'Deselect references to use this workflow.'
    if (controller.sources.tooLarge) return 'Shorten the selected references or choose fewer excerpts.'
    if (!controller.sources.allowed(controller.transport))
      return 'Allow sharing in Reference sources or deselect the excerpts.'
  }
  if (selectedRecipe.value?.task.workflow === 'style') return 'Preview the style task or choose a different task.'
  if ((selectedRecipe.value?.task.context === 'document' || workflow.value === 'propose') && scopeMode.value === 'none')
    return 'Choose a Word range to use this workflow.'

  if (workflow.value === 'agent' && controller.agent.available && !controller.agent.tools.length)
    return 'Enable a tool or choose a Word range.'
  return ''
})
const sendDisabled = computed(
  () =>
    busy.value ||
    !controller.transport ||
    !['persistent', 'memory'].includes(controller.repository.mode) ||
    !input.value.trim() ||
    !!blockingReason.value ||
    !validScope.value ||
    (workflow.value === 'agent' && !controller.agent.available) ||
    (strategy.value === 'complete' && !controller.context.previewed),
)
const placeholder = computed(
  () =>
    ({
      ask: ui(scopeMode.value === 'none' ? 'Write a message…' : 'Ask anything about your document'),
      draft: ui('Paste notes or describe the draft you need'),
      propose: ui('Describe the edits you want'),
      agent: ui('Describe the document task for the agent'),
    })[workflow.value],
)
async function useStarter(starter: Starter): Promise<void> {
  if (input.value.trim() && composerEdited) {
    input.value = starter.prompt.trim() + '\n\n' + input.value
  } else input.value = starter.prompt
  workflow.value = starter.workflow
  scopeMode.value = starter.scope
  if (starter.scope === 'document') strategy.value = 'overview'
  editComposer()
  await nextTick()

  composerInput.value?.focus(true)
}
watch(workflow, value => {
  if (
    (value === 'propose' || value === 'agent') &&
    scopeMode.value === 'none' &&
    documentScopes.value.includes('selection')
  )
    scopeMode.value = 'selection'
})

function send(): void {
  if (sendDisabled.value) return
  const text = input.value
  input.value = ''
  controller.drafts.setMessage('')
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
        controller.drafts.setMessage(text)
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
  const preferred = recipe.task.workflow
  if (workflow.value !== 'agent' || preferred === 'style')
    workflow.value =
      preferred === 'style' ? 'ask' : preferred === 'propose' && !proposalAvailable.value ? 'draft' : preferred
  if (recipe.task.context === 'none') scopeMode.value = 'none'
  if (preferred === 'style' && scopeMode.value === 'none' && documentScopes.value.includes('document'))
    scopeMode.value = 'document'
  if (recipe.task.context === 'document' && scopeMode.value === 'none' && documentScopes.value.includes('selection'))
    scopeMode.value = 'selection'
  if (replace || !composerEdited || !input.value.trim()) {
    input.value = recipe.userPrompt
    controller.drafts.setMessage('')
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
  controller.drafts.setMessage(input.value)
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
function dismissTool(): boolean {
  const open = !!tool.value
  tool.value = ''
  return open
}
defineExpose({
  workflow,
  useStarter,
  restore,
  focus,
  dismissTool,
  readGroup: (group: number) => attachments.value?.readGroup(group),
  hasContext: computed(() => scopeMode.value !== 'none' || !!tool.value),
  hasScope: computed(() => scopeMode.value !== 'none'),
  hasText: computed(() => !!input.value.trim()),
})
</script>
