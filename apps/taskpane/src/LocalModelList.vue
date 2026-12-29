<template>
  <div v-if="discover || localOllamaOrigin(endpoint)" class="local-models">
    <label v-if="names.length">
      {{ title }}
      <select :value="names.includes(model) ? model : ''" :aria-label="title" @change="choose">
        <option disabled value="">{{ ui('Choose a model') }}</option>
        <option v-for="name in names" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>
    <button type="button" class="btn-sm" :disabled="loading" @click="load">
      <AppIcon name="retry" :size="14" />{{
        ui(
          loading
            ? 'Looking for models…'
            : names.length
              ? 'Refresh list'
              : discover
                ? 'Fetch models'
                : 'List installed models',
        )
      }}
    </button>
    <p v-if="status" role="status" class="fine">{{ ui(status) }} {{ detail }}</p>
  </div>
</template>

<script setup lang="ts">
import { listOllamaModels, localOllamaOrigin, ProviderFailure } from '@word-gpt-plus/providers/browser'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
const { endpoint, discover } = defineProps<{
  endpoint: string
  discover: ((signal: AbortSignal) => Promise<string[]>) | undefined
}>()
const title = computed(() => ui(discover ? 'Available models' : 'Installed models'))
const model = defineModel<string>({ required: true })
const names = ref<string[]>([])
const loading = ref(false)
const status = ref('')
const detail = ref('')
let active: AbortController | undefined
function reset(): void {
  active?.abort()
  active = undefined
  names.value = []
  loading.value = false
  status.value = ''
  detail.value = ''
}
watch([() => endpoint, () => discover], reset, { flush: 'sync' })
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
    const list = await (discover ? discover(request.signal) : listOllamaModels(endpoint, request.signal))
    if (active !== request) return
    names.value = list
    if (!list.length)
      status.value = discover
        ? 'No models found. Type a model name above.'
        : 'No models found. Install an Ollama model or type its name above.'
  } catch (error) {
    if (active !== request) return
    if (error instanceof ProviderFailure) {
      detail.value = [error.status && 'HTTP ' + error.status, error.detail].filter(Boolean).join(' · ')
    }
    status.value = !discover
      ? 'Check that Ollama is running and allows requests from this site. You can also type a model name.'
      : error instanceof ProviderFailure && error.code === 'auth' && !error.status
        ? 'Enter an API key for this endpoint.'
        : 'Could not list models. Check the endpoint and key, or type a name above.'
  } finally {
    if (active === request) {
      loading.value = false
      active = undefined
    }
  }
}
</script>
