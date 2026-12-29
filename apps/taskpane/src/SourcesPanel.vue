<template>
  <section class="tool-panel source-panel" data-testid="source-panel">
    <p class="fine">{{ text.help }}</p>
    <div class="card-section">
      <div class="reference-row">
        <button type="button" class="btn-sm" :disabled="busy" @click="picker?.click()">
          <AppIcon name="document" :size="14" /> {{ text.read }}
        </button>
        <button v-if="entries.length" type="button" class="btn-sm" :disabled="busy" @click="sources.clear()">
          {{ text.clear }}
        </button>
        <span v-else class="fine">DOCX · TXT · MD</span>
        <input
          ref="picker"
          type="file"
          multiple
          accept=".docx,.md,.markdown,.txt"
          hidden
          :aria-label="text.file"
          :disabled="busy"
          @change="chooseFile"
        />
      </div>
      <div v-if="busy" class="button-row">
        <p class="fine" role="status">{{ text.reading }}</p>
        <button type="button" class="btn-sm" @click="cancel">{{ text.cancel }}</button>
      </div>
      <p v-if="problem" role="alert" class="fine">{{ text[problem] }}</p>
      <label>{{ text.pastedTitle }}<input v-model="title" :placeholder="fallbackTitle" :disabled="busy" /></label>
      <label>{{ text.pastedText }}<textarea v-model="pasted" :disabled="busy" /></label>
      <div class="reference-row">
        <button type="button" class="btn-primary btn-sm" :disabled="busy || !pasted.trim()" @click="addSource">
          {{ text.add }}
        </button>
      </div>
    </div>
    <div v-if="entries.length" class="reference-list">
      <article
        v-for="entry in entries"
        :key="entry.source.id"
        class="reference-preview"
        data-testid="reference-preview"
      >
        <div class="reference-row">
          <label>
            <input
              type="checkbox"
              :data-entry="entry.source.id"
              :checked="entry.selected"
              :aria-label="text.select + ' · ' + entry.source.title"
              @change="sources.choose(entry.source.id, ($event.target as HTMLInputElement).checked)"
            />{{ entry.source.title }}
          </label>
          <button
            type="button"
            class="icon-button icon-button-sm"
            :aria-label="text.remove + ' · ' + entry.source.title"
            :title="text.remove"
            @click="sources.remove(entry.source.id)"
          >
            <AppIcon name="close" :size="14" />
          </button>
        </div>
        <ReferenceDetails class="fine">
          <template #summary>{{ text.preview }} · {{ entry.source.excerpt.length }}</template>
          <pre tabindex="0">{{ entry.source.excerpt }}</pre>
        </ReferenceDetails>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { sourceMessages } from './locales/sources.ts'
import { readReferenceFile } from './reference-file.ts'
import ReferenceDetails from './ReferenceDetails.vue'
import { useUiLanguage } from './ui-language.ts'

const { language } = useUiLanguage()
const { controller } = defineProps<{ controller: ConversationController }>()
const sources = controller.sources
const picker = ref<HTMLInputElement>()
const title = ref('')
const pasted = ref('')
const busy = computed(() => sources.reading)
const problem = ref<'failed' | 'fileError' | ''>('')
const text = computed(() => sourceMessages(language.value))
const entries = computed(() => sources.entries)
const fallbackTitle = computed(() => text.value.reference + ' ' + (entries.value.length + 1))
let reading: AbortController | undefined
function cancel() {
  reading?.abort()
  if (reading) sources.reading = false
  reading = undefined
}
onUnmounted(cancel)

async function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (busy.value || !files.length) return
  reading = new AbortController()
  const { signal } = reading
  sources.reading = true
  problem.value = ''
  // Parse one at a time to avoid keeping multiple unpacked archives in memory.
  try {
    for (const file of files) {
      try {
        const value = await readReferenceFile(file, signal)
        if (signal.aborted) return
        sources.paste(file.name, value, 'file')
      } catch {
        if (signal.aborted) return
        problem.value = 'fileError'
      }
    }
  } finally {
    if (!signal.aborted) {
      reading = undefined
      sources.reading = false
    }
  }
}

function addSource() {
  try {
    sources.paste(title.value.trim() || fallbackTitle.value, pasted.value)
    title.value = pasted.value = problem.value = ''
  } catch {
    problem.value = 'failed'
  }
}
</script>
