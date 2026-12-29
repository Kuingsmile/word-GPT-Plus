import type { SelectionSummary } from '@word-gpt-plus/core'

type Enqueue = <T>(read: () => Promise<T>) => Promise<T>

// Selection awareness stays independent from the heavy structural adapter. Never call
// select(), read the body or retain a range just to render a context pill.
export function watchSelection(enqueue: Enqueue, listener: (selection: SelectionSummary) => void) {
  const host = Office.context.document
  const event = Office.EventType?.DocumentSelectionChanged
  let stopped = false
  let registered = false
  let pending = false
  let reading = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function refresh() {
    timer = undefined
    if (stopped) return
    reading = true
    pending = false
    try {
      const text = await enqueue(async () => {
        if (stopped) return ''
        return Word.run(async context => {
          const selected = context.document.getSelection()
          selected.load('text')
          await context.sync()
          return selected.text
        })
      })
      if (!stopped && !pending) {
        let characters = 0
        let snippet = ''
        for (const character of text) {
          if (characters++ < 100) snippet += character
        }
        listener({ characters, snippet: snippet.replace(/\s+/g, ' ').trim() })
      }
    } catch {
      if (!stopped) listener({ characters: 0, snippet: '' })
    } finally {
      reading = false
      if (pending) schedule()
    }
  }
  function schedule() {
    if (stopped) return
    pending = true
    if (!timer && !reading) timer = setTimeout(() => void refresh(), 150)
  }
  function detach() {
    if (!registered) return
    registered = false
    try {
      host.removeHandlerAsync(event, { handler: schedule }, () => {})
    } catch {
      // The document can close while the pane unmounts.
    }
  }
  if (event && typeof host.addHandlerAsync === 'function') {
    try {
      host.addHandlerAsync(event, schedule, result => {
        if (result.status !== Office.AsyncResultStatus.Succeeded) return
        registered = true
        if (stopped) detach()
        else schedule()
      })
    } catch {
      // Unsupported hosts still resolve the current selection on explicit sends.
    }
  }
  return () => {
    stopped = true
    clearTimeout(timer)
    detach()
  }
}
