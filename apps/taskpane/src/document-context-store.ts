import type { SelectionSummary } from '@word-gpt-plus/core'

import type { PaneWordPort } from './document-pipeline.ts'

export class DocumentContextStore {
  port: PaneWordPort | null = null
  includeDocument = true
  selection: SelectionSummary | null = null
  private unsubscribe?: () => void

  get attachment() {
    return this.includeDocument ? this.port : null
  }
  setPort(port: PaneWordPort | null) {
    if (this.port === port) return
    this.unsubscribe?.()
    this.selection = null
    this.port?.dispose()
    this.port = port
    this.unsubscribe = port?.watchSelection?.(selection => {
      if (port === this.port) this.selection = selection.characters ? selection : null
    })
  }
}
