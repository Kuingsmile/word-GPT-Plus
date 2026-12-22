import type { ConversationRuntime, StoredConversation } from '@word-gpt-plus/core'

import type { WorkspaceRepository } from './repository.ts'

export type SaveState = 'idle' | 'saving' | 'saved' | 'memory' | 'unsaved'

/** Latest checkpoint wins per conversation. A late write may only acknowledge the snapshot it actually saved. */
export class ConversationSaves {
  private pending = new Map<string, StoredConversation>()
  private timer?: ReturnType<typeof setTimeout>
  private writing?: Promise<void>
  private closed = false

  constructor(
    private readonly repository: WorkspaceRepository,
    private readonly current: () => ConversationRuntime | null,
    private readonly report: (state: SaveState) => void,
  ) {}

  schedule(): void {
    if (this.closed || this.timer || !this.current()?.needsCheckpoint) return
    this.timer = setTimeout(() => void this.flush(), 400)
  }

  stage(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    const record = this.current()?.takeCheckpoint()
    if (record) this.pending.set(record.id, record)
  }

  latest(id: string): StoredConversation | undefined {
    return this.pending.get(id)
  }
  exportData(): string {
    this.stage()
    return this.repository.exportData(this.pending)
  }

  get hasPending(): boolean {
    return this.pending.size > 0 || !!this.current()?.needsCheckpoint
  }

  async flush(): Promise<void> {
    if (this.closed) return
    this.stage()
    if (this.writing) return this.writing
    if (!this.pending.size) return
    this.writing = this.write()
    try {
      await this.writing
    } finally {
      this.writing = undefined
    }
  }

  private async write(): Promise<void> {
    this.report('saving')
    while (this.pending.size && !this.closed) {
      const [id, record] = this.pending.entries().next().value!
      if (!this.repository.data.conversations.some(c => c.id === id)) {
        this.pending.delete(id)
        continue
      }
      try {
        await this.repository.saveConversation(record)
      } catch {
        this.report('unsaved')
        return
      }
      if (this.pending.get(id) === record) this.pending.delete(id)
    }
    if (!this.closed) this.report(this.repository.mode === 'memory' ? 'memory' : 'saved')
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.closed = true
  }
}
