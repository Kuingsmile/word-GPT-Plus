<template>
  <div class="app" :data-view="panel" @paste.capture="checkPaste" @input.capture="pasteRoom = null">
    <a class="skip-link" href="#workspace-content">{{ ui('Skip to workspace') }}</a>
    <header class="topbar">
      <h1 class="brand">
        <button
          v-if="panel === 'chat'"
          class="brand-home"
          type="button"
          :aria-expanded="showDetails"
          aria-haspopup="dialog"
          :aria-label="product.name + ' · ' + ui(heading)"
          :title="ui(heading)"
          @click="toggleDetails"
        >
          <span class="brand-name">{{ product.name }}</span>
          <span class="host-dot" :data-tone="tone" aria-hidden="true" />
          <AppIcon name="chevronDown" :size="14" />
        </button>
        <button v-else type="button" class="brand-home" :aria-label="ui('Back to conversation')" @click="show('chat')">
          <AppIcon name="back" :size="18" /><span class="brand-name">{{ ui('Conversation') }}</span>
        </button>
      </h1>
      <nav class="topnav" :aria-label="ui('Workspace')">
        <button
          ref="historyButton"
          type="button"
          class="icon-button"
          :aria-label="ui('Chat history')"
          :title="ui('Chat history')"
          :aria-expanded="historyOpen"
          aria-controls="history-drawer"
          @click="toggleHistory"
        >
          <AppIcon name="history" />
        </button>
        <button
          type="button"
          class="icon-button"
          :aria-label="ui('New chat')"
          :title="ui('New chat')"
          :disabled="!['persistent', 'memory'].includes(repository.mode) || conversation.edits.applying"
          @click="newChat"
        >
          <AppIcon name="compose" />
        </button>
        <span class="topnav-divider" aria-hidden="true" />
        <button
          type="button"
          class="icon-button"
          :aria-label="ui('Connection')"
          :title="ui('Connection')"
          :aria-pressed="panel === 'connection'"
          @click="show('connection')"
        >
          <AppIcon name="plug" />
        </button>
        <button
          type="button"
          class="icon-button"
          :aria-label="ui('Preferences')"
          :title="ui('Preferences')"
          :aria-pressed="panel === 'preferences'"
          @click="show('preferences')"
        >
          <AppIcon name="sliders" />
        </button>
      </nav>
    </header>
    <aside v-if="pasteRoom !== null" class="notice notice-warning pane-failure" data-testid="paste-warning">
      <p class="notice-body" role="alert">
        {{ ui('Nothing was pasted. This field has room for {0} more characters. Try a smaller section.', pasteRoom) }}
      </p>
      <button
        type="button"
        class="icon-button icon-button-sm"
        :aria-label="ui('Dismiss paste warning')"
        @click="pasteRoom = null"
      >
        <AppIcon name="close" :size="14" />
      </button>
    </aside>
    <aside v-if="paneFailure" class="notice notice-warning pane-failure">
      <div class="notice-body">
        <p role="alert">
          {{
            ui(paneFailure === 'assets' ? 'An app file is unavailable.' : 'Part of the pane could not be displayed.')
          }}
          {{ ui('Save drafts and unsent text before reloading.') }}
        </p>
        <div class="button-row">
          <button v-if="panel !== 'chat'" type="button" class="btn-sm" @click="show('chat')">
            {{ ui('Back to conversation') }}
          </button>
          <button type="button" class="btn-sm" :disabled="reloadBlocked" @click="reload">
            {{ ui('Reload pane') }}
          </button>
        </div>
      </div>
      <button type="button" class="icon-button icon-button-sm" :aria-label="ui('Dismiss')" @click="paneFailure = null">
        <AppIcon name="close" :size="14" />
      </button>
    </aside>

    <main id="workspace-content" class="workspace" tabindex="-1">
      <span class="sr-only" role="status">{{ ui(heading) }}</span>
      <WordStatus
        v-if="showDetails"
        :state="state"
        :heading="heading"
        :description="description"
        @retry="retry"
        @close="showDetails = false"
      />
      <button
        v-if="panel === 'chat' && showHostNotice"
        type="button"
        class="host-notice"
        :data-tone="tone"
        @click="toggleDetails"
      >
        <AppIcon name="info" :size="15" />{{ ui(heading) }}<AppIcon name="chevronRight" :size="14" />
      </button>
      <ChatWorkspace
        v-show="panel === 'chat'"
        :controller="conversation"
        :models="models"
        :visible="panel === 'chat'"
        @connection="show('connection')"
      />
      <div v-show="panel === 'preferences'" class="view">
        <DataWorkspace
          v-if="preferencesVisited"
          ref="preferences"
          :repository="repository"
          :controller="conversation"
          @vue:mounted="focusPreferences"
        >
          <section class="panel" aria-labelledby="display-title">
            <div class="panel-head">
              <h3 id="display-title">{{ ui('Display') }}</h3>
            </div>
            <div class="field-grid">
              <label
                >{{ ui('Display language')
                }}<select
                  :value="currentLanguage"
                  :aria-label="ui('Display language')"
                  @change="
                    changeDisplay({ language: ($event.target as HTMLSelectElement).value as Settings['language'] })
                  "
                >
                  <option value="en">{{ ui('English') }}</option>
                  <option value="zh-cn">简体中文</option>
                </select></label
              >
              <label
                >{{ ui('Appearance')
                }}<select
                  :value="theme"
                  :aria-label="ui('Appearance')"
                  @change="changeDisplay({ theme: ($event.target as HTMLSelectElement).value as Settings['theme'] })"
                >
                  <option value="system">{{ ui('System') }}</option>
                  <option value="light">{{ ui('Light') }}</option>
                  <option value="dark">{{ ui('Dark') }}</option>
                  <option value="contrast">{{ ui('High contrast') }}</option>
                </select></label
              >
            </div>
          </section>
        </DataWorkspace>
      </div>
      <div v-if="panel === 'connection'" class="view">
        <ModelConnection
          :repository="repository"
          :session="models"
          @vue:mounted="focus('model-title')"
          @done="show('chat')"
        />
      </div>
      <HistoryDrawer
        :open="historyOpen"
        :controller="conversation"
        @close="closeHistory"
        @open="openConversation"
        @manage="manageHistory"
      />
    </main>
  </div>
</template>

<script setup lang="ts">
import type { Settings } from '@word-gpt-plus/core'
import { product } from '@word-gpt-plus/core/metadata'
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'

import { paneFailure } from './app-recovery.ts'
import AppIcon from './AppIcon.vue'
import ChatWorkspace from './ChatWorkspace.vue'
import HistoryDrawer from './HistoryDrawer.vue'
import { uiText } from './locales/ui.ts'
import { useOfficeConnection } from './office-connection.ts'
import { useWorkspace } from './use-workspace.ts'

const DataWorkspace = defineAsyncComponent(() => import('./DataWorkspace.vue'))
const ModelConnection = defineAsyncComponent(() => import('./ModelConnection.vue'))
const WordStatus = defineAsyncComponent(() => import('./WordStatus.vue'))

type Panel = 'chat' | 'preferences' | 'connection'
const showDetails = ref(false)
const panel = ref<Panel>('chat')
const pasteRoom = ref<number | null>(null)
// Native maxlength silently drops the end of a paste. Keep both the original
// text and selection intact when the whole clipboard text would not fit.
function checkPaste(event: ClipboardEvent): void {
  pasteRoom.value = null
  const field = event.target
  if (
    !(field instanceof HTMLTextAreaElement) ||
    field.maxLength < 0 ||
    field.readOnly ||
    field.disabled ||
    !event.clipboardData
  )
    return
  const room = Math.max(0, field.maxLength - (field.value.length - field.selectionEnd + field.selectionStart))
  const text = event.clipboardData.getData('text/plain')
  if (text.length <= room || (text.length <= room * 2 && text.replace(/\r\n/g, '\n').length <= room)) return
  event.preventDefault()
  pasteRoom.value = room
}
watch(panel, () => {
  pasteRoom.value = null
})
const historyOpen = ref(false)
const historyButton = ref<HTMLButtonElement>()
const preferences = ref<InstanceType<typeof DataWorkspace>>()
const preferencesVisited = ref(false)
let pendingHistory = false
const { repository, conversation, models, currentLanguage, theme, changeDisplay } = useWorkspace()
const reloading = ref(false)
const hasWork = computed(
  () =>
    !!conversation.chatView?.activeRunId ||
    conversation.agentBusy ||
    conversation.edits.applying ||
    conversation.edits.reviewing,
)
const reloadBlocked = computed(
  () => reloading.value || hasWork.value || repository.mode === 'memory' || conversation.saveState === 'unsaved',
)
async function reload(): Promise<void> {
  if (reloadBlocked.value) return
  reloading.value = true
  try {
    await conversation.flush()
    if (!hasWork.value && conversation.saveState !== 'unsaved') window.location.reload()
  } finally {
    reloading.value = false
  }
}
const ui = (source: string, ...values: (string | number)[]) => uiText(currentLanguage.value, source, ...values)
const { state, heading, description, retry, documentContext } = useOfficeConnection()
watch(state, () => conversation.setDocumentPort(documentContext()), { flush: 'sync' })

const tone = computed(() => {
  const status = state.value.status
  if (status === 'ready')
    return ['read_only', 'protected'].includes(state.value.report?.access ?? '') ? 'warning' : 'success'
  if (status === 'idle' || status === 'waiting') return 'pending'
  if (status === 'development') return 'warning'
  return status === 'disposed' ? 'neutral' : 'danger'
})
const showHostNotice = computed(
  () =>
    ['missing_script', 'failed', 'unsupported_capability'].includes(state.value.status) ||
    (state.value.status === 'ready' && tone.value === 'warning'),
)
function focus(id: string): void {
  document.getElementById(id)?.focus()
}
function toggleDetails(): void {
  showDetails.value = !showDetails.value
  historyOpen.value = false
}
function focusPreferences(): void {
  if (panel.value !== 'preferences') return
  if (pendingHistory) {
    pendingHistory = false
    void preferences.value?.showHistory()
  } else focus('data-title')
}
function show(next: Panel): void {
  showDetails.value = false
  historyOpen.value = false
  if (next === 'preferences') preferencesVisited.value = true
  panel.value = next
  void nextTick(() => {
    if (panel.value !== next) return
    if (next === 'preferences') {
      if (preferences.value) focusPreferences()
    } else focus(next === 'chat' ? 'composer-message' : 'model-title')
  })
}
async function newChat(): Promise<void> {
  show('chat')
  try {
    await conversation.newChat()
    await nextTick()
    document.getElementById('composer-message')?.focus()
  } catch (error) {
    conversation.error(error)
  }
}
function toggleHistory(): void {
  showDetails.value = false
  historyOpen.value = !historyOpen.value
}
async function closeHistory(): Promise<void> {
  historyOpen.value = false
  await nextTick()
  historyButton.value?.focus()
}
async function openConversation(id: string): Promise<void> {
  historyOpen.value = false
  panel.value = 'chat'
  try {
    await conversation.reopen(id)
  } catch (error) {
    conversation.error(error)
  }
  // The drawer that held focus is gone; continue where a reader expects to type next.
  await nextTick()
  document.getElementById('composer-message')?.focus()
}
function manageHistory(): void {
  pendingHistory = true
  show('preferences')
}
</script>
