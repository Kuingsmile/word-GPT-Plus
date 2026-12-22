<template>
  <label class="sr-only" for="composer-message">{{ ui('Message') }}</label>
  <textarea
    id="composer-message"
    ref="composerInput"
    v-model="input"
    class="composer-input"
    :placeholder="placeholder"
    :maxlength="limits.text"
    rows="1"
    @keydown="keydown"
    @input="emit('edit')"
    @compositionstart="composing = true"
    @compositionend="composing = false"
  />
</template>

<script setup lang="ts">
import { limits } from '@word-gpt-plus/core'
import { nextTick, ref, watch } from 'vue'

import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
const { sendDisabled, visible } = defineProps<{ placeholder: string; sendDisabled: boolean; visible: boolean }>()
const input = defineModel<string>({ required: true })
const emit = defineEmits<{ edit: []; send: [] }>()
const composing = ref(false)
const composerInput = ref<HTMLTextAreaElement>()
function autosize(): void {
  const element = composerInput.value
  if (!element) return
  element.style.height = 'auto'
  element.style.height = `${element.scrollHeight}px`
}

watch(
  [input, () => visible],
  () => {
    if (visible) void nextTick(autosize)
  },
  { immediate: true },
)
function keydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !composing.value && event.keyCode !== 229) {
    if (sendDisabled) return
    event.preventDefault()
    emit('send')
  }
}

function focus(end = false) {
  autosize()
  composerInput.value?.focus()
  if (end) composerInput.value?.setSelectionRange(input.value.length, input.value.length)
}
defineExpose({ focus })
</script>
