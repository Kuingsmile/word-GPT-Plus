<template>
  <label class="document-toggle" :title="ui('Include the full body and any selected text with each message.')">
    <input v-model="included" type="checkbox" :disabled="busy" />
    {{ ui('Include current document') }}
  </label>
</template>
<script setup lang="ts">
import { useUiLanguage } from './ui-language.ts'

const { ui } = useUiLanguage()
defineProps<{ busy: boolean }>()
const included = defineModel<boolean>({ required: true })
</script>
