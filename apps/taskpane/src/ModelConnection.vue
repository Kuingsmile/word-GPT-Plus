<template>
  <section class="view-inner" aria-labelledby="model-title">
    <header class="view-header">
      <h2 id="model-title" ref="heading" tabindex="-1">{{ ui('Model connection') }}</h2>
    </header>
    <p v-if="session.activeLabel" class="active-model">
      <AppIcon name="check" :size="16" />{{ ui('Active model') }} · {{ session.activeLabel }}
    </p>
    <p v-else class="view-description">
      {{ ui('Choose a provider to start. Your requests go directly to that provider.') }}
    </p>
    <p v-if="mode === 'blocked'" class="fine">{{ ui('Open Preferences to resolve local storage access.') }}</p>
    <form @submit.prevent="save">
      <fieldset class="panel" :aria-label="ui('Provider configuration')" :disabled="busy || !ready || session.loading">
        <label v-if="profiles.length">
          {{ ui('Saved models') }}
          <select
            :value="selectedProfile?.id ?? ''"
            :aria-label="ui('Saved models')"
            @change="loadDraft(($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ ui('New model profile') }}</option>
            <option v-for="profile in profiles" :key="profile.id" :value="profile.id">
              {{ profile.label }} · {{ profile.model }}
            </option>
          </select>
        </label>
        <label>
          {{ ui('Provider') }}
          <select :value="modelPreset(draft)" :aria-label="ui('Provider')" @change="changeProvider">
            <option v-for="(provider, preset) in providerDefaults" :key="preset" :value="preset">
              {{ ui(provider.label) }}
            </option>
          </select>
        </label>
        <label v-if="customEndpoint">
          {{ ui('Endpoint base URL') }}
          <input
            v-model.trim="draft.endpoint"
            type="url"
            :placeholder="
              draft.adapter === 'azure'
                ? 'https://example.openai.azure.com'
                : draft.adapter === 'ollama'
                  ? 'http://localhost:11434'
                  : 'https://example.com/v1'
            "
            maxlength="2048"
            required
          />
        </label>
        <label v-if="draft.adapter === 'azure'">
          {{ ui('Azure deployment name') }}
          <input v-model.trim="draft.azureDeployment" maxlength="128" required />
        </label>
        <label v-else>
          {{ ui('Model name') }}
          <input
            v-model.trim="draft.model"
            maxlength="128"
            required
            :placeholder="ui('Name from your provider')"
            spellcheck="false"
          />
        </label>
        <LocalModelList
          v-if="discover || (draft.adapter === 'ollama' && draft.connection.auth === 'none')"
          :key="draft.id"
          v-model="draft.model"
          :endpoint="draft.endpoint"
          :discover="discover"
        />
        <label v-if="draft.adapter === 'azure'">
          {{ ui('Azure API format') }}
          <select v-model="draft.connection.protocol" :aria-label="ui('Azure API format')">
            <option value="azure_v1_responses">{{ ui('Responses (v1)') }}</option>
            <option value="azure_v1_chat">{{ ui('Chat Completions (v1)') }}</option>
            <option value="azure_dated_chat">{{ ui('Chat Completions with API version') }}</option>
          </select>
        </label>
        <label v-if="draft.connection.protocol === 'azure_dated_chat'">
          {{ ui('Azure API version') }}
          <input v-model.trim="draft.azureApiVersion" maxlength="64" placeholder="2024-10-01" required />
        </label>
        <label v-if="draft.adapter === 'compatible_chat' || draft.adapter === 'ollama'">
          {{ ui('Authentication') }}
          <select v-model="draft.connection.auth" :aria-label="ui('Authentication')" @change="secret = ''">
            <option value="none">{{ ui('None') }}</option>
            <option value="bearer">{{ ui('API key (Bearer)') }}</option>
          </select>
        </label>
        <p v-if="draft.endpoint" class="fine endpoint-destination">
          <AppIcon name="globe" :size="14" />{{ draft.endpoint }}
        </p>
        <label v-if="draft.connection.auth !== 'none'">
          {{ ui('Provider API key') }}
          <input
            v-model="secret"
            type="password"
            autocomplete="off"
            maxlength="16384"
            spellcheck="false"
            :aria-label="ui('Provider API key')"
            :aria-describedby="hasMatchingKey ? 'key-help' : undefined"
          />
          <span v-if="hasMatchingKey" id="key-help" class="fine">{{
            ui('Leave blank to keep the saved key for this endpoint.')
          }}</span>
        </label>
        <label v-if="draft.connection.auth !== 'none' && mode === 'persistent'">
          <input v-model="draft.rememberKey" type="checkbox" />
          {{ ui('Remember API key on this device') }}
        </label>
        <p v-if="draft.connection.auth !== 'none'" class="fine">
          {{
            ui(
              mode === 'memory' || !draft.rememberKey
                ? 'Key kept for this session.'
                : 'Stored in this Word or browser profile. Backups exclude keys.',
            )
          }}
        </p>
        <details class="disclosure">
          <summary>{{ ui('Model options') }}</summary>
          <label>{{ ui('Profile name') }}<input v-model.trim="draft.label" maxlength="128" /></label>
          <div class="field-grid">
            <label>
              {{ ui('Context token limit') }}
              <input v-model.number="draft.connection.contextTokens" type="number" min="1" required />
            </label>
            <label>
              {{ ui('Output token limit') }}
              <input v-model.number="draft.maxTokens" type="number" min="1" required />
            </label>
            <label v-if="draft.adapter !== 'anthropic'">
              {{ ui('Temperature') }}
              <input
                :value="draft.temperature ?? ''"
                type="number"
                min="0"
                max="2"
                step="any"
                @input="
                  draft.temperature =
                    ($event.target as HTMLInputElement).value === ''
                      ? null
                      : ($event.target as HTMLInputElement).valueAsNumber
                "
              />
            </label>
          </div>
          <label>
            <input v-model="draft.connection.tools" type="checkbox" />
            {{ ui('This model supports tool calling') }}
          </label>
          <label>
            <input v-model="draft.connection.vision" type="checkbox" />
            {{ ui('This model supports images (vision)') }}
          </label>
        </details>
        <p class="fine">{{ ui('Model requests may incur provider charges.') }}</p>
        <div class="button-row">
          <button type="submit" class="btn-primary">{{ ui('Save and use model') }}</button>
          <button type="button" @click="test">{{ ui('Test connection') }}</button>
          <button v-if="selectedProfile" type="button" class="btn-danger" @click="removing = true">
            {{ ui('Remove model profile') }}
          </button>
        </div>
      </fieldset>
    </form>
    <div class="button-row">
      <button v-if="testing" type="button" @click="testing.abort()">{{ ui('Cancel test') }}</button>
      <button v-if="session.activeLabel" type="button" @click="emit('done')">
        <AppIcon name="chat" :size="16" />{{ ui('Start chatting') }}
      </button>
    </div>
    <p v-if="status" class="fine" role="status">{{ ui(status) }}</p>
    <p v-if="(error || session.error) && !removing" class="notice notice-danger" role="alert">
      {{ ui(error || session.error) }} {{ detail }}
    </p>
    <ConfirmDialog
      :open="removing"
      :title="ui('Remove model profile')"
      :description="ui('Remove the selected model profile and its saved API key from this device?')"
      :confirm="ui('Remove model profile')"
      :busy="busy"
      :error="removing ? ui(error) : undefined"
      @confirm="remove"
      @cancel="removing = false"
      @focus-fallback="heading?.focus()"
    />
  </section>
</template>

<script setup lang="ts">
import type { EndpointProfile, ProviderInvocation } from '@word-gpt-plus/core'
import { listModels, ProviderFailure } from '@word-gpt-plus/providers/browser'
import { computed, onUnmounted, ref, shallowRef, toRaw, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import type { WorkspaceRepository } from './data/repository.ts'
import LocalModelList from './LocalModelList.vue'
import {
  createModelConnection,
  credentialScope,
  editModelProfile,
  modelEndpoint,
  modelPreset,
  providerDefaults,
  type ProviderPreset,
} from './model-profile.ts'
import type { ModelSession } from './model-session.ts'
import { useUiLanguage } from './ui-language.ts'

const { repository, session } = defineProps<{ repository: WorkspaceRepository; session: ModelSession }>()
const emit = defineEmits<{ done: [] }>()
const { ui, valueText } = useUiLanguage()
const profiles = computed(() => repository.profiles)
const mode = computed(() => repository.mode)
const ready = computed(() => mode.value === 'persistent' || mode.value === 'memory')
const draft = ref(editModelProfile(profiles.value.find(p => p.id === repository.settings.selectedProfileId)))
const secret = ref('')
const busy = ref(false)
const testing = shallowRef<AbortController>()
const status = ref('')
const error = ref('')
const detail = ref('')
const heading = ref<HTMLElement>()
const removing = ref(false)
const selectedProfile = computed(() => profiles.value.find(profile => profile.id === draft.value.id))
const storedScope = ref('')
const hasMatchingKey = computed(() => {
  if (!storedScope.value) return false
  try {
    return storedScope.value === credentialScope(modelEndpoint(toRaw(draft.value)))
  } catch {
    return false
  }
})
watch(
  [selectedProfile, ready],
  async ([profile, available], _, cleanup) => {
    let current = true
    cleanup(() => {
      current = false
    })
    storedScope.value = ''
    if (!available || !profile || profile.connection.auth === 'none') return
    try {
      const credential = await repository.readCredential(profile.id)
      if (current) storedScope.value = credential?.scope ?? ''
    } catch {
      // A failed local lookup must never imply that a saved key can be used.
    }
  },
  { immediate: true },
)
const customEndpoint = computed(() => ['compatible_chat', 'azure', 'ollama'].includes(draft.value.adapter))
watch(
  () => draft.value.endpoint,
  () => {
    secret.value = ''
  },
  { flush: 'sync' },
)
// Never put a credential in component props. Invalidate the list and pending lookup
// on destination or auth changes, even when editing an existing profile in place.
const discover = computed(() => {
  const profile = draft.value
  if (!['openai_responses', 'compatible_chat'].includes(profile.adapter)) return
  const endpoint = profile.endpoint
  const auth = profile.connection.auth
  const entered = secret.value.trim()
  return async (signal: AbortSignal) => {
    const validated = modelEndpoint({
      ...profile,
      endpoint,
      connection: { ...profile.connection, auth },
      model: 'discovery',
    })
    const credential = await credentialFor(validated, entered)
    return listModels(validated, credential?.key ?? '', signal)
  }
})
let disposed = false
watch(ready, value => {
  if (value && !busy.value) loadDraft(repository.settings.selectedProfileId ?? '')
})

function loadDraft(id: string): void {
  detail.value = ''
  draft.value = editModelProfile(profiles.value.find(profile => profile.id === id))
  secret.value = ''
  status.value = ''
  error.value = ''
}
function changeProvider(event: Event): void {
  detail.value = ''
  const preset = (event.target as HTMLSelectElement).value as ProviderPreset
  draft.value = { ...editModelProfile(undefined, preset), id: draft.value.id }
  secret.value = ''
  status.value = ''
  error.value = ''
}
async function credentialFor(endpoint: EndpointProfile, entered = '') {
  if (endpoint.auth === 'none') return null
  const scope = credentialScope(endpoint)
  if (entered) return { scope, key: entered }
  const saved = await repository.readCredential(endpoint.id)
  return saved?.scope === scope ? saved : null
}
function showError(cause: unknown): void {
  if (cause instanceof ProviderFailure && cause.code === 'auth') error.value = 'Enter an API key for this endpoint.'
  else if (cause instanceof Error && cause.message === 'model_token_limits')
    error.value = 'Output tokens cannot exceed the model context size.'
  else if (cause instanceof Error && cause.name === 'ContractValidationError')
    error.value = 'Check the model name, endpoint and generation settings.'
  else error.value = 'Could not save or load the connection. Check local storage in Preferences.'
}
async function work(action: () => Promise<void>): Promise<void> {
  if (busy.value || !ready.value) return
  busy.value = true
  detail.value = ''
  status.value = ''
  error.value = ''
  try {
    await action()
  } catch (cause) {
    if (!disposed) showError(cause)
  } finally {
    busy.value = false
  }
}
async function prepare() {
  const profile = structuredClone(toRaw(draft.value))
  const endpoint = modelEndpoint(profile)
  const credential = await credentialFor(endpoint, secret.value.trim())
  const connection = createModelConnection(profile, endpoint, credential?.key ?? '')
  return { profile, endpoint, credential, connection }
}
function save(): Promise<void> {
  return work(async () => {
    const { profile, endpoint, credential, connection } = await prepare()
    const saved = {
      ...profile,
      label: endpoint.label,
      model: endpoint.model,
      endpoint: endpoint.baseUrl,
      azureDeployment: endpoint.azureDeployment,
      azureApiVersion: endpoint.azureApiVersion,
    }
    await session.save(saved, credential, connection)
    if (disposed) return
    loadDraft(saved.id)
    emit('done')
    status.value =
      mode.value === 'persistent' ? 'Model connection saved on this device.' : 'Model selected for this session.'
  })
}
function remove(): Promise<void> {
  return work(async () => {
    const id = draft.value.id
    await repository.removeProfile(id)
    removing.value = false
    loadDraft(repository.settings.selectedProfileId ?? '')
    status.value = 'Model profile removed.'
  })
}
function test(): Promise<void> {
  return work(async () => {
    const controller = new AbortController()
    testing.value = controller
    try {
      const { connection, endpoint } = await prepare()
      try {
        const now = new Date().toISOString()
        const input: ProviderInvocation = {
          schemaVersion: 1,
          kind: 'provider_invocation',
          endpointId: endpoint.id,
          runId: `test_${crypto.randomUUID().replaceAll('-', '')}`,
          tools: [],
          parameters: {},
          conversation: {
            schemaVersion: 1,
            kind: 'conversation',
            id: 'connection_test',
            title: 'Connection test',
            createdAt: now,
            updatedAt: now,
            instructions: '',
            archived: false,
            turns: [
              {
                schemaVersion: 1,
                kind: 'turn',
                id: 'test_user',
                conversationId: 'connection_test',
                sequence: 0,
                createdAt: now,
                role: 'user',
                parts: [{ type: 'text', text: 'Reply with CONNECTION_OK.' }],
              },
            ],
          },
        }
        for await (const event of connection.transport.stream(input, controller.signal, 'none')) {
          if (event.type === 'completed') status.value = 'The model returned a response.'
          if (event.type === 'failed') {
            detail.value = [event.status && 'HTTP ' + event.status, event.message].filter(Boolean).join(' · ')
            error.value =
              event.errorCode === 'network_unknown'
                ? 'Check the endpoint URL, browser origin permissions and TLS.'
                : valueText(event.errorCode)
          }
          if (event.type === 'cancelled') status.value = 'Connection test cancelled.'
          if (event.type === 'refused') error.value = 'The model refused the test request.'
        }
      } finally {
        connection.close()
      }
    } finally {
      testing.value = undefined
    }
  })
}
onUnmounted(() => {
  disposed = true
  testing.value?.abort()
})
</script>
