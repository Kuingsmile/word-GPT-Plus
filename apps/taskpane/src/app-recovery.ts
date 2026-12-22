import { type App, ref } from 'vue'

export const paneFailure = ref<'assets' | 'render' | null>(null)
// Lazy imports can outlive a deployment. Never reload automatically or log component state and payloads.
export function installRecovery(app: App): void {
  const unavailable = () => {
    paneFailure.value = 'assets'
  }
  window.addEventListener('vite:preloadError', unavailable)
  app.onUnmount(() => window.removeEventListener('vite:preloadError', unavailable))
  app.config.errorHandler = () => {
    if (paneFailure.value === 'assets') return
    paneFailure.value = 'render'
    console.error('Word GPT Plus could not display part of the pane.')
  }
}
