<template>
  <dialog
    id="history-drawer"
    ref="drawer"
    class="history-drawer"
    aria-labelledby="history-title"
    @cancel.prevent="cancel"
    @click.self="onBackdrop"
  >
    <div class="drawer-head">
      <h2 id="history-title">{{ ui('Chat history') }}</h2>
      <button type="button" class="icon-button icon-button-sm" :aria-label="ui('Close')" @click="emit('close')">
        <AppIcon name="close" :size="16" />
      </button>
    </div>
    <label class="history-search">
      <AppIcon name="search" :size="16" />
      <input
        ref="search"
        v-model="query"
        type="search"
        maxlength="256"
        :aria-label="ui('Search chats')"
        :placeholder="ui('Search chats')"
        @keydown.esc="escapeSearch"
      />
    </label>
    <div class="drawer-body">
      <p v-if="!histories.length" class="fine drawer-section-label">
        {{ ui(query.trim() ? 'No matching conversations.' : 'No saved conversations yet.') }}
      </p>
      <ul v-else class="history-items" :aria-label="ui('Saved conversation')">
        <li v-for="history in histories" :key="history.id" :class="{ 'is-current': history.id === currentId }">
          <form v-if="editing === history.id" class="rename-chat" @submit.prevent="saveTitle">
            <input
              ref="titleFields"
              v-model="title"
              :aria-label="ui('Chat name')"
              maxlength="256"
              required
              :disabled="saving"
            />
            <button
              type="submit"
              :aria-label="ui('Save name')"
              class="icon-button icon-button-sm"
              :disabled="saving || !title.trim()"
            >
              <AppIcon name="check" :size="16" />
            </button>
            <button
              type="button"
              class="icon-button icon-button-sm"
              :aria-label="ui('Cancel')"
              :disabled="saving"
              @click="stopRename"
            >
              <AppIcon name="close" :size="16" />
            </button>
          </form>
          <template v-else>
            <button
              type="button"
              class="history-item"
              :data-conversation-id="history.id"
              :aria-current="history.id === currentId ? 'true' : undefined"
              @click="emit('open', history.id)"
            >
              <span class="history-title"
                ><strong v-if="controller.session.hasMessage(history.id)" class="unsent">{{ ui('Unsent') }} · </strong
                >{{ history.conversation.title }}</span
              >
              <span class="history-meta"
                >{{ date.format(new Date(history.conversation.updatedAt)) }} ·
                {{
                  history.conversation.turns.length === 1
                    ? ui('1 message')
                    : ui('{0} messages', history.conversation.turns.length)
                }}{{ history.origin !== 'local' ? ' · ' + valueText(history.origin) : '' }}</span
              >
            </button>
            <button
              class="icon-button icon-button-sm"
              type="button"
              :aria-label="ui('Rename {0}', history.conversation.title)"
              :title="ui('Rename chat')"
              :disabled="!!controller.runtime?.activeRunId && history.id === currentId"
              @click="rename(history.id, history.conversation.title)"
            >
              <AppIcon name="pencil" :size="15" />
            </button>
            <button
              class="icon-button icon-button-sm delete-chat"
              type="button"
              :aria-label="ui('Delete {0}', history.conversation.title)"
              :title="ui('Delete conversation')"
              :disabled="saving || !controller.canDelete(history.id)"
              @click="requestDelete(history.id, history.conversation.title)"
            >
              <AppIcon name="trash" :size="15" />
            </button>
          </template>
        </li>
      </ul>
      <p v-if="error" role="alert" class="notice notice-danger">
        {{ ui('Could not rename this chat. Check local storage.') }}
      </p>
    </div>
    <div class="drawer-foot">
      <button
        v-if="controller.chatView?.conversation.turns.length"
        type="button"
        class="btn-sm"
        @click="downloadChat(controller.chatView.conversation, valueText)"
      >
        <AppIcon name="download" :size="14" />{{ ui('Download current chat') }}
      </button>
      <button type="button" class="btn-sm" @click="emit('manage')">
        <AppIcon name="sliders" :size="14" />{{ ui('Manage saved history') }}
      </button>
    </div>
  </dialog>
  <ConfirmDialog
    :open="!!deleting"
    :title="ui('Delete conversation?')"
    :description="
      ui('Delete “{0}” and its edit history from this device? This cannot be undone.', deleting?.title ?? '')
    "
    :confirm="ui('Delete conversation')"
    :busy="saving"
    :error="deleteFailed ? ui('Could not delete this chat. Check local storage.') : undefined"
    @cancel="deleting = null"
    @confirm="removeChat"
    @focus-fallback="search?.focus()"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import type { ConversationController } from './conversation-controller.ts'
import { downloadChat } from './downloads.ts'
import { useUiLanguage } from './ui-language.ts'

const { ui, language, valueText } = useUiLanguage()
const { controller, open } = defineProps<{ controller: ConversationController; open: boolean }>()
const emit = defineEmits<{ close: []; open: [id: string]; manage: [] }>()
const drawer = ref<HTMLDialogElement>()
const search = ref<HTMLInputElement>()
const titleFields = ref<HTMLInputElement[]>()
const query = ref('')
const editing = ref('')
const title = ref('')
const error = ref(false)
const saving = ref(false)
const deleting = ref<{ id: string; title: string } | null>(null)
const deleteFailed = ref(false)
function requestDelete(id: string, title: string) {
  deleteFailed.value = false
  deleting.value = { id, title }
}
async function removeChat() {
  if (!deleting.value || saving.value) return
  saving.value = true
  try {
    await controller.deleteConversation(deleting.value.id)
    deleting.value = null
  } catch {
    deleteFailed.value = true
  } finally {
    saving.value = false
  }
}
const date = computed(
  () => new Intl.DateTimeFormat(language.value, { month: 'short', day: 'numeric', year: 'numeric' }),
)
const histories = computed(() => {
  if (!open) return []
  const term = query.value.trim().toLocaleLowerCase()
  return controller.repository.data.conversations
    .filter(entry => {
      if (!term || entry.conversation.title.toLocaleLowerCase().includes(term)) return true
      return entry.conversation.turns.some(turn =>
        turn.parts.some(part => part.type === 'text' && part.text.toLocaleLowerCase().includes(term)),
      )
    })
    .sort((a, b) => b.conversation.updatedAt.localeCompare(a.conversation.updatedAt))
})
const currentId = computed(() => controller.repository.activeConversationId)
watch(
  () => open,
  async visible => {
    if (!visible) {
      deleting.value = null
      drawer.value?.close()
      return
    }
    editing.value = query.value = ''
    error.value = false
    await nextTick()
    if (!open) return
    drawer.value?.showModal()
    search.value?.focus()
  },
)
function onBackdrop(event: MouseEvent) {
  if (drawer.value && event.clientX > drawer.value.getBoundingClientRect().right) emit('close')
}
function escapeSearch(event: KeyboardEvent): void {
  if (event.isComposing || !query.value) return
  event.preventDefault()
  event.stopPropagation()
  query.value = ''
}
function cancel(): void {
  if (saving.value) return
  if (editing.value) stopRename()
  else emit('close')
}
async function rename(id: string, previous: string) {
  error.value = false
  editing.value = id
  title.value = previous
  await nextTick()
  titleFields.value?.[0]?.select()
}
function stopRename() {
  editing.value = ''
  error.value = false
  search.value?.focus()
}
async function saveTitle() {
  if (!editing.value || !title.value.trim() || saving.value) return
  saving.value = true
  try {
    await controller.rename(editing.value, title.value)
    stopRename()
  } catch {
    error.value = true
  } finally {
    saving.value = false
  }
}
</script>
