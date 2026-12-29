import { ContextFailure, ConversationRuntime, type ConversationTransport } from '@word-gpt-plus/core'
import { type DeepReadonly, shallowReactive } from 'vue'

import { ConversationSaves, type SaveState } from './data/conversation-saves.ts'
import type { WorkspaceRepository } from './data/repository.ts'
import { newId } from './document-pipeline.ts'

/** Single owner for transcript checkpoints, streaming snapshots and model continuity. */
export class ConversationSession {
  private chatSnapshot: ConversationRuntime['view'] | null = null
  get chatView(): DeepReadonly<ConversationRuntime['view']> | null {
    return this.chatSnapshot
  }
  private readonly messages = shallowReactive(new Map<string, string>())
  get message() {
    return this.messages.get(this.runtime?.conversationId ?? '') ?? ''
  }
  setMessage(text: string) {
    const id = this.runtime?.conversationId ?? ''
    if (text) this.messages.set(id, text)
    else this.messages.delete(id)
  }
  hasMessage(id: string) {
    return this.messages.has(id)
  }
  prune(ids: ReadonlySet<string>) {
    for (const id of this.messages.keys()) if (id && !ids.has(id)) this.messages.delete(id)
  }

  private initializingConversation = false
  runtime: ConversationRuntime | null = null
  transport: ConversationTransport | null = null

  private saves!: ConversationSaves
  saveState: SaveState = 'idle'
  sessionVersion = 0
  private progressTimer: ReturnType<typeof setTimeout> | undefined

  private disposed = false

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
    this.runtime?.stop()
    this.saves.stage()
    const stored = this.repository.data.conversations.find(c => c.id === this.repository.activeConversationId)
    const record = stored && (this.saves.latest(stored.id) ?? stored)

    if (!record) {
      this.runtime?.setTransport(null)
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
      })
    if (this.initializing && this.messages.has('')) {
      this.setMessage(this.messages.get('')!)
      this.messages.delete('')
    }
    this.runtime.setTransport(this.transport)
    this.chatSnapshot = this.runtime.view
  }
  private runtimeChanged(progress = false): void {
    if (progress) {
      // Throttle Markdown parsing and layout to about ten frames per second.
      // A terminal event always flushes the complete turn immediately.
      this.progressTimer ??= setTimeout(() => this.publishProgress(), 96)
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
