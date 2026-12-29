<template>
  <label class="sr-only" for="composer-message">{{ ui('Message') }}</label>
  <textarea
    id="composer-message"
    ref="composerInput"
    v-model="input"
    class="composer-input"
    :placeholder="placeholder"
    rows="1"
    @keydown="keydown"
    @input="emit('edit')"
    @beforeinput="slash"
    @paste="paste"
    @compositionstart="composing = true"
    @compositionend="composing = false"
  />
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
const { sendDisabled, visible } = defineProps<{ placeholder: string; sendDisabled: boolean; visible: boolean }>()
const input = defineModel<string>({ required: true })
const emit = defineEmits<{ edit: []; send: []; tasks: []; images: [files: File[]] }>()
const composing = ref(false)
const composerInput = ref<HTMLTextAreaElement>()
function slash(event: Event) {
  const change = event as InputEvent
  if (
    !composing.value &&
    !change.isComposing &&
    !input.value &&
    change.data === '/' &&
    change.inputType === 'insertText'
  ) {
    event.preventDefault()
    emit('tasks')
  }
}
function paste(event: ClipboardEvent) {
  const images = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/'))
  if (!images.length) return
  event.preventDefault()
  emit('images', images)
}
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
  if (event.isComposing || composing.value || event.keyCode === 229) return
  // Use keydown for physical keyboards and beforeinput for virtual keyboards.
  if (event.key === '/' && !input.value && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()
    emit('tasks')
    return
  }
  if (event.key === 'Enter' && !event.shiftKey) {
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
