import {
  ContextFailure,
  type ContextScope,
  type EvidenceSource,
  type InvalidationReason,
  type StructuralSnapshot,
} from '@word-gpt-plus/core'

import type { ConversationController } from './conversation-controller.ts'
import type { PaneWordPort } from './edit-review.ts'

type Owner = Pick<ConversationController, 'runtime' | 'agent' | 'agentBusy' | 'edits' | 'sources' | 'message'>

export class DocumentContextStore {
  port: PaneWordPort | null = null
  scope: ContextScope | null = null
  snapshot: StructuralSnapshot | null = null
  preview: Pick<StructuralSnapshot, 'version' | 'story'> | null = null
  private unwatch: (() => void) | undefined
  private internalChange = false
  constructor(private readonly owner: Owner) {}
  get previewed() {
    return !!this.preview && this.preview.version === this.snapshot?.version
  }
  get scopes() {
    return this.port?.supportedScopes ?? []
  }
  private clear() {
    this.preview = null
    this.snapshot = null
  }
  private invalidated(reason?: InvalidationReason) {
    const { agent, edits, runtime } = this.owner
    if (this.internalChange) return
    if (reason === 'selection' && (agent.navigating || edits.applying || this.scope?.mode !== 'selection')) return
    if (this.snapshot || edits.organizationSnapshot || edits.proposalView?.status === 'proposed')
      this.owner.message = 'Document or selection context changed. Read it again with a new explicit request.'
    this.clear()
    edits.invalidate()
    agent.invalidate()
    runtime?.invalidateDocumentContext()
  }
  /** Our own writes and scope changes retire the live witnesses, not provider tool continuity. */
  expire() {
    this.clear()
    this.internalChange = true
    try {
      this.port?.invalidate()
    } finally {
      this.internalChange = false
    }
    this.owner.agent.clearEvidence()
  }
  afterEdit() {
    this.expire()
    this.owner.edits.invalidate()
    if (!this.owner.agentBusy) this.owner.runtime?.invalidateDocumentContext()
  }
  setPort(port: PaneWordPort | null) {
    if (port === this.port) return
    const { sources, agent, edits, runtime } = this.owner
    if (sources.selected.length) sources.revoke()
    agent.reset()
    this.unwatch?.()
    this.expire()
    this.port = port
    edits.setPort(port)
    runtime?.invalidateDocumentContext()
    this.unwatch = port?.subscribeInvalidation(reason => this.invalidated(reason))
  }
  setScope(scope: ContextScope | null) {
    if (JSON.stringify(scope) === JSON.stringify(this.scope)) return
    this.owner.agent.reset()
    this.owner.edits.invalidate()
    this.scope = scope
    this.expire()
    this.owner.runtime?.invalidateDocumentContext()
  }
  observe(snapshot: StructuralSnapshot) {
    this.snapshot = snapshot
    this.preview = null
  }
  stale() {
    this.clear()
    this.owner.message = 'Word text changed. Preview it again before sharing.'
  }
  async previewContext(query: string) {
    const { port, scope } = this
    const { edits, runtime, agentBusy } = this.owner
    if (!port || !scope || !port.supportedScopes.includes(scope.mode)) throw new ContextFailure('context_unavailable')
    if (agentBusy || edits.applying || edits.reviewing || runtime?.activeRunId) throw new Error('run_active')
    this.expire()
    edits.invalidate()
    runtime?.invalidateDocumentContext()
    this.owner.message = ''
    await edits.prepare(async signal => {
      const snapshot = await port.read(scope, query, signal)
      if (!snapshot.blocks.some(b => b.text.trim() || b.objects.length)) throw new ContextFailure('context_empty')
      await port.assertFresh(snapshot, signal)
      if (signal.aborted || port !== this.port || scope !== this.scope) throw new ContextFailure('cancelled')
      this.snapshot = snapshot
      this.preview = { version: snapshot.version, story: snapshot.story }
    })
  }
  async navigate(source: EvidenceSource) {
    if (!this.port || !('target' in source)) throw new ContextFailure('context_unavailable')
    try {
      await this.port.navigate(source, new AbortController().signal)
    } catch (error) {
      if (!(error instanceof ContextFailure) || error.code !== 'context_stale') throw error
      this.owner.message = 'The source or its layout changed. Read the document again.'
      this.clear()
      return
    }
    this.owner.message = 'Source range selected in Word. This did not edit the document.'
  }
  dispose() {
    this.unwatch?.()
    this.port?.invalidate()
    this.port = null
  }
}
