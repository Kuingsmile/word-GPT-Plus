<template>
  <section class="card draft-card" :aria-label="t.draft" data-testid="draft-insertion" tabindex="-1">
    <header class="card-header">
      <span class="card-icon"><AppIcon name="document" :size="16" /></span>
      <h3 class="card-title">{{ ui(local ? 'Local draft' : 'Draft') }}</h3>
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="t.copy"
        :title="t.copy"
        :disabled="!text"
        @click="copy"
      >
        <AppIcon name="copy" :size="16" />
      </button>
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="t.export"
        :title="t.export"
        :disabled="!text"
        @click="download"
      >
        <AppIcon name="download" :size="16" />
      </button>
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="ui('Close draft')"
        :title="ui('Close draft')"
        :disabled="busy"
        @click="emit('close')"
      >
        <AppIcon name="close" :size="16" />
      </button>
    </header>
    <label class="draft-editor">
      <span class="sr-only">{{ ui('Edit draft') }}</span>
      <textarea
        class="draft-text"
        data-testid="draft-text"
        :value="text"
        :rows="local ? 12 : 7"
        :placeholder="local ? ui('Write or paste text here…') : undefined"
        maxlength="32768"
        :disabled="busy"
        @input="controller.drafts.update(($event.target as HTMLTextAreaElement).value)"
      />
    </label>
    <div class="draft-meta">
      <select
        class="chip-select"
        :value="format"
        :aria-label="t.contentFormat"
        :title="t.contentFormat"
        :disabled="busy"
        @change="controller.drafts.setFormat(($event.target as HTMLSelectElement).value as ContentFormat)"
      >
        <option value="plain">{{ t.plainContent }}</option>
        <option value="markdown">Markdown</option>
      </select>
      <button type="button" class="btn-sm" :disabled="!fileContent || exporting" @click="downloadWord">
        <AppIcon name="document" :size="14" />
        {{ ui(exporting ? 'Preparing file…' : 'Download DOCX') }}
      </button>
    </div>
    <p class="fine">
      {{ ui('{0} characters', text.length) }}
      <template v-if="controller.drafts.modified"> · {{ ui('Download to keep edits.') }}</template>
      <template v-else-if="local"> · {{ ui('Only in this pane.') }}</template>
      <template v-else-if="!available"> · {{ ui('Word insertion unavailable.') }}</template>
    </p>
    <p role="status" aria-live="polite" :class="message ? 'fine' : 'sr-only'">{{ message }}</p>
    <p v-if="conversion.limitation && fileContent && available" class="fine" role="status">
      {{ ui('This draft is too long to insert at once. Download it as a Word document or shorten it.') }}
    </p>
    <p
      v-else-if="conversion.limitation && !fileContent"
      role="status"
      class="notice notice-warning"
      data-testid="content-limitation"
    >
      {{ t.contentLimits[conversion.limitation] }}
    </p>
    <template v-if="available && (!local || !!text)">
      <label class="draft-target">
        {{ t.placement }}
        <select
          :value="controller.drafts.destination"
          :aria-label="t.placement"
          :disabled="busy"
          @change="controller.drafts.setDestination(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="(label, mode) in t.modes" :key="mode" :value="mode">{{ label }}</option>
          <option v-for="position in draftPlacements" :key="position" :value="position">
            {{ t.placements[position] }}
          </option>
        </select>
      </label>
      <p v-if="text === ''" class="fine">{{ t.noChanges }}</p>
      <p v-else-if="controller.drafts.destination === 'none'" class="fine">{{ t.noAction }}</p>
      <button v-else type="button" class="btn-primary" :disabled="busy || !!conversion.limitation" @click="review">
        {{ t.draftReview }}<AppIcon name="chevronRight" :size="15" />
      </button>
      <details class="disclosure fine-print">
        <summary>{{ t.insertionHelp }}</summary>
        <p>{{ t.modeHelp }}</p>
        <p>{{ t.richBoundary }}</p>
      </details>
    </template>
    <NewContentPreview
      v-if="fileContent && format === 'markdown'"
      :content="fileContent"
      :language="settings.language"
    />
  </section>
</template>

<script setup lang="ts">
import { ContentConversionFailure, type ContentFormat, draftPlacements, type Settings } from '@word-gpt-plus/core'
import { convertDraftDocument, convertNewContent } from '@word-gpt-plus/core/markdown'
import { computed, onUnmounted, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { downloadBlob, downloadText } from './downloads.ts'
import { reviewMessages } from './locales/review.ts'
import NewContentPreview from './NewContentPreview.vue'
import { useUiLanguage } from './ui-language.ts'

const emit = defineEmits<{ close: [] }>()
const props = defineProps<{
  local: boolean
  text: string
  format: ContentFormat
  controller: ConversationController
  settings: Settings
  busy: boolean
  available: boolean
}>()
const { ui } = useUiLanguage()
const t = computed(() => reviewMessages(props.settings.language))
const message = ref('')
const exporting = ref(false)
let disposed = false
onUnmounted(() => {
  disposed = true
})
watch([() => props.text, () => props.format], () => {
  message.value = ''
})
const conversion = computed(() => {
  if (!props.text) return { content: null, limitation: null }
  try {
    return { content: convertNewContent(props.text, props.format), limitation: null }
  } catch (error) {
    return {
      content: null,
      limitation: error instanceof ContentConversionFailure ? error.limitation : ('content_limit' as const),
    }
  }
})
const fileContent = computed(() => {
  if (conversion.value.limitation !== 'content_limit') return conversion.value.content
  try {
    return convertDraftDocument(props.text, props.format)
  } catch {
    return null
  }
})
async function review(): Promise<void> {
  try {
    await props.controller.drafts.prepareInsertion()
  } catch (error) {
    props.controller.error(error)
  }
}
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.text)
    message.value = t.value.copied
  } catch {
    message.value = t.value.copyFailed
  }
}
function download(): void {
  downloadText(props.text, props.format === 'markdown' ? 'draft.md' : 'draft.txt')
  message.value = t.value.exported
}
async function downloadWord(): Promise<void> {
  const content = fileContent.value
  if (!content || exporting.value) return
  exporting.value = true
  try {
    const { buildDraftDocx } = await import('@word-gpt-plus/office/docx')
    if (disposed || fileContent.value !== content) return
    const document = new Blob([buildDraftDocx(content, props.format)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    downloadBlob(document, 'draft.docx')
    message.value = ui('Word document download requested.')
  } catch {
    message.value = ui('Could not create the Word document. Export draft text to keep your work.')
  } finally {
    exporting.value = false
  }
}
</script>
