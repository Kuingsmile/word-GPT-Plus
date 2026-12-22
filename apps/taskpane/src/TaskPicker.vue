<template>
  <dialog ref="panel" class="task-picker" aria-labelledby="task-picker-heading" @cancel.prevent="dismiss">
    <form @submit.prevent="useTask">
      <div class="drawer-head">
        <h2 id="task-picker-heading">{{ ui('Writing tasks') }}</h2>
        <button class="icon-button" type="button" :aria-label="ui('Close')" @click="dismiss">
          <AppIcon name="close" />
        </button>
      </div>
      <label v-if="library.length > 6"
        >{{ ui('Find a task') }}<input v-model="filter" type="search" :placeholder="ui('Search task names')"
      /></label>
      <p v-if="!matches.length" role="status">{{ ui('No matching tasks') }}</p>
      <label v-else>
        {{ t.recipe }}
        <select ref="picker" v-model="choice" :aria-label="t.recipe">
          <option v-for="item in matches" :key="item.id" :value="item.id">{{ taskName(language, item) }}</option>
        </select>
      </label>
      <template v-if="recipe">
        <p class="fine">{{ t.workflows[workflow] }} · {{ t.contexts[recipe.task.context] }}</p>
        <label v-for="(field, index) in recipe.task.parameters" :key="field.id">
          {{ recipe.provenance.origin === 'builtin' ? ui(field.label) : field.label }}
          <input
            v-model="values[index]"
            type="text"
            maxlength="256"
            :required="recipe.provenance.origin === 'builtin'"
          />
        </label>
        <details class="disclosure" :open="recipe.provenance.origin === 'manual_pack'">
          <summary>{{ t.system }}</summary>
          <p>{{ valueText(recipe.provenance.origin) }} · {{ t.revision }} {{ recipe.revision }}</p>
          <p class="task-instructions">{{ preview?.systemPrompt }}</p>
          <p v-if="preview?.userPrompt">{{ preview.userPrompt }}</p>
        </details>
        <label v-if="hasMessage && preview?.userPrompt">
          <input v-model="replace" type="checkbox" />{{ ui('Replace my message with the task prompt') }}
        </label>
        <p v-if="workflow === 'style' && !canEdit" role="status">
          {{ ui('Open an editable Word document to use this style task.') }}
        </p>
        <p v-if="failed || !preview" role="alert">{{ t.failure }}</p>
        <p class="fine">{{ ui('Used in this chat only. You can change saved tasks in Preferences.') }}</p>
      </template>
      <div class="button-row button-row-end">
        <button type="button" @click="dismiss">{{ ui('Cancel') }}</button>
        <button class="btn-primary" type="submit" :disabled="!preview || (workflow === 'style' && !canEdit)">
          {{ ui('Use task') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { type LibraryRecipe, pinRecipe } from '@word-gpt-plus/core'
import { computed, onMounted, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ChatTasks } from './chat-tasks.ts'
import { recipeMessages } from './locales/recipes.ts'
import { taskName } from './locales/tasks.ts'
import { useUiLanguage } from './ui-language.ts'

const { tasks, library, canEdit } = defineProps<{
  tasks: ChatTasks
  library: LibraryRecipe[]
  hasMessage: boolean
  canEdit: boolean
}>()
const emit = defineEmits<{ close: []; pick: [task: LibraryRecipe, replace: boolean] }>()
const { language, ui, valueText } = useUiLanguage()
const t = computed(() => recipeMessages(language.value))
const panel = ref<HTMLDialogElement>()
const picker = ref<HTMLSelectElement>()
const initial = tasks.current
const choice = ref(initial?.id ?? 'builtin_summary')
const filter = ref('')
const matches = computed(() =>
  library.filter(item => taskName(language.value, item).toLowerCase().includes(filter.value.trim().toLowerCase())),
)
watch(matches, items => {
  if (!items.some(item => item.id === choice.value)) choice.value = items[0]?.id ?? ''
})
const drafts = new Map<string, string[]>()
const recipe = computed(() => (initial?.id === choice.value ? initial : library.find(r => r.id === choice.value)))
const workflow = computed(() => {
  const preferred = recipe.value?.task.workflow ?? 'ask'
  return preferred === 'propose' && !canEdit ? 'draft' : preferred
})
const values = ref<string[]>([])
const replace = ref(false)
const failed = ref(false)
watch(
  choice,
  (next, previous) => {
    if (previous) drafts.set(previous, values.value)
    values.value = drafts.get(next) ?? recipe.value?.task.parameters.map(p => p.value) ?? []
    replace.value = false
    failed.value = false
  },
  { immediate: true },
)
const preview = computed(() => {
  const selected = recipe.value
  if (!selected) return null
  try {
    return pinRecipe({
      ...selected,
      task: {
        ...selected.task,
        parameters: selected.task.parameters.map((p, i) => ({ ...p, value: values.value[i] ?? '' })),
      },
    })
  } catch {
    return null
  }
})
onMounted(() => {
  panel.value?.showModal()
  picker.value?.focus()
})
function dismiss(): void {
  panel.value?.close()
  emit('close')
}
function useTask(): void {
  try {
    if (!preview.value) return
    const task = tasks.choose(choice.value, values.value)
    panel.value?.close()
    emit('pick', task, replace.value)
  } catch {
    failed.value = true
  }
}
</script>
