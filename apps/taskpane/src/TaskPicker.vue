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
        >{{ ui('Find a task')
        }}<input ref="search" v-model="filter" type="search" :placeholder="ui('Search task names')"
      /></label>
      <label v-if="teamPack">
        <input v-model="teamOnly" type="checkbox" />{{ t.teamOnly }} ({{ teamPack.recipes.length }})
      </label>
      <p v-else-if="teamLoading" class="fine" role="status">{{ t.teamLoading }}</p>
      <p v-else-if="teamFailed" class="fine" role="status">{{ t.teamUnavailable }}</p>
      <p v-if="teamRemoved" class="fine" role="status">{{ t.teamRemoved }}</p>
      <p v-if="!matches.length" role="status">{{ ui('No matching tasks') }}</p>
      <label v-else>
        {{ t.recipe }}
        <select ref="picker" v-model="choice" :aria-label="t.recipe">
          <option v-for="item in matches" :key="item.id" :value="item.id">{{ taskName(language, item) }}</option>
        </select>
      </label>
      <template v-if="recipe">
        <p class="fine">{{ localStyle ? t.localStyle : t.workflows[recipe.task.workflow] }}</p>
        <label v-for="(field, index) in recipe.task.parameters" :key="field.id">
          {{ recipe.provenance.origin === 'builtin' ? ui(field.label) : field.label }}
          <input v-model="values[index]" type="text" :required="recipe.provenance.origin === 'builtin'" />
        </label>
        <details :key="recipe.id" class="disclosure" :open="isTeam || recipe.provenance.origin === 'manual_pack'">
          <summary>{{ t.system }}</summary>
          <p v-if="isTeam && teamPack" class="fine">
            {{ teamPack.name }} · v{{ teamPack.version }} · {{ teamPack.publisher }} · r{{ recipe.revision }}
          </p>
          <p v-else>{{ valueText(recipe.provenance.origin) }} · {{ t.revision }} {{ recipe.revision }}</p>
          <p class="task-instructions">{{ preview?.systemPrompt }}</p>
          <p v-if="preview?.userPrompt" class="task-instructions">{{ preview.userPrompt }}</p>
        </details>
        <label v-if="!localStyle && hasMessage && preview?.userPrompt">
          <input v-model="replace" type="checkbox" />{{ ui('Replace my message with the task prompt') }}
        </label>
        <p v-if="localStyle && !canEdit" role="status">
          {{ ui('Open an editable Word document to use this style task.') }}
        </p>
        <p v-if="failed || !preview" role="alert">{{ t.failure }}</p>
        <p v-if="!isTeam && !localStyle" class="fine">
          {{ ui('Used in this chat only. You can change saved tasks in Preferences.') }}
        </p>
        <p v-else-if="!localStyle" class="fine">{{ t.teamUse }}</p>
      </template>
      <div class="button-row button-row-end">
        <button type="button" @click="dismiss">{{ ui('Cancel') }}</button>
        <button class="btn-primary" type="submit" :disabled="!preview || (localStyle && !canEdit)">
          {{ localStyle ? t.applyStyles : ui('Use task') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { type LibraryRecipe, packRecipes, pinRecipe, type RecipePack } from '@word-gpt-plus/core'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import type { ChatTasks } from './chat-tasks.ts'
import { recipeMessages } from './locales/recipes.ts'
import { taskName } from './locales/tasks.ts'
import { loadTeamPrompts } from './team-prompts.ts'
import { useUiLanguage } from './ui-language.ts'

const { tasks, library, canEdit, slash } = defineProps<{
  tasks: ChatTasks
  library: LibraryRecipe[]
  hasMessage: boolean
  canEdit: boolean
  slash?: boolean
}>()
const emit = defineEmits<{ close: []; pick: [task: LibraryRecipe, replace: boolean] }>()
const { language, ui, valueText } = useUiLanguage()
const t = computed(() => recipeMessages(language.value))
const panel = ref<HTMLDialogElement>()
const picker = ref<HTMLSelectElement>()
const search = ref<HTMLInputElement>()
const initial = tasks.current
const choice = ref(initial?.id ?? 'builtin_summary')
const filter = ref('')
const teamPack = shallowRef<RecipePack | null>(null)
const teamLoading = ref(true)
const teamFailed = ref(false)
const teamOnly = ref(false)
const team = computed(() => (teamPack.value ? packRecipes(teamPack.value, null) : []))
const teamRemoved = computed(
  () =>
    !teamLoading.value &&
    !teamFailed.value &&
    initial?.provenance.origin === 'team_pack' &&
    !team.value.some(item => item.id === initial.id),
)
const matches = computed(() =>
  (teamOnly.value ? team.value : [...library, ...team.value]).filter(item =>
    taskName(language.value, item).toLowerCase().includes(filter.value.trim().toLowerCase()),
  ),
)
watch([matches, teamLoading], ([items, loading]) => {
  if (loading && initial?.provenance.origin === 'team_pack' && choice.value === initial.id && !filter.value) return
  if (!items.some(item => item.id === choice.value)) choice.value = items[0]?.id ?? ''
})
const parameterValues = new Map<string, string[]>()
const recipe = computed(() => matches.value.find(r => r.id === choice.value))
const isTeam = computed(() => recipe.value?.provenance.origin === 'team_pack')
const localStyle = computed(() => !!recipe.value?.task.style)
const values = ref<string[]>([])
const replace = ref(false)
const failed = ref(false)
watch(
  () => recipe.value?.id,
  (next, previous) => {
    if (previous) parameterValues.set(previous, values.value)
    const selected = recipe.value
    const defaults =
      selected &&
      initial?.id === selected.id &&
      initial.revision === selected.revision &&
      initial.provenance.version === selected.provenance.version
        ? initial
        : selected
    values.value = next ? (parameterValues.get(next) ?? defaults?.task.parameters.map(p => p.value) ?? []) : []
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
const request = new AbortController()
onUnmounted(() => request.abort())
onMounted(async () => {
  panel.value?.showModal()
  if (slash && search.value) search.value.focus()
  else picker.value?.focus()
  try {
    teamPack.value = await loadTeamPrompts(request.signal)
  } catch {
    teamFailed.value = true
  } finally {
    teamLoading.value = false
  }
})
function dismiss(): void {
  panel.value?.close()
  emit('close')
}
function useTask(): void {
  try {
    if (!recipe.value || !preview.value) return
    const task = localStyle.value ? preview.value : tasks.choose(recipe.value, values.value)
    panel.value?.close()
    emit('pick', task, replace.value)
  } catch {
    failed.value = true
  }
}
</script>
