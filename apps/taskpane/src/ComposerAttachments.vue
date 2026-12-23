<template>
  <div
    v-show="
      !reviewFocused &&
      (tool ||
        documentAvailable ||
        scopeMode !== 'none' ||
        selectedRecipe ||
        sourceCount ||
        controller.session.otherHistory ||
        blockingReason)
    "
    class="dock-panels"
    :class="{ 'dock-tool-open': !!tool }"
  >
    <section
      v-show="tool"
      ref="toolTray"
      class="tool-tray"
      :aria-labelledby="tool ? `tool-title-${tool}` : undefined"
      @keydown.esc="escape"
    >
      <div class="tool-tray-head">
        <AppIcon :name="tool === 'template' ? 'copy' : tool === 'organization' ? 'styles' : 'book'" :size="16" />
        <h3 :id="`tool-title-${tool}`" tabindex="-1">
          {{ toolTitle }}
        </h3>
        <button
          type="button"
          class="icon-button icon-button-sm"
          :aria-label="ui('Close')"
          :title="ui('Close')"
          @click="closeTool"
        >
          <AppIcon name="close" :size="16" />
        </button>
      </div>
      <div class="tool-tray-body">
        <SourcesPanel
          v-if="sourcesVisited"
          v-show="tool === 'sources'"
          :key="controller.sessionVersion"
          :controller="controller"
        />
        <OrganizationPanel
          v-if="tool === 'organization'"
          :controller="controller"
          :snapshot="organizationSnapshot"
          :busy="busy"
          :available="proposalAvailable"
          :language="language"
        />
        <TemplatePanel v-if="tool === 'template'" />
      </div>
    </section>
    <button v-if="sourceCount && tool !== 'sources'" type="button" class="btn-sm source-chip" @click="tool = 'sources'">
      <AppIcon name="book" :size="15" />
      {{ ui('References · {0} selected', controller.sources.selected.length) }}
      <AppIcon name="chevronRight" :size="14" />
    </button>
    <label v-if="controller.session.otherHistory" class="history-sharing">
      <input v-model="session.includeOtherHistory" type="checkbox" :disabled="busy" />
      {{ ui('Include earlier messages from other providers or imports') }}
    </label>
    <p v-if="blockingReason" role="status" class="fine">{{ ui(blockingReason) }}</p>
    <div
      v-if="documentAvailable || scopeMode !== 'none' || selectedRecipe"
      class="context-card"
      :class="{ 'scope-only': scopeMode === 'none' && !selectedRecipe }"
    >
      <DocumentContext
        v-if="documentAvailable || scopeMode !== 'none'"
        ref="contextPanel"
        v-model="scopeMode"
        v-model:strategy="strategy"
        :controller="controller"
        :busy="busy"
        :query="input"
        :agent="workflow === 'agent'"
        :allow-complete="workflow === 'ask' || workflow === 'draft'"
      />
      <div v-if="selectedRecipe" class="task-row" data-testid="selected-task">
        <div class="active-task">
          <button type="button" class="btn-sm task-chip" :disabled="busy" @click="emit('tasks')">
            <AppIcon name="sparkles" :size="15" /><span>{{ taskName(language, selectedRecipe) }}</span
            ><AppIcon name="chevronDown" :size="14" />
          </button>
          <button
            type="button"
            class="icon-button icon-button-sm"
            :aria-label="ui('Remove task')"
            :title="ui('Remove task')"
            :disabled="busy"
            @click="emit('clearTask')"
          >
            <AppIcon name="close" :size="15" />
          </button>
        </div>
        <button
          v-if="selectedRecipe.task.workflow === 'style'"
          type="button"
          class="btn-sm"
          :disabled="busy || !proposalAvailable"
          @click="act(() => controller.previewSelectedStyleRecipe())"
        >
          {{ recipeText.stylePreview }}
        </button>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import type { ContextScope } from '@word-gpt-plus/core'
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ComposerTool } from './ComposerToolbar.vue'
import type { ConversationController } from './conversation-controller.ts'
import type { Workflow } from './document-pipeline.ts'
import DocumentContext from './DocumentContext.vue'
import { recipeMessages } from './locales/recipes.ts'
import { sourceMessages } from './locales/sources.ts'
import { taskName } from './locales/tasks.ts'
import { useUiLanguage } from './ui-language.ts'

const SourcesPanel = defineAsyncComponent(() => import('./SourcesPanel.vue'))
const OrganizationPanel = defineAsyncComponent(() => import('./OrganizationPanel.vue'))
const TemplatePanel = defineAsyncComponent(() => import('./TemplatePanel.vue'))

const { language, ui } = useUiLanguage()
const { controller } = defineProps<{
  controller: ConversationController
  input: string
  workflow: Workflow
  reviewFocused: boolean
  busy: boolean
  blockingReason: string
}>()
const emit = defineEmits<{ tasks: []; clearTask: []; focusToolbar: [] }>()
const scopeMode = defineModel<'none' | ContextScope['mode']>({ required: true })
const strategy = defineModel<NonNullable<ContextScope['strategy']>>('strategy', { required: true })
const tool = defineModel<ComposerTool>('tool', { required: true })
const session = controller.session
const documentAvailable = computed(() => controller.context.scopes.length > 0)
const organizationSnapshot = computed(() => controller.edits.organizationSnapshot)
const selectedRecipe = computed(() => controller.tasks.current)
const recipeText = computed(() => recipeMessages(language.value))
const toolTitle = computed(() => {
  if (tool.value === 'template') return ui('Apply DOCX template')
  if (tool.value === 'organization') return ui('Organization and styles')
  return sourceMessages(language.value).title
})
const proposalAvailable = computed(() => controller.edits.proposalAvailable)
const sourceCount = computed(() => controller.sources.entries.length)
const contextPanel = ref<InstanceType<typeof DocumentContext>>()
const sourcesVisited = ref(false)
const toolTray = ref<HTMLElement>()

watch(tool, async name => {
  if (name === 'sources') sourcesVisited.value = true
  if (!name) return
  await nextTick()
  toolTray.value?.querySelector('h3')?.focus()
})
function closeTool() {
  tool.value = ''
  emit('focusToolbar')
}
function escape(event: KeyboardEvent) {
  if (!event.defaultPrevented) closeTool()
}
async function act(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    controller.error(error)
  }
}

defineExpose({ readGroup: (group: number) => contextPanel.value?.readGroup(group) })
</script>
