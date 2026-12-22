<template>
  <div v-if="localOllamaOrigin(endpoint)" class="local-models">
    <label v-if="names.length">
      {{ ui('Installed models') }}
      <select :value="names.includes(model) ? model : ''" :aria-label="ui('Installed models')" @change="choose">
        <option disabled value="">{{ ui('Choose a model') }}</option>
        <option v-for="name in names" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>
    <button type="button" class="btn-sm" :disabled="loading" @click="load">
      <AppIcon name="retry" :size="14" />{{
        ui(loading ? 'Looking for models…' : names.length ? 'Refresh list' : 'List installed models')
      }}
    </button>
    <p v-if="status" role="status" class="fine">{{ ui(status) }}</p>
  </div>
</template>

<script setup lang="ts">
import { listOllamaModels, localOllamaOrigin } from '@word-gpt-plus/providers/browser'
import { onBeforeUnmount, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
const { endpoint } = defineProps<{ endpoint: string }>()
const model = defineModel<string>({ required: true })
const names = ref<string[]>([])
const loading = ref(false)
const status = ref('')
let active: AbortController | undefined
function reset(): void {
  active?.abort()
  active = undefined
  names.value = []
  loading.value = false
  status.value = ''
}
watch(() => endpoint, reset, { flush: 'sync' })
onBeforeUnmount(reset)
function choose(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (names.value.includes(value)) model.value = value
}
async function load(): Promise<void> {
  reset()
  const request = new AbortController()
  active = request
  loading.value = true
  try {
    const list = await listOllamaModels(endpoint, request.signal)
    if (active !== request) return
    names.value = list
    if (!list.length) status.value = 'No models found. Install an Ollama model or type its name above.'
  } catch {
    if (active === request)
      status.value = 'Check that Ollama is running and allows requests from this site. You can also type a model name.'
  } finally {
    if (active === request) {
      loading.value = false
      active = undefined
    }
  }
}
</script>
