import type { Settings } from '@word-gpt-plus/core'
import { onMounted, onUnmounted, provide, ref, shallowReactive, watch } from 'vue'

import { ConversationController } from './conversation-controller.ts'
import { IndexedWorkspaceBackend } from './data/indexed-workspace.ts'
import { WorkspaceRepository } from './data/repository.ts'
import { ModelSession } from './model-session.ts'
import { uiLanguageKey } from './ui-language.ts'

export function useWorkspace() {
  const repository = shallowReactive(
    new WorkspaceRepository(
      new IndexedWorkspaceBackend(),
      () => new Date().toISOString(),
      () => `chat_${crypto.randomUUID().replaceAll('-', '')}`,
    ),
  )
  const conversation = ConversationController.create(repository)
  const models = shallowReactive(new ModelSession(repository, transport => conversation.setTransport(transport)))
  const currentLanguage = ref(repository.settings.language)
  const theme = ref(repository.settings.theme)
  provide(uiLanguageKey, currentLanguage)
  watch(
    () => repository.settings.language,
    value => {
      currentLanguage.value = value
    },
  )
  watch(
    () => repository.settings.theme,
    value => {
      theme.value = value
    },
  )
  watch(
    currentLanguage,
    language => {
      document.documentElement.lang = language === 'zh-cn' ? 'zh-CN' : 'en'
    },
    { immediate: true },
  )
  watch(
    theme,
    value => {
      document.documentElement.dataset.theme = value
    },
    { immediate: true },
  )
  async function changeDisplay(patch: Pick<Partial<Settings>, 'theme' | 'language'>) {
    if (patch.language) currentLanguage.value = patch.language
    if (patch.theme) theme.value = patch.theme
    if (!['persistent', 'memory'].includes(repository.mode)) return
    try {
      await repository.patchPreferences(patch)
    } catch (error) {
      conversation.error(error)
    }
  }

  function checkpoint(): void {
    if (document.visibilityState === 'hidden') void conversation.flush()
  }
  function leavePage(): void {
    conversation.stop()
    conversation.context.expire()
    conversation.edits.revokeAuthority()
    conversation.sources.clear()
    void conversation.flush()
  }
  onMounted(() => {
    models.start()
    void repository.open()
    document.addEventListener('visibilitychange', checkpoint)
    window.addEventListener('pagehide', leavePage)
  })
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', checkpoint)
    window.removeEventListener('pagehide', leavePage)
    conversation.dispose()
    models.dispose()
    repository.dispose()
  })
  return { repository, conversation, models, theme, currentLanguage, changeDisplay }
}
