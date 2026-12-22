<template>
  <dialog
    id="setup-details"
    ref="panel"
    class="setup-details"
    aria-labelledby="setup-heading"
    @cancel.prevent="dismiss"
    @click.self="onBackdrop"
  >
    <div class="drawer-head">
      <h2 id="setup-heading">{{ ui(heading) }}</h2>
      <button type="button" class="icon-button" :aria-label="ui('Close')" @click="dismiss">
        <AppIcon name="close" />
      </button>
    </div>
    <p>{{ ui(description) }}</p>
    <div class="host-actions">
      <button
        type="button"
        class="btn-sm"
        :disabled="state.status === 'waiting' || state.status === 'disposed'"
        @click="emit('retry')"
      >
        <AppIcon name="retry" :size="14" />
        {{
          state.status === 'waiting'
            ? ui('Checking connection…')
            : state.status === 'ready'
              ? ui('Refresh connection checks')
              : state.status === 'development'
                ? ui('Refresh development diagnostics')
                : ui('Retry Word connection')
        }}
      </button>
      <a
        href="https://learn.microsoft.com/en-us/office/dev/add-ins/develop/initialize-add-in"
        target="_blank"
        rel="noopener noreferrer"
        >{{ ui('Office startup guide') }}</a
      >
    </div>
    <dl class="kv">
      <div>
        <dt>{{ ui('Word host') }}</dt>
        <dd>
          {{ state.report?.host === 'Word' ? `Word · ${state.report.platform}` : ui('Not connected to Word') }}
        </dd>
      </div>
      <div>
        <dt>{{ ui('Core API minimum') }}</dt>
        <dd>
          WordApi {{ plannedWordApiMinimum }} ·
          {{ state.report?.coreReady ? ui('runtime checks passed') : ui('not available or not checked') }}
        </dd>
      </div>
      <div>
        <dt>{{ ui('Document access / protection inspection') }}</dt>
        <dd>
          {{ valueText(state.report?.access ?? 'not_checked') }} /
          {{ valueText(state.report?.protection ?? 'not_checked') }}
        </dd>
      </div>
      <div>
        <dt>{{ ui('Diagnostic code') }}</dt>
        <dd>{{ state.code ?? state.phase }}</dd>
      </div>
      <div>
        <dt>{{ ui('Native tracking / revision APIs') }}</dt>
        <dd>
          {{
            state.report?.nativeCapabilities.trackingMode ? ui('1.4 available') : ui('1.4 unavailable or not checked')
          }}
          /
          {{ state.report?.nativeCapabilities.revisions ? ui('1.6 available') : ui('1.6 unavailable or not checked') }}
        </dd>
      </div>
    </dl>
    <ul v-if="state.report?.apiFacts.length" class="api-facts" :aria-label="ui('API availability')">
      <li v-for="fact in state.report.apiFacts" :key="fact.id">
        <strong>{{ fact.id }} · {{ ui(fact.label) }}</strong>
        <span
          >{{ fact.set }} {{ fact.minimum }} · {{ fact.available ? ui('API available') : valueText(fact.reason) }}</span
        >
        <span v-if="fact.missingMembers.length">{{ ui('Missing:') }} {{ fact.missingMembers.join(', ') }}</span>
      </li>
    </ul>
  </dialog>
</template>

<script setup lang="ts">
import type { BootstrapState } from '@word-gpt-plus/office'
import { plannedWordApiMinimum } from '@word-gpt-plus/office/capabilities'
import { onMounted, ref } from 'vue'

import AppIcon from './AppIcon.vue'
import { useUiLanguage } from './ui-language.ts'

defineProps<{ state: BootstrapState; heading: string; description: string }>()
const emit = defineEmits<{ close: []; retry: [] }>()
const { ui, valueText } = useUiLanguage()
const panel = ref<HTMLDialogElement>()
onMounted(() => panel.value?.showModal())
function dismiss(): void {
  panel.value?.close()
  emit('close')
}
function onBackdrop(event: MouseEvent): void {
  const rect = panel.value?.getBoundingClientRect()
  if (
    rect &&
    (event.clientX < rect.left || event.clientX > rect.right || event.clientY > rect.bottom || event.clientY < rect.top)
  )
    dismiss()
}
</script>
