<template>
  <button
    type="button"
    class="icon-button icon-button-sm"
    :title="ui('Download DOCX')"
    :aria-label="ui('Download DOCX')"
    :disabled="exporting"
    @click="download"
  >
    <AppIcon name="download" :size="15" />
  </button>
  <template v-if="connected">
    <span class="reply-placement">
      <button
        v-if="preference !== 'none'"
        type="button"
        class="insert-reply btn-sm"
        :title="ui(positions[preference]) + ' · ' + ui(markdown ? 'Format as Markdown' : 'Plain text')"
        :disabled="busy"
        @click="insert(preference)"
      >
        <AppIcon name="insertPrompt" :size="14" /> {{ ui(insertLabels[preference]) }}
      </button>
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-expanded="open"
        :aria-label="ui('Insertion options')"
        :title="ui('Insertion options')"
        @click="open = !open"
      >
        <AppIcon name="chevronDown" :size="15" />
      </button>
    </span>
    <div v-if="open" class="insertion-options" role="group" :aria-label="ui('Insertion options')">
      <label
        ><input v-model="markdown" type="checkbox" /> {{ ui('Format as Markdown') }}
        <span v-if="!markdown" class="fine"> · {{ ui('Plain text') }}</span>
      </label>
      <div class="button-row">
        <button
          v-for="(label, mode) in positions"
          :key="mode"
          type="button"
          class="btn-sm"
          :disabled="busy"
          @click="insert(mode)"
        >
          {{ ui(label) }}
        </button>
      </div>
    </div>
  </template>
  <span v-if="error" role="alert" class="fine">{{
    ui('Could not create the Word document. Copy the response text instead.')
  }}</span>
</template>
<script setup lang="ts">
import type { InsertionMode, Settings, WordEdit } from '@word-gpt-plus/core'
import { ref } from 'vue'

import AppIcon from './AppIcon.vue'
import { downloadBlob } from './downloads.ts'
import { insertLabels, positions } from './locales/word.ts'
import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
const { text } = defineProps<{
  text: string
  busy: boolean
  connected: boolean
  preference: Settings['insertionMode']
}>()
const emit = defineEmits<{ insert: [edit: Extract<WordEdit, { kind: 'insert_content' }>] }>()
const open = ref(false)
const markdown = ref(true)
const exporting = ref(false)
const error = ref(false)
function insert(mode: InsertionMode) {
  emit('insert', { kind: 'insert_content', mode, text, format: markdown.value ? 'markdown' : 'plain' })
  open.value = false
}
async function download() {
  exporting.value = true
  error.value = false
  try {
    const [{ buildDocx }, { convertNewContent }] = await Promise.all([
      import('@word-gpt-plus/office/docx'),
      import('@word-gpt-plus/core/markdown'),
    ])
    let file: Uint8Array<ArrayBuffer>
    try {
      file = buildDocx(convertNewContent(text, 'markdown'), 'markdown')
    } catch {
      file = buildDocx(convertNewContent(text, 'plain'))
    }
    downloadBlob(
      new Blob([file], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
      'response.docx',
    )
  } catch {
    error.value = true
  } finally {
    exporting.value = false
  }
}
</script>
