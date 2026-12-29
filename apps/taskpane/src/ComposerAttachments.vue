<template>
  <div
    v-show="tool || documentAvailable || selectedRecipe || sourceCount"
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
          :snapshot="controller.edits.outline"
          :busy="busy"
          :available="documentAvailable"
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
    <div v-if="documentAvailable || selectedRecipe" class="context-card">
      <DocumentContext v-if="documentAvailable" v-model="context.includeDocument" :busy="busy" />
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
          v-if="selectedRecipe.task.style"
          type="button"
          class="btn-sm"
          :disabled="busy || !documentAvailable"
          @click="act(() => controller.applyStyle())"
        >
          {{ recipeText.applyStyles }}
        </button>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ComposerTool } from './ComposerToolbar.vue'
import type { ConversationController } from './conversation-controller.ts'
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
  busy: boolean
}>()
const emit = defineEmits<{ tasks: []; clearTask: []; focusToolbar: [] }>()
const tool = defineModel<ComposerTool>('tool', { required: true })
const context = controller.context
const documentAvailable = computed(() => !!context.port)
const selectedRecipe = computed(() => controller.tasks.current)
const recipeText = computed(() => recipeMessages(language.value))
const toolTitle = computed(() => {
  if (tool.value === 'template') return ui('Apply DOCX template')
  if (tool.value === 'organization') return ui('Organization and styles')
  return sourceMessages(language.value).title
})
const sourceCount = computed(() => controller.sources.entries.length)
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
</script>
