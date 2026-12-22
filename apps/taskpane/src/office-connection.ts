import { OfficeBootstrap, selectBootstrapMode } from '@word-gpt-plus/office/bootstrap'
import { createProductionEnvironment } from '@word-gpt-plus/office/production'
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'

export function useOfficeConnection() {
  const bootstrap = new OfficeBootstrap(
    createProductionEnvironment(document),
    selectBootstrapMode(import.meta.env.DEV, import.meta.env.VITE_WORD_GPT_HOST_MODE),
  )
  const state = shallowRef(bootstrap.getSnapshot())
  const unsubscribe = bootstrap.subscribe(value => {
    state.value = value
  })
  const dispose = (event: PageTransitionEvent) => {
    if (!event.persisted) bootstrap.dispose()
  }
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) retry()
  }
  const retry = () => {
    void bootstrap.start()
  }
  onMounted(() => {
    window.addEventListener('pagehide', dispose)
    window.addEventListener('pageshow', restore)
    retry()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', dispose)
    window.removeEventListener('pageshow', restore)
    unsubscribe()
    bootstrap.dispose()
  })
  const heading = computed(() => {
    if (state.value.status === 'ready')
      return state.value.report?.access === 'read_only'
        ? 'Word connected · read-only'
        : state.value.report?.access === 'protected'
          ? 'Word connected · protected document'
          : 'Word connection ready'
    return {
      idle: 'Preparing the Word connection',
      waiting: 'Connecting to Word',
      missing_script: 'Office.js could not load',
      failed: 'Word connection needs attention',
      unsupported_host: 'Open this add-in in supported Word',
      unsupported_capability: 'Required Word APIs are unavailable',
      development: 'Development browser mode',
      disposed: 'Word connection closed',
    }[state.value.status]
  })
  const description = computed(() => {
    if (state.value.status === 'waiting')
      return state.value.phase === 'script'
        ? 'The workspace is ready. Loading Office.js from Microsoft…'
        : state.value.phase === 'host'
          ? 'Office.js loaded. Waiting for Word…'
          : 'Checking API availability and document access. Document text is not read.'
    if (state.value.status === 'missing_script')
      return 'Check your connection and access to the Microsoft Office.js CDN, then retry. A blocked script cannot connect this pane to Word.'
    if (state.value.status === 'unsupported_host')
      return 'Use current Microsoft 365 Word on Windows, Mac, or the web. A normal browser or another Office app cannot provide a Word connection.'
    if (state.value.status === 'unsupported_capability')
      return 'Update Word and try again. This add-in needs WordApi 1.3 and the features listed below.'
    if (state.value.status === 'development')
      return 'Browser development mode is active. Open the add-in in Word to read or edit a document.'
    if (state.value.status === 'ready')
      return state.value.report?.access === 'read_only'
        ? 'You can read this document and download drafts. To apply edits, open a document you can edit.'
        : state.value.report?.access === 'protected'
          ? 'Word protects this document from changes. You can still work on a draft and download it.'
          : 'Use Add context to choose what to share. Word GPT Plus checks document protection and asks before editing by default.'
    if (state.value.code === 'timeout')
      return 'Word is taking longer than expected. Check your connection and try again, or reload this pane. No document action was repeated.'
    if (state.value.code === 'permission_denied')
      return 'Word denied access. Check your document permissions or contact your administrator.'
    if (state.value.code === 'invalid_configuration')
      return 'This Word connection is misconfigured. Browser simulation is available only in development mode.'
    if (state.value.code === 'stale_session')
      return 'The Office session changed. Reload the task pane to create a fresh connection.'
    return 'Reconnect or reload the task pane. If the problem continues, check the setup guide and connection details below.'
  })
  return { state, heading, description, retry, documentContext: () => bootstrap.getDocumentContext() }
}
