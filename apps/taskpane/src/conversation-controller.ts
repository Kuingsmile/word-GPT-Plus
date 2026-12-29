import {
  ContextFailure,
  type ConversationTransport,
  ExecutionFailure,
  type LibraryRecipe,
  safeRuntimeCode,
} from '@word-gpt-plus/core'
import { shallowReactive } from 'vue'

import { AgentStore } from './agent-store.ts'
import { ChatTasks } from './chat-tasks.ts'
import { ConversationSession } from './conversation-session.ts'
import type { WorkspaceRepository } from './data/repository.ts'
import { DocumentContextStore } from './document-context-store.ts'
import { type PaneWordPort, requestInstructions, type Workflow } from './document-pipeline.ts'
import { documentResolver, selectionResolver } from './document-request.ts'
import { EditExecution } from './edit-execution.ts'
import { uiText } from './locales/ui.ts'
import { wordError } from './locales/word.ts'
import { SourceSelection } from './source-selection.ts'

/** Composition root for one pane. Stores keep proxy-free Word handles and one shared transcript. */
export class ConversationController {
  session!: ConversationSession
  context!: DocumentContextStore
  agent!: AgentStore
  sources!: SourceSelection
  tasks!: ChatTasks
  message = ''
  private unsubscribe!: () => void
  private disposed = false
  edits!: EditExecution
  private pinnedRecipe: LibraryRecipe | null = null
  selectionOnly = false
  get requestRecipe(): LibraryRecipe | null {
    return this.pinnedRecipe ? structuredClone(this.pinnedRecipe) : null
  }
  get runtime() {
    return this.session.runtime
  }
  get chatView() {
    return this.session.chatView
  }
  get sessionVersion() {
    return this.session.sessionVersion
  }
  get transport() {
    return this.session.transport
  }
  get saveState() {
    return this.session.saveState
  }
  get agentBusy(): boolean {
    return this.agent.busy
  }
  get running() {
    return !!this.chatView?.activeRunId || this.agent.view?.phase === 'running'
  }

  private constructor(readonly repository: WorkspaceRepository) {}

  static create(repository: WorkspaceRepository): ConversationController {
    // Track task-pane fields while retaining the identity of the runtime, Word port and cancellation handles.
    const controller = shallowReactive(new ConversationController(repository))
    controller.connect()
    return controller
  }
  private connect(): void {
    this.session = shallowReactive(new ConversationSession(this.repository))
    this.session.connect()
    this.context = shallowReactive(new DocumentContextStore())
    this.edits = shallowReactive(new EditExecution(this))
    this.agent = shallowReactive(new AgentStore(this))
    this.tasks = shallowReactive(new ChatTasks(this.repository))
    this.sources = shallowReactive(new SourceSelection())
    const repository = this.repository
    let previous = repository.settings
    let conversationCount = repository.data.conversations.length
    this.unsubscribe = repository.subscribe(reason => {
      const settings = repository.settings
      if (repository.data.conversations.length < conversationCount)
        this.session.prune(new Set(repository.data.conversations.map(c => c.id)))
      conversationCount = repository.data.conversations.length
      if (settings.selectedProfileId !== previous.selectedProfileId) this.agent.reset()
      if (
        settings.selectedRecipeId !== previous.selectedRecipeId ||
        settings.defaultRecipeId !== previous.defaultRecipeId
      )
        this.tasks.reset()
      previous = settings
      if (reason === 'session') this.openSession()
      if (repository.mode === 'memory' && this.session.unsaved) void this.flush()
    })
  }

  private openSession() {
    if (!this.session.initializing) {
      this.tasks.reset()
      this.sources.clear()
      this.message = ''
    }
    this.agent.reset()
    if (!this.session.initializing) this.edits.reset()
    this.pinnedRecipe = null
    this.selectionOnly = false
    this.session.open()
  }
  flush() {
    return this.session.flush()
  }
  exportWorkspace() {
    return this.session.exportWorkspace()
  }
  async importWorkspace(text: string) {
    if (this.running || this.edits.applying || this.session.initializing) throw new Error('run_active')
    await this.session.requireSaved()
    await this.repository.importData(text)
  }
  setTransport(transport: ConversationTransport | null) {
    if (transport !== this.transport) this.agent.reset()
    this.session.setTransport(transport)
    this.message = ''
  }
  setDocumentPort(port: PaneWordPort | null) {
    if (port === this.context.port) return
    this.agent.reset()
    this.edits.reset()
    this.context.setPort(port)
  }
  private async leaveCurrent() {
    if (this.session.initializing || this.edits.applying) throw new Error('run_active')
    this.stop()
    await this.session.requireSaved()
  }
  async newChat(): Promise<void> {
    await this.leaveCurrent()
    if (!this.runtime) this.session.setMessage('')
    this.repository.leaveChat()
  }
  async reopen(id: string): Promise<void> {
    if (this.runtime?.conversationId === id) return
    await this.leaveCurrent()
    this.repository.reopen(id)
  }
  async branch(throughTurnId?: string): Promise<void> {
    if (!this.runtime || this.runtime.activeRunId || this.agentBusy || this.edits.applying)
      throw new Error('run_active')
    const id = this.runtime.conversationId
    await this.session.requireSaved()
    if (id !== this.runtime?.conversationId) throw new Error('storage_commit_failed')
    await this.repository.branch(id, throughTurnId)
  }

  rename(id: string, title: string) {
    return this.session.rename(id, title)
  }
  canDelete(id: string) {
    return (
      ['persistent', 'memory'].includes(this.repository.mode) &&
      !this.session.initializing &&
      (id !== this.runtime?.conversationId || (!this.running && !this.edits.applying))
    )
  }
  async deleteConversation(id: string) {
    if (!this.canDelete(id)) throw new Error('run_active')
    if (id === this.runtime?.conversationId) await this.session.requireSaved()
    if (!this.canDelete(id)) throw new Error('run_active')
    await this.repository.deleteConversation(id)
  }
  private resolveRequest() {
    return this.selectionOnly
      ? selectionResolver(this.context.port)
      : documentResolver(this.context.attachment, this.sources)
  }
  async send(text: string, workflow: Workflow, selectionOnly = false) {
    if (this.running || this.edits.applying) throw new Error('run_active')
    if (!this.transport) throw new Error('setup_required')
    const recipe = selectionOnly || this.tasks.current?.task.style ? null : this.tasks.pin()
    await this.session.prepare()
    if (this.disposed) throw new ContextFailure('cancelled')
    const runtime = this.runtime!
    this.pinnedRecipe = recipe
    this.selectionOnly = selectionOnly
    this.message = ''
    this.edits.receipt = null
    runtime.setInstructions(requestInstructions(workflow, this.repository.settings, recipe))
    const resolve = this.resolveRequest()
    if (workflow === 'agent')
      await this.agent.send(runtime, text, resolve, selectionOnly ? 0 : this.sources.resolve().length)
    else {
      this.agent.reset()
      await runtime.send(text, [], resolve)
    }
    await this.flush()
  }
  async retry() {
    if (this.running || this.edits.applying) throw new Error('run_active')
    await this.runtime?.retry(this.resolveRequest() ?? null)
    await this.flush()
  }
  stop(): void {
    this.agent.stop()
    this.edits.cancel()
    this.runtime?.stop()
    void this.flush()
  }
  async applyStyle() {
    const recipe = this.tasks.pin()
    if (!recipe?.task.style) return
    await this.edits.organize({ recipe: recipe.task.style })
    this.pinnedRecipe = recipe
  }
  error(error: unknown): void {
    const language = this.repository.settings.language
    if (error instanceof ExecutionFailure || error instanceof ContextFailure) {
      this.message = wordError(language, error.code, error instanceof ExecutionFailure ? error.officeCode : undefined)
      return
    }
    const code =
      error instanceof Error &&
      ['setup_required', 'run_active', 'retry_unavailable', 'storage_commit_failed'].includes(error.message)
        ? error.message
        : safeRuntimeCode(error)
    this.message = uiText(language, 'Could not complete this action ({0}).', code)
  }

  dispose() {
    this.disposed = true
    this.unsubscribe()
    this.agent.reset()
    this.sources.clear()
    this.session.dispose()
    this.edits.reset()
    this.context.setPort(null)
  }
}
