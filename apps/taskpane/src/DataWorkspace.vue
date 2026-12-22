<template>
  <section class="view-inner data-workspace" aria-labelledby="data-title">
    <header class="view-header">
      <h2 id="data-title" tabindex="-1">{{ ui('Preferences') }}</h2>
    </header>
    <div class="segmented" role="group" :aria-label="ui('Preferences')">
      <button
        v-for="item in sections"
        :key="item"
        type="button"
        :aria-pressed="section === item"
        @click="section = item"
      >
        {{ ui(item) }}
      </button>
    </div>
    <div v-if="mode !== 'persistent'" class="status-banner">
      <AppIcon :name="mode === 'blocked' ? 'warning' : 'info'" :size="16" />
      <div class="notice-body">
        <p role="status" aria-live="polite" data-testid="storage-status" :data-failure="failure">
          {{
            mode === 'memory'
              ? ui('Memory only: changes disappear when this pane reloads or closes. Export to keep a copy.')
              : mode === 'blocked'
                ? ui(failure ? storageMessages[failure] : storageMessages.unavailable)
                : ui('Opening local storage…')
          }}
        </p>
        <div v-if="mode === 'blocked'" class="button-row">
          <button type="button" class="btn-sm" :disabled="busy" @click="useMemoryOnly">
            {{ ui('Continue in memory only') }}
          </button>
        </div>
      </div>
    </div>
    <slot v-if="section === 'General'" />
    <fieldset v-show="section === 'General'" class="panel" :disabled="busy || !['persistent', 'memory'].includes(mode)">
      <legend>{{ ui('Conversation') }}</legend>
      <div class="field-grid">
        <label>{{ ui('Reply language') }} <input v-model="settings.replyLanguage" maxlength="128" /></label>
        <label
          >{{ reviewText.mode }}
          <select v-model="settings.insertionMode" :aria-label="ui('Insertion preference')">
            <option v-for="(label, value) in reviewText.modes" :key="value" :value="value">{{ label }}</option>
          </select></label
        >
        <label
          >{{ ui('Agent step limit (1–{0})', agentCeilings.steps) }}
          <input
            v-model.number="settings.maxIterations"
            type="number"
            min="1"
            :max="agentCeilings.steps"
            step="1"
            required
            :aria-invalid="!validStepLimit"
            :aria-describedby="validStepLimit ? undefined : 'step-limit-error'"
        /></label>
      </div>
      <p v-if="!validStepLimit" id="step-limit-error" role="alert" class="fine">
        {{ ui('Enter a whole number from 1 to {0}.', agentCeilings.steps) }}
      </p>
      <details class="disclosure">
        <summary>{{ ui('Prompts and recipes') }}</summary>
        <div class="field-grid">
          <label
            >{{ ui('Selected recipe') }}
            <select v-model="settings.selectedRecipeId" :aria-label="ui('Selected recipe')">
              <option :value="null">{{ ui('None') }}</option>
              <option v-for="r in recipes" :key="r.id" :value="r.id">
                {{ taskName(language, r) }} · {{ valueText(r.provenance.origin) }} v{{ r.revision }}
              </option>
            </select></label
          >
          <label
            >{{ ui('Default recipe') }}
            <select v-model="settings.defaultRecipeId" :aria-label="ui('Default recipe')">
              <option :value="null">{{ ui('None') }}</option>
              <option v-for="r in recipes" :key="r.id" :value="r.id">{{ taskName(language, r) }}</option>
            </select></label
          >
        </div>
        <label
          >{{ ui('Default system instructions') }}
          <textarea v-model="settings.defaultSystemPrompt" maxlength="16384" />
        </label>
        <label
          >{{ ui('Default user prompt') }} <textarea v-model="settings.defaultUserPrompt" maxlength="16384" />
        </label>
      </details>
      <div class="button-row">
        <button
          type="button"
          class="btn-primary"
          :disabled="!validStepLimit"
          @click="act(savePreferences, ui('Preferences saved.'))"
        >
          {{ ui('Save preferences') }}
        </button>
      </div>
    </fieldset>
    <RecipeLibrary v-if="tasksVisited" v-show="section === 'Tasks'" :repository="repository" />
    <fieldset v-if="section === 'History'" class="panel" :disabled="busy || !['persistent', 'memory'].includes(mode)">
      <legend ref="historyHeading" tabindex="-1">{{ ui('Local sessions') }}</legend>
      <ul v-if="data.conversations.length" class="session-list">
        <li v-for="c in data.conversations" :key="c.id">
          <button type="button" :aria-current="c.id === historyId ? 'true' : undefined" @click="openHistory(c.id)">
            {{ c.conversation.title }}</button
          ><span> · {{ valueText(c.origin) }} · {{ c.conversation.turns.length }} {{ ui('turns') }}</span>
        </li>
      </ul>
      <p v-else class="fine">{{ ui('No saved conversations yet.') }}</p>
      <template v-for="c in data.conversations.filter(item => item.id === historyId)" :key="c.id">
        <p class="fine">
          {{
            ui(
              'History only. No active document, pending run or accepted proposal. Viewing or branching cannot apply edits.',
            )
          }}
        </p>
        <ol class="session-preview">
          <li v-for="t in c.conversation.turns" :key="t.id">
            <strong>{{ valueText(t.role) }}</strong>
            <p v-for="(part, index) in t.parts" :key="index">{{ part.type === 'text' ? part.text : '' }}</p>
          </li>
        </ol>
        <div class="button-row">
          <button
            type="button"
            class="btn-sm"
            :disabled="!!controller.runtime?.activeRunId || controller.edits.applying"
            @click="act(() => repository.branch(c.id), ui('Branched readable history without executable state.'))"
          >
            <AppIcon name="branch" :size="14" />{{ ui('Branch history') }}
          </button>
          <button
            type="button"
            class="btn-sm btn-danger"
            :disabled="!backup"
            @click="requestDeleteHistory(c.id, c.conversation.title)"
          >
            <AppIcon name="trash" :size="14" />{{ ui('Delete selected history after backup') }}
          </button>
        </div>
      </template>
    </fieldset>
    <section v-show="section === 'Backups'" class="panel">
      <h3 class="panel-title">{{ ui('Backups') }}</h3>
      <div class="panel-body">
        <div class="capacity">
          <label for="workspace-capacity">
            {{ ui('Workspace capacity · {0}% used', repository.capacity.percent) }}
          </label>
          <progress id="workspace-capacity" max="100" :value="repository.capacity.percent" />
          <p class="fine">
            {{
              ui(
                '{0} of {1} chats. Capacity also depends on total text and record count.',
                repository.capacity.rows,
                repository.capacity.maxRows,
              )
            }}
          </p>
        </div>
        <button
          v-if="controller.chatView?.conversation.turns.length"
          type="button"
          @click="downloadChat(controller.chatView.conversation, valueText)"
        >
          <AppIcon name="download" :size="15" />{{ ui('Download current chat') }}
        </button>
        <p class="fine">{{ ui('Backups exclude saved API keys but may include private conversation text.') }}</p>
        <div class="button-row">
          <button type="button" :disabled="busy || mode === 'opening'" @click="exportData">
            <AppIcon name="download" :size="15" />{{ ui('Export workspace backup') }}
          </button>
        </div>
        <label
          >{{ ui('Import workspace backup') }}
          <input
            type="file"
            accept="application/json,.json"
            :disabled="
              busy ||
              !!controller.runtime?.activeRunId ||
              controller.edits.applying ||
              !['persistent', 'memory'].includes(mode)
            "
            @change="importData"
        /></label>
        <p class="fine">
          {{
            ui(
              'Choose a backup from this version (up to 2 MiB). Import merges records and rejects duplicates. Only an empty workspace adopts imported preferences. Saved history cannot run tools or apply edits.',
            )
          }}
        </p>
      </div>
    </section>
    <ConfirmDialog
      :open="!!deletion"
      :title="ui('Delete conversation?')"
      :description="
        ui(
          'Delete {0} from this browser? Keep the exported backup if you need to restore its text. This does not delete provider-side records.',
          deletion?.title ?? '',
        )
      "
      :confirm="ui('Delete conversation')"
      :busy="busy"
      :error="statusText(deleteError)"
      @cancel="deletion = null"
      @confirm="deleteHistory"
    />
    <p role="status" aria-live="polite" :class="message ? 'settings-toast' : 'sr-only'">{{ statusText(message) }}</p>
  </section>
</template>

<script setup lang="ts">
import { agentCeilings, emptyWorkspace, limits, type Settings } from '@word-gpt-plus/core'
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, shallowRef, toRaw, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import type { ConversationController } from './conversation-controller.ts'
import type { StorageMode, WorkspaceRepository } from './data/repository.ts'
import { downloadChat, downloadText } from './downloads.ts'
import { reviewMessages } from './locales/review.ts'
import { taskName } from './locales/tasks.ts'
import { useUiLanguage } from './ui-language.ts'

const { language, ui, statusText, valueText } = useUiLanguage()

const RecipeLibrary = defineAsyncComponent(() => import('./RecipeLibrary.vue'))
const { repository, controller } = defineProps<{
  repository: WorkspaceRepository
  controller: ConversationController
}>()
const sections = ['General', 'Tasks', 'History', 'Backups'] as const
const section = ref<(typeof sections)[number]>('General')
const historyHeading = ref<HTMLElement>()
async function showHistory(): Promise<void> {
  section.value = 'History'
  await nextTick()
  historyHeading.value?.focus()
}
defineExpose({ showHistory })
const tasksVisited = ref(false)
watch(section, value => {
  if (value === 'Tasks') tasksVisited.value = true
})
const data = shallowRef(emptyWorkspace())
const recipes = shallowRef(repository.recipes)
const settings = ref<Settings>(structuredClone(data.value.settings))
const validStepLimit = computed(() => {
  const value = settings.value.maxIterations
  return Number.isInteger(value) && value >= 1 && value <= agentCeilings.steps
})
const reviewText = computed(() => reviewMessages(language.value))
const mode = ref<StorageMode>('opening')
const failure = ref<WorkspaceRepository['failure']>(null)
const storageMessages = {
  unavailable: 'Local storage is unavailable. Allow storage for this site, then reload the pane.',
  conflict: 'Save conflict. Another pane saved changes first. Export your work before reloading to see its changes.',
  invalid_data:
    'This build cannot read the saved workspace. Open it with the version that saved it or a newer build. Your data is intact.',
  quota: 'Local storage is full. Download your work before closing the pane and free up space on this device.',
  write_failed: 'Could not save your changes. Export your work before reloading the pane.',
} satisfies Record<NonNullable<WorkspaceRepository['failure']>, string>
const busy = ref(false)
const message = ref('')
const historyId = ref('')
const backup = ref(false)
const deletion = ref<{ id: string; title: string } | null>(null)
const deleteError = ref('')
function requestDeleteHistory(id: string, title: string): void {
  deleteError.value = ''
  deletion.value = { id, title }
}
async function deleteHistory(): Promise<void> {
  if (busy.value || !deletion.value) return
  busy.value = true
  deleteError.value = ''
  try {
    await repository.deleteConversation(deletion.value.id)
    deletion.value = null
    message.value = 'Conversation deleted from this workspace.'
  } catch {
    deleteError.value = 'Failed to delete. Check storage status and export a fresh backup before trying again.'
  } finally {
    refresh()
    busy.value = false
  }
}
let disposed = false
let previousSettings: Settings | null = null
function refresh(): void {
  data.value = repository.data
  recipes.value = repository.recipes
  const savedSettings = repository.settings
  if (JSON.stringify(previousSettings) !== JSON.stringify(savedSettings)) {
    const next = structuredClone(savedSettings)
    if (previousSettings) {
      // A task/default commit may settle while the user edits another field.
      // Keep local draft fields until their explicit Save; adopt untouched fields.
      for (const key of Object.keys(next) as (keyof Settings)[])
        if (JSON.stringify(settings.value[key]) !== JSON.stringify(previousSettings[key]))
          Reflect.set(next, key, structuredClone(toRaw(settings.value[key])))
    }
    next.maxIterations = Math.min(next.maxIterations, agentCeilings.steps)
    settings.value = next
    previousSettings = structuredClone(savedSettings)
  }
  mode.value = repository.mode
  failure.value = repository.failure
  backup.value = repository.hasCurrentBackup
  if (!data.value.conversations.some(c => c.id === historyId.value))
    historyId.value = repository.session?.conversationId ?? ''
}
function savePreferences(): Promise<void> {
  const draft = structuredClone(toRaw(settings.value))
  if (!validStepLimit.value) throw new Error('invalid_step_limit')
  const patch: Partial<Settings> = {}
  for (const key of Object.keys(draft) as (keyof Settings)[])
    if (!previousSettings || JSON.stringify(draft[key]) !== JSON.stringify(previousSettings[key]))
      Reflect.set(patch, key, draft[key])
  return repository.patchPreferences(patch)
}
async function act(
  work: () => Promise<void>,
  success: string,
  failureMessage = 'The action did not complete. Existing saved data is unchanged. Check storage status or the file format and retry.',
): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await work()
    if (!disposed) message.value = success
  } catch {
    if (!disposed) message.value = failureMessage
  } finally {
    if (!disposed) {
      refresh()
      busy.value = false
    }
  }
}
async function exportData(): Promise<void> {
  try {
    downloadText(await controller.exportWorkspace(), 'word-gpt-plus-backup.json')
  } catch {
    message.value = 'Could not create the backup. Your saved data is unchanged.'
    return
  }
  repository.acknowledgeExport()
  refresh()
  message.value =
    'Backup download requested. Verify the file before deleting anything. Backups exclude saved API keys but may include private text.'
}
async function importData(event: Event): Promise<void> {
  const element = event.target as HTMLInputElement
  const file = element.files?.[0]
  if (!file) return
  await act(
    async () => {
      if (file.size > limits.jsonBytes) throw new Error('file_too_large')
      await controller.importWorkspace(await file.text())
    },
    'Workspace imported. Enter any required API keys in Connection.',
    'Import failed. Check storage, the 2 MiB limit and duplicate records. Only backups from this version are supported.',
  )
  element.value = ''
}
function useMemoryOnly(): void {
  repository.useMemoryOnly()
  refresh()
}
function openHistory(id: string): void {
  historyId.value = id
}
refresh()
const unsubscribe = repository.subscribe(() => refresh())
// The toast is presentation only; the status text remains in the live region until it is dismissed.
let toastTimer: ReturnType<typeof setTimeout> | undefined
watch(message, value => {
  clearTimeout(toastTimer)
  if (value) toastTimer = setTimeout(() => (message.value = ''), 6000)
})
onUnmounted(() => {
  disposed = true
  clearTimeout(toastTimer)
  unsubscribe()
})
</script>
