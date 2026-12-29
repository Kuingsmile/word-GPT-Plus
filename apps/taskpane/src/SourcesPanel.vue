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
        <span v-else class="fine">DOCX · TXT · MD · PDF · {{ text.images }}</span>
        <input
          ref="picker"
          type="file"
          multiple
          accept=".docx,.md,.markdown,.txt,.pdf,image/png,image/jpeg,image/webp,image/gif"
          hidden
          :aria-label="text.file"
          :disabled="busy"
          @change="chooseFile"
        />
      </div>
      <div v-if="busy" class="button-row">
        <p class="fine" role="status">{{ text.reading }}</p>
        <button type="button" class="btn-sm" @click="sources.cancel()">{{ text.cancel }}</button>
      </div>
      <p v-if="sources.problem" role="alert" class="fine">{{ text[sources.problem] }}</p>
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
        <img
          v-if="entry.image"
          class="image-preview"
          :src="'data:' + entry.image.mediaType + ';base64,' + entry.image.data"
          :alt="entry.source.title"
        />
        <ReferenceDetails v-else class="fine">
          <template #summary>{{ text.preview }} · {{ entry.source.excerpt.length }}</template>
          <pre tabindex="0">{{ entry.source.excerpt }}</pre>
        </ReferenceDetails>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ConversationController } from './conversation-controller.ts'
import { sourceMessages } from './locales/sources.ts'
import ReferenceDetails from './ReferenceDetails.vue'
import { useUiLanguage } from './ui-language.ts'

const { language } = useUiLanguage()
const { controller } = defineProps<{ controller: ConversationController }>()
const sources = controller.sources
const picker = ref<HTMLInputElement>()
const title = ref('')
const pasted = ref('')
const busy = computed(() => sources.reading)
const text = computed(() => sourceMessages(language.value))
const entries = computed(() => sources.entries)
const fallbackTitle = computed(() => text.value.reference + ' ' + (entries.value.length + 1))

async function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await sources.attach(files)
}

function addSource() {
  try {
    sources.paste(title.value.trim() || fallbackTitle.value, pasted.value)
    title.value = pasted.value = sources.problem = ''
  } catch {
    sources.problem = 'failed'
  }
}
</script>
