<template>
  <section ref="panel" class="tool-panel source-panel" data-testid="source-panel">
    <p class="fine">{{ text.help }}</p>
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
              @change="controller.sources.choose(entry.source.id, ($event.target as HTMLInputElement).checked)"
            />{{ entry.source.title }}
          </label>
          <button
            type="button"
            class="icon-button icon-button-sm"
            :aria-label="text.remove + ' · ' + entry.source.title"
            :title="text.remove"
            @click="controller.sources.remove(entry.source.id)"
          >
            <AppIcon name="close" :size="14" />
          </button>
        </div>
        <details class="disclosure fine">
          <summary>{{ text.preview }} · {{ entry.source.excerpt.length }}</summary>
          <pre tabindex="0">{{ entry.source.excerpt }}</pre>
        </details>
      </article>
      <p v-if="controller.sources.tooLarge" class="fine" role="alert">{{ text.tooLarge }}</p>
      <label>
        <input
          type="checkbox"
          :checked="sharing"
          :disabled="!transport || !controller.sources.selected.length || controller.sources.tooLarge"
          @change="transport && controller.sources.allowEgress(transport, ($event.target as HTMLInputElement).checked)"
        />{{ text.egress }} {{ transport?.label ?? '—' }}
      </label>
      <div class="button-row">
        <button type="button" class="btn-sm" :disabled="busy" @click="clear">{{ text.clear }}</button>
      </div>
    </div>
    <div v-if="entries.length < maxReferences" class="card-section">
      <div class="reference-row">
        <button type="button" class="btn-sm" :disabled="busy" @click="picker?.click()">
          <AppIcon name="document" :size="14" /> {{ text.read }}
        </button>
        <span class="fine">DOCX · TXT · MD</span>
        <input
          ref="picker"
          type="file"
          accept=".docx,.md,.markdown,.txt"
          hidden
          :aria-label="text.file"
          :disabled="busy"
          @change="chooseFile"
        />
      </div>
      <p v-if="reading" class="fine" role="status">{{ text.reading }}</p>
      <p v-if="problem" role="alert" class="fine">{{ text[problem] }}</p>
      <div v-if="local" class="local-reference">
        <div class="reference-row">
          <strong>{{ local.name }}</strong>
          <button type="button" class="btn-sm" :disabled="busy" @click="closeFile">{{ text.closeFile }}</button>
        </div>
        <p class="fine">{{ text.fileHelp }}</p>
        <label v-if="local.parts.length > 1"
          >{{ text.part }}
          <select v-model.number="part" :disabled="busy" :aria-label="text.part">
            <option v-for="(_, index) in local.parts" :key="index" :value="index">
              {{ index + 1 }} / {{ local.parts.length }}
            </option>
          </select>
        </label>
      </div>
      <label>{{ text.pastedTitle }}<input v-model="draft.title" maxlength="256" :disabled="busy" /></label>
      <label
        >{{ local ? text.fileText : text.pastedText
        }}<textarea
          ref="editor"
          v-model="draft.text"
          :disabled="busy"
          :aria-invalid="draft.text.length > limits.excerpt"
          aria-describedby="reference-length"
        />
      </label>
      <div class="reference-row">
        <button
          type="button"
          class="btn-sm"
          :disabled="busy || !draft.title.trim() || !draft.text.trim() || draft.text.length > limits.excerpt"
          @click="addSource"
        >
          {{ text.add }}
        </button>
        <span id="reference-length" class="fine">{{ draft.text.length }} / {{ limits.excerpt }}</span>
      </div>
      <p v-if="draft.text.length > limits.excerpt" class="fine" role="alert">{{ text.shorten }}</p>
    </div>
    <p v-else class="fine" role="status">{{ text.full }}</p>
  </section>
</template>

<script setup lang="ts">
import { limits } from '@word-gpt-plus/core'
import { computed, nextTick, onUnmounted, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { sourceMessages } from './locales/sources.ts'
import { readReferenceFile } from './reference-file.ts'
import { maxReferences } from './source-selection.ts'
import { useUiLanguage } from './ui-language.ts'

const { language } = useUiLanguage()
const { controller } = defineProps<{ controller: ConversationController }>()
const panel = ref<HTMLElement>()
const picker = ref<HTMLInputElement>()
const editor = ref<HTMLTextAreaElement>()
const pasted = ref({ title: '', text: '' })
const local = ref<{ name: string; parts: { title: string; text: string }[] } | null>(null)
const part = ref(0)
const draft = computed(() => local.value?.parts[part.value] ?? pasted.value)
const reading = ref(false)
const busy = ref(false)
const problem = ref<'failed' | 'fileError' | 'sizeError' | ''>('')
const text = computed(() => sourceMessages(language.value))
const entries = computed(() => controller.sources.entries)
const transport = computed(() => controller.transport)
const sharing = computed(() => controller.sources.allowed(transport.value))
const lifetime = new AbortController()
onUnmounted(() => lifetime.abort())

function closeFile() {
  local.value = null
  part.value = 0
  problem.value = ''
}
function clear() {
  controller.sources.clear()
  pasted.value = { title: '', text: '' }
  closeFile()
}

async function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (busy.value || !file) return
  busy.value = reading.value = true
  problem.value = ''
  try {
    const parts = await readReferenceFile(file, lifetime.signal)
    if (lifetime.signal.aborted) return
    const name = text.value.reference + ' ' + (entries.value.length + 1)
    local.value = {
      name: file.name,
      parts: parts.map((value, index) => ({
        title: parts.length === 1 ? name : name + ' · ' + (index + 1) + '/' + parts.length,
        text: value,
      })),
    }
    part.value = 0
  } catch (error) {
    problem.value = error instanceof Error && error.message === 'file_size' ? 'sizeError' : 'fileError'
  } finally {
    busy.value = reading.value = false
  }
  await nextTick()
  if (!problem.value && panel.value?.getClientRects().length) editor.value?.focus()
}

async function addSource(): Promise<void> {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  try {
    await controller.sources.paste(draft.value.title, draft.value.text, local.value ? 'file' : 'pasted')
    if (local.value) {
      if (local.value.parts.length === 1) closeFile()
      else part.value = (part.value + 1) % local.value.parts.length
    } else pasted.value = { title: '', text: '' }
    await nextTick()
    const field = panel.value?.querySelector<HTMLInputElement>('[data-entry="' + entries.value.at(-1)?.source.id + '"]')
    if (field?.getClientRects().length) field.focus()
  } catch {
    problem.value = 'failed'
  } finally {
    busy.value = false
  }
}
</script>
