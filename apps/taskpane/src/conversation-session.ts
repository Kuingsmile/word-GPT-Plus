import { ContextFailure, ConversationRuntime, type ConversationTransport } from '@word-gpt-plus/core'
import type { DeepReadonly } from 'vue'

import { ConversationSaves, type SaveState } from './data/conversation-saves.ts'
import type { WorkspaceRepository } from './data/repository.ts'
import { newId } from './document-pipeline.ts'

/** Single owner for transcript checkpoints, streaming snapshots and model continuity. */
export class ConversationSession {
  private chatSnapshot: ConversationRuntime['view'] | null = null
  get chatView(): DeepReadonly<ConversationRuntime['view']> | null {
    return this.chatSnapshot
  }
  private initializingConversation = false
  runtime: ConversationRuntime | null = null
  transport: ConversationTransport | null = null

  private saves!: ConversationSaves
  saveState: SaveState = 'idle'
  sessionVersion = 0
  private progressTimer: ReturnType<typeof setTimeout> | undefined

  private disposed = false
  private shareHistory = false
  get includeOtherHistory() {
    return this.shareHistory
  }
  set includeOtherHistory(include: boolean) {
    this.runtime?.setIncludeOtherHistory(include)
    this.shareHistory = include
  }
  get otherHistory() {
    const view = this.chatSnapshot
    const origin = this.transport?.providerOrigin
    if (!view || !origin) return false
    if (view.outcomes.some(o => o.outcome === 'completed' && (!o.profileId || o.providerOrigin !== origin))) return true
    const known = new Set(view.outcomes.flatMap(o => [o.assistantTurnId, o.requestTurnId]))
    return view.conversation.turns.some(
      t => t.role !== 'tool' && !known.has(t.id) && t.parts.some(p => p.type === 'text' && p.text),
    )
  }
  readonly cancellations: { runId: string; stoppedAt: string | null; settledAt: string }[] = []

  constructor(private readonly repository: WorkspaceRepository) {}
  connect() {
    this.saves = new ConversationSaves(
      this.repository,
      () => this.runtime,
      state => {
        this.saveState = state
      },
    )
  }
  setTransport(transport: ConversationTransport | null) {
    if (this.transport !== transport) this.shareHistory = false
    this.transport = transport
    this.runtime?.setTransport(transport)
  }
  get initializing() {
    return this.initializingConversation
  }
  get unsaved() {
    return this.saves.hasPending
  }
  open() {
    if (!this.initializing) {
      this.sessionVersion++
      this.saveState = 'idle'
    }
    this.shareHistory = false
    this.runtime?.stop()
    this.saves.stage()
    const stored = this.repository.data.conversations.find(c => c.id === this.repository.session?.conversationId)
    const record = stored && (this.saves.latest(stored.id) ?? stored)

    if (!record) {
      this.runtime = null
      this.chatSnapshot = null
      return
    }
    if (this.runtime) this.runtime.open(record)
    else
      this.runtime = new ConversationRuntime(record, {
        clock: () => new Date().toISOString(),
        id: newId,
        cancellation: () => new AbortController(),
        changed: progress => this.runtimeChanged(progress),
        settled: timing => {
          this.cancellations.push(timing)
          if (this.cancellations.length > 32) this.cancellations.shift()
        },
      })
    this.runtime.setTransport(this.transport)
    this.chatSnapshot = this.runtime.view
  }
  private runtimeChanged(progress = false): void {
    if (progress) {
      this.progressTimer ??= setTimeout(() => this.publishProgress(), 32)
      return
    }
    clearTimeout(this.progressTimer)
    this.progressTimer = undefined
    if (this.runtime && !this.disposed) {
      this.chatSnapshot = this.runtime.view
      this.saves.schedule()
    }
  }
  private publishProgress(): void {
    this.progressTimer = undefined
    if (this.disposed) return
    const previous = this.chatSnapshot
    const update = this.runtime?.streamUpdate
    if (
      !previous ||
      !update ||
      previous.activeRunId !== update.runId ||
      previous.conversation.turns.at(-1)?.id !== update.turn.id
    ) {
      this.runtimeChanged()
      return
    }
    const turns = previous.conversation.turns.slice()
    turns[turns.length - 1] = update.turn
    this.chatSnapshot = { ...previous, conversation: { ...previous.conversation, turns, updatedAt: update.updatedAt } }
    this.saves.schedule()
  }
  async flush(): Promise<void> {
    if (this.progressTimer) this.runtimeChanged()
    await this.saves.flush()
  }
  async exportWorkspace(): Promise<string> {
    await this.flush()
    return this.saves.exportData()
  }

  async prepare(): Promise<void> {
    if (this.runtime) return
    if (this.initializingConversation) throw new Error('run_active')
    const transport = this.transport
    this.initializingConversation = true
    try {
      await this.repository.newChat()
      if (this.disposed || transport !== this.transport) throw new ContextFailure('cancelled')
    } finally {
      this.initializingConversation = false
    }
  }

  async requireSaved() {
    await this.flush()
    if (this.saves.hasPending) throw new Error('storage_commit_failed')
  }
  async rename(id: string, title: string): Promise<void> {
    if (!title.trim()) throw new Error('invalid_title')
    if (this.runtime?.conversationId === id) {
      this.runtime.rename(title)
      await this.flush()
      if (this.saves.hasPending) throw new Error('storage_commit_failed')
    } else await this.repository.renameConversation(id, title)
  }

  dispose() {
    this.disposed = true
    this.runtime?.stop()
    this.saves.dispose()
    clearTimeout(this.progressTimer)
  }
}
