<template>
  <div class="empty-state" :class="{ 'compact-welcome': compact }">
    <div class="welcome-art" aria-hidden="true">
      <svg viewBox="0 0 88 80" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="paper" x1="0" y1="0" x2=".84" y2="1">
            <stop stop-color="#edf5ff" />
            <stop offset="1" stop-color="#95b8ff" />
          </linearGradient>
          <linearGradient id="ink" x1="0" y1="0" x2="1" y2=".86">
            <stop stop-color="#598cff" />
            <stop offset="1" stop-color="#1c46bc" />
          </linearGradient>
        </defs>
        <g transform="rotate(-12 39 41)">
          <rect x="14" y="14" width="44" height="54" rx="8" fill="url(#paper)" />
        </g>
        <g transform="rotate(7 44 41)">
          <rect
            x="22"
            y="12"
            width="45"
            height="56"
            rx="8"
            fill="url(#ink)"
            stroke="var(--canvas)"
            stroke-width="2.4"
          />
          <path d="M33 27h16m-16 9h23m-23 9h18m-18 9h11" stroke="white" stroke-width="3" stroke-linecap="round" />
        </g>
        <path
          d="M65 31c-1 11-6 16-17 18 11 2 16 7 17 18 2-11 7-16 18-18-11-2-16-7-18-18Z"
          fill="#628cff"
          stroke="var(--canvas)"
          stroke-width="2.7"
          stroke-linejoin="round"
        />
        <path d="M74 9c0 5-3 8-8 9 5 1 8 4 8 9 1-5 4-8 9-9-5-1-8-4-9-9Z" fill="#92afff" />
      </svg>
    </div>
    <div class="welcome-text">
      <h3>{{ ui('What can I help with?') }}</h3>
      <p v-if="!scopes.length">{{ ui('Open in Word to work with your document.') }}</p>
      <p v-else-if="!connected">{{ ui('Connect a model to start writing in Word.') }}</p>
      <p v-else>{{ ui('Draft, revise, or ask about your document.') }}</p>
    </div>
    <div v-if="!compact" class="starter-grid">
      <button
        v-for="starter in starters"
        :key="starter.title"
        type="button"
        class="starter"
        :disabled="busy"
        @click="emit('choose', starter)"
      >
        <span class="starter-icon"><AppIcon :name="starter.icon" :size="19" /></span>
        <span class="starter-title">{{ starter.title }}</span>
        <AppIcon class="starter-arrow" name="arrowDiagonal" :size="15" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ContextScope } from '@word-gpt-plus/core'
import { computed } from 'vue'

import AppIcon, { type IconName } from './AppIcon.vue'
import { useUiLanguage } from './ui-language.ts'

const { scopes, allowEdits } = defineProps<{
  scopes: readonly ContextScope['mode'][]
  connected: boolean
  compact: boolean
  allowEdits: boolean
  busy: boolean
}>()
const emit = defineEmits<{ choose: [starter: Starter] }>()
const { ui } = useUiLanguage()
export interface Starter {
  icon: IconName
  title: string
  prompt: string
  workflow: 'ask' | 'draft' | 'propose'
  scope: 'none' | 'selection' | 'document'
}
const starters = computed<Starter[]>(() => {
  const hasDocument = scopes.includes('document')
  const hasSelection = scopes.includes('selection')
  return [
    {
      icon: 'summarize',
      title: ui(hasDocument ? 'Summarize document' : 'Summarize text'),
      prompt: hasDocument
        ? ui(
            'Summarize the supplied document text. Highlight key decisions, risks and next steps. Tell me what was not covered.',
          )
        : ui('Summarize the key points of this text:') + '\n',
      workflow: 'ask',
      scope: hasDocument ? 'document' : 'none',
    },
    {
      icon: 'penLine',
      title: ui(hasSelection ? 'Improve selection' : 'Polish a paragraph'),
      prompt: hasSelection
        ? ui('Improve the clarity and flow of the selected text.')
        : ui('Polish this paragraph for clarity:') + '\n',
      workflow: hasSelection && allowEdits ? 'propose' : 'ask',
      scope: hasSelection ? 'selection' : 'none',
    },
    {
      icon: 'sparkles',
      title: ui('Draft from notes'),
      prompt: ui('Turn these notes into a first draft:') + '\n',
      workflow: 'draft',
      scope: 'none',
    },
    {
      icon: 'book',
      title: ui(hasSelection ? 'Explain the selection' : 'Explain a passage'),
      prompt: hasSelection
        ? ui('Explain the selected text in plain language.')
        : ui('Explain this passage in plain language:') + '\n',
      workflow: 'ask',
      scope: hasSelection ? 'selection' : 'none',
    },
  ]
})
</script>
