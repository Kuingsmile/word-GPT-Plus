<template>
  <dialog
    ref="dialog"
    :aria-labelledby="id + '-title'"
    :aria-describedby="id + '-description'"
    aria-modal="true"
    @keydown="trapFocus"
    @cancel.prevent="!busy && emit('cancel')"
  >
    <h3 :id="id + '-title'">{{ title }}</h3>
    <p :id="id + '-description'">{{ description }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="button-row button-row-end">
      <button ref="cancel" type="button" :disabled="busy" @click="emit('cancel')">{{ ui('Cancel') }}</button>
      <button type="button" class="btn-primary" :disabled="busy" @click="emit('confirm')">
        {{ confirm }}
      </button>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

import { useUiLanguage } from './ui-language.ts'

const props = defineProps<{
  open: boolean
  title: string
  description: string
  confirm: string
  busy: boolean
  error?: string
}>()
const emit = defineEmits<{ cancel: []; confirm: []; focusFallback: [] }>()
const { ui } = useUiLanguage()
const dialog = ref<HTMLDialogElement>()
const cancel = ref<HTMLButtonElement>()
const id = useId()
let opener: HTMLElement | null = null
function trapFocus(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const buttons = [...(dialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
  const first = buttons[0],
    last = buttons.at(-1)
  if (!first || !last) {
    event.preventDefault()
    return
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
watch(
  () => props.open,
  async open => {
    if (open) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    if (open && props.open && dialog.value && !dialog.value.open) {
      dialog.value.showModal()
      cancel.value?.focus()
    } else if (!open && dialog.value?.open) {
      dialog.value.close()
      if (opener?.isConnected && opener !== document.body && !opener.matches(':disabled')) opener.focus()
      else emit('focusFallback')
      opener = null
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => dialog.value?.close())
</script>
