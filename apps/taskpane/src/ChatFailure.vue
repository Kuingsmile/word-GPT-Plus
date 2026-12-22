<template>
  <div class="notice chat-failure" :class="{ 'notice-danger': !stopped }">
    <AppIcon :name="stopped ? 'info' : 'warning'" :size="16" />
    <div class="notice-body">
      <p :role="stopped ? 'status' : 'alert'" data-testid="chat-error" :data-code="error.code">{{ ui(message) }}</p>
      <div class="button-row">
        <button v-if="showConnection" type="button" class="btn-sm" :disabled="busy" @click="emit('connection')">
          <AppIcon name="plug" :size="14" />{{ ui('Check connection') }}
        </button>
        <button v-if="canEdit" type="button" class="btn-sm" :disabled="busy" @click="emit('edit')">
          <AppIcon name="compose" :size="14" />{{ ui('Edit prompt') }}
        </button>
        <button v-if="canRetry" type="button" class="btn-sm" :disabled="busy" @click="emit('retry')">
          <AppIcon name="retry" :size="14" />{{ ui('Retry generation') }}
        </button>
      </div>
      <details class="disclosure fine">
        <summary>{{ ui('Request details') }}</summary>
        <p>
          {{ ui('Diagnostic code') }} · <code>{{ error.code }}</code>
        </p>
        <p>
          {{ ui('Request ID') }} · <code>{{ error.correlationId }}</code>
        </p>
      </details>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ConversationRuntime } from '@word-gpt-plus/core'
import { computed } from 'vue'

import AppIcon from './AppIcon.vue'
import { agentRecovery } from './locales/agent.ts'
import { useUiLanguage } from './ui-language.ts'

const { error, retryAvailable } = defineProps<{
  error: NonNullable<ConversationRuntime['view']['error']>
  retryAvailable: boolean
  canEdit: boolean
  busy: boolean
}>()
const emit = defineEmits<{ retry: []; connection: []; edit: [] }>()
const { ui } = useUiLanguage()

const connectionIssues = new Set([
  'authentication',
  'auth',
  'forbidden',
  'configuration',
  'unavailable_model',
  'unavailable_endpoint',
  'blocked_destination',
  'blocked_redirect',
  'mixed_content',
  'tls',
  'origin_denied',
  'unsupported',
  'dns',
])
const stopped = computed(() => error.code === 'cancelled')
const showConnection = computed(
  () => connectionIssues.has(error.code) || ['network_unknown', 'network', 'reachability'].includes(error.code),
)
const canRetry = computed(
  () =>
    retryAvailable &&
    !connectionIssues.has(error.code) &&
    ![
      'refused',
      'context_limit',
      'full_text_limit',
      'body_too_large',
      'invalid_request',
      'validation',
      'proposal_protected',
      'proposal_unsupported',
      'permission_denied',
    ].includes(error.code),
)
const recovery: Record<string, string> = {
  ...agentRecovery,
  auth: 'The provider rejected the API key. Check your saved connection.',
  authentication: 'The provider rejected the API key. Check your saved connection.',
  forbidden: 'This key does not have access to the selected model or deployment.',
  quota: 'Check provider billing or quota before retrying.',
  rate_limited: 'The provider is limiting requests. Wait a moment before retrying.',
  context_limit: 'This chat is too long for the model. Start a new chat or branch from an earlier reply.',
  timeout: 'The request timed out. The provider may still charge for it.',
  network_unknown: 'Could not reach the provider. Check the address, network and browser access settings.',
  network: 'Could not reach the provider. Check the address, network and browser access settings.',
  reachability: 'Could not reach the provider. Check the address, network and browser access settings.',
  unavailable_model: 'Check the model name or deployment in Connection.',
  unavailable_endpoint: 'Check the endpoint address and API version in Connection.',
  configuration: 'Check the endpoint address and API version in Connection.',
  unsupported: 'The selected model does not support this request. Check the model and API type.',
  blocked_destination: 'Use HTTPS for remote providers or HTTP on a loopback address.',
  mixed_content: 'The browser blocked this HTTP connection. Use HTTPS or run both services locally.',
  blocked_redirect: 'The provider redirected the request. Enter the final endpoint directly.',
  origin_denied: 'The provider must allow browser requests from this pane’s origin.',
  dns: 'The provider hostname could not be found. Check the address.',
  tls: 'Check the HTTPS address and certificate for this provider.',
  upstream: 'The provider is temporarily unavailable. Try again in a moment.',
  protocol: 'The response was incomplete or unreadable. Check the selected API type.',
  length: 'Output reached the configured limit. Review the partial text before retrying.',
  cancelled: 'Stopped locally. The provider may already have processed or billed the request.',
  context_unavailable: 'Connect to Word and allow the chosen excerpts. This story may require a newer Word API.',
  context_empty: 'No text was available in this range. Select a shorter passage or another section.',
  full_text_limit: 'The full text does not fit this request. Choose a section, use excerpts or start a new chat.',
  context_stale: 'The Word selection or text changed. Preview it again before sharing.',
  grounding_failed: 'Source IDs or quotations could not be verified. Review the sources and try again.',
  refused: 'The provider refused the request. Revise the prompt before trying again.',
  proposal_invalid: 'The model returned an invalid edit. Ask for a smaller, more specific change.',
  proposal_stale: 'The Word selection or text changed. Preview it again before sharing.',
  proposal_conflict: 'Changes overlap or conflict. Request separate, disjoint changes.',
  proposal_ambiguous: 'Repeated targets could not be distinguished. Select a smaller scope and generate again.',
  proposal_protected: 'This scope contains protected or unsupported rich content. Select a plain text scope.',
  proposal_unsupported:
    'This operation is unavailable for the chosen scope or host. Choose supported content and read a fresh scope.',
  body_too_large: 'The response exceeded the size limit. Ask for a shorter answer.',
  invalid_request: 'The provider could not accept this request. Shorten the prompt or check model settings.',
  validation: 'The provider could not accept this request. Shorten the prompt or check model settings.',
  permission_denied: 'Review the current permissions before continuing.',
}
const message = computed(
  () => recovery[error.code] ?? 'The request stopped. Check your prompt and connection before trying again.',
)
</script>
