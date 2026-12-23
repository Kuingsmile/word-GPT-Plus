<template>
  <section class="tool-panel template-panel" data-testid="template-panel">
    <p class="fine">{{ text.help }} {{ text.limits }}</p>
    <label v-for="role in roles" :key="role">
      {{ text[role] }}
      <input type="file" accept=".docx" @change="files[role] = ($event.target as HTMLInputElement).files?.[0]" />
    </label>
    <details class="disclosure">
      <summary>{{ text.options }}</summary>
      <label><input v-model="options.pageLayout" type="checkbox" />{{ text.layout }}</label>
      <label><input v-model="options.examples" type="checkbox" />{{ text.examples }}</label>
      <label><input v-model="options.overrideManual" type="checkbox" />{{ text.override }}</label>
    </details>
    <p v-if="error" role="alert">{{ errorRole ? text[errorRole] + ' · ' : '' }}{{ text[error] }}</p>
    <div v-else-if="busy || changes" role="status" aria-atomic="true">
      <p v-if="busy" class="fine">{{ ui('Preparing file…') }}</p>
      <div v-else-if="changes && result">
        <details v-if="changes.styles.length" class="disclosure">
          <summary>{{ text.styles }} · {{ changes.styles.length }}</summary>
          <p class="fine">{{ changes.styles.join(' · ') }}</p>
        </details>
        <p v-if="changes.defaults" class="fine">{{ text.defaults }}</p>
        <p v-if="changes.sections" class="fine">{{ text.sections }} · {{ changes.sections }}</p>
        <p v-if="changes.paragraphs" class="fine">{{ text.paragraphs }} · {{ changes.paragraphs }}</p>
      </div>
      <p v-else-if="changes" class="fine">{{ text.noChanges }}</p>
    </div>
    <button type="button" class="btn-primary" :disabled="!result" @click="download">
      <AppIcon name="download" :size="16" />{{ text.download }}
    </button>
  </section>
</template>

<script setup lang="ts">
import { applyDocxTemplate } from '@word-gpt-plus/office/docx-template'
import { computed, reactive, ref, shallowRef, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import { packDocx, readDocx } from './docx-files.ts'
import { downloadBlob } from './downloads.ts'
import { templateMessages } from './locales/template.ts'
import { useUiLanguage } from './ui-language.ts'

const { ui, language } = useUiLanguage()
const text = computed(() => templateMessages(language.value))
const roles = ['template', 'document'] as const
type Role = (typeof roles)[number]
const files = reactive<Partial<Record<Role, File>>>({})
const options = reactive({ pageLayout: true, examples: false, overrideManual: false })
const changes = shallowRef<ReturnType<typeof applyDocxTemplate>['changes']>()
const result = shallowRef<Blob>()
const busy = ref(false)
const error = ref<'unreadable' | 'limits' | 'failed'>()
const errorRole = ref<Role>()

watch([files, options], async (_, __, onCleanup) => {
  result.value = undefined
  changes.value = undefined
  error.value = errorRole.value = undefined
  busy.value = false
  for (const role of roles) {
    const file = files[role]
    if (file && (!/\.docx$/i.test(file.name) || file.size > 8_388_608)) {
      errorRole.value = role
      error.value = 'limits'
      return
    }
  }
  if (!files.template || !files.document) return
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => controller.abort())
  busy.value = true
  try {
    errorRole.value = 'template'
    const template = await readDocx(files.template, 'template', signal)
    if (signal.aborted) return
    errorRole.value = 'document'
    const document = await readDocx(files.document, 'document', signal)
    if (signal.aborted) return
    errorRole.value = undefined
    const { parts, changes: summary } = applyDocxTemplate(template, document, options)
    changes.value = summary
    if (!summary.styles.length && !summary.defaults && !summary.sections && !summary.paragraphs) return
    const bytes = await packDocx(parts, signal)
    if (!signal.aborted)
      result.value = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
  } catch {
    if (!signal.aborted) error.value = changes.value ? 'failed' : 'unreadable'
  } finally {
    if (!signal.aborted) busy.value = false
  }
})

function download() {
  if (!result.value || !files.document) return
  downloadBlob(result.value, files.document.name.replace(/\.docx$/i, '-formatted.docx'))
}
</script>
