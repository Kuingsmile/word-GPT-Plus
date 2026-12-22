import { OfficeFailure } from './errors.ts'

export const officeScriptUrl = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js'
const scriptId = 'word-gpt-office-js'
/** Fixed production CDN only. App-owned failed scripts can be retried; no trust-store change. */
export function loadOfficeScript(doc: Document, isAvailable: () => boolean, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new OfficeFailure('cancelled'))
  if (isAvailable()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const existing = doc.getElementById(scriptId)
    if (
      existing &&
      (!(existing instanceof HTMLScriptElement) ||
        existing.src !== officeScriptUrl ||
        existing.dataset.wordGptOwner !== 'bootstrap')
    ) {
      reject(new OfficeFailure('invalid_configuration'))
      return
    }
    if (existing instanceof HTMLScriptElement && existing.dataset.wordGptStatus === 'failed') existing.remove()
    const script = (doc.getElementById(scriptId) as HTMLScriptElement | null) ?? doc.createElement('script')
    script.id = scriptId
    script.async = true
    script.src = officeScriptUrl
    script.dataset.wordGptOwner = 'bootstrap'
    const cleanup = () => {
      script.removeEventListener('load', loaded)
      script.removeEventListener('error', failed)
      signal.removeEventListener('abort', aborted)
    }
    const loaded = () => {
      cleanup()
      script.dataset.wordGptStatus = 'loaded'
      if (isAvailable()) resolve()
      else reject(new OfficeFailure('script_missing'))
    }
    const failed = () => {
      cleanup()
      script.dataset.wordGptStatus = 'failed'
      reject(new OfficeFailure('script_failed'))
    }
    const aborted = () => {
      cleanup()
      reject(new OfficeFailure('cancelled'))
    }
    script.addEventListener('load', loaded, { once: true })
    script.addEventListener('error', failed, { once: true })
    signal.addEventListener('abort', aborted, { once: true })
    if (script.dataset.wordGptStatus === 'loaded') {
      loaded()
      return
    }
    if (!script.isConnected) doc.head.append(script)
  })
}
