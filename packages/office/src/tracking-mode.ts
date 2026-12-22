import { ExecutionFailure, type TrackingReport } from '@word-gpt-plus/core'

type TrackingContext = Pick<Word.RequestContext, 'document' | 'sync'>

/** One document, one approved operation. Only change Off to TrackAll and
 * restore it while the document still has the exact mode that was set.
 */
export class TrackingModeSession {
  private state?: TrackingReport
  private attempted = false
  private started = false
  get active() {
    return this.started
  }
  get report(): TrackingReport | undefined {
    return this.state && { ...this.state }
  }

  observe(mode: Word.Document['changeTrackingMode']): void {
    if (!['Off', 'TrackAll', 'TrackMineOnly'].includes(mode)) throw new ExecutionFailure('unsupported')
    this.state ??= { original: mode, cleanup: 'pending' }
    const expected = this.started && this.state.original === 'Off' ? 'TrackAll' : this.state.original
    if (mode !== expected) throw new ExecutionFailure('tracking_conflict')
  }
  /** The executor journals dispatch and verifies the document before calling this. */
  async begin(context: TrackingContext): Promise<void> {
    if (!this.state || this.state.cleanup !== 'pending' || this.attempted || this.started)
      throw new ExecutionFailure('unsupported')
    if (this.state.original === 'Off') {
      this.attempted = true
      context.document.changeTrackingMode = 'TrackAll'
      try {
        await context.sync()
      } catch {
        throw new ExecutionFailure('sync_failed')
      }
    }
    this.started = true
  }
  failed(): void {
    if (this.state) this.state.cleanup = 'failed'
    this.started = false
  }

  async restore(context: TrackingContext, identity: () => void, writable: () => boolean): Promise<void> {
    if (!this.state || this.state.cleanup !== 'pending') return
    const { document } = context
    document.load('changeTrackingMode,protectionType')
    await context.sync()
    identity()
    const expected = this.attempted ? 'TrackAll' : this.state.original
    if (document.changeTrackingMode !== expected) this.state.cleanup = 'external_change'
    else if (!this.attempted) this.state.cleanup = 'unchanged'
    else {
      if (!writable() || document.protectionType !== 'NoProtection') throw new ExecutionFailure('permission_denied')
      document.changeTrackingMode = this.state.original
      await context.sync()
      document.load('changeTrackingMode')
      await context.sync()
      identity()
      this.state.cleanup = document.changeTrackingMode === this.state.original ? 'restored' : 'external_change'
    }
    this.started = false
  }
}
