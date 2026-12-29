import type { PaneWordPort } from './document-pipeline.ts'

export class DocumentContextStore {
  port: PaneWordPort | null = null
  includeDocument = true

  get attachment() {
    return this.includeDocument ? this.port : null
  }
  setPort(port: PaneWordPort | null) {
    if (this.port === port) return
    this.port?.dispose()
    this.port = port
  }
}
