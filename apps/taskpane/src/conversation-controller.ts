import {
  AgentFailure,
  ContextFailure,
  type ConversationRuntime,
  type ConversationTransport,
  ExecutionFailure,
  type LibraryRecipe,
  PlanningFailure,
  safeRuntimeCode,
} from '@word-gpt-plus/core'
import { shallowReactive } from 'vue'

import { AgentStore } from './agent-store.ts'
import { ChatTasks } from './chat-tasks.ts'
import { ConversationSession } from './conversation-session.ts'
import type { WorkspaceRepository } from './data/repository.ts'
import { DocumentContextStore } from './document-context-store.ts'
import { requestInstructions, type Workflow } from './document-pipeline.ts'
import { documentResolver } from './document-request.ts'
import { EditReviewCoordinator, type PaneWordPort } from './edit-review.ts'
import { reviewMessages } from './locales/review.ts'
import { OrganizationReview } from './organization-review.ts'
import { PaneDrafts } from './pane-drafts.ts'
import { SourceSelection } from './source-selection.ts'

/** Composition root for one pane. Stores keep proxy-free Word handles and one shared transcript. */
export class ConversationController {
  session!: ConversationSession
  context!: DocumentContextStore
  agent!: AgentStore
  organization!: OrganizationReview
  sources!: SourceSelection
  tasks!: ChatTasks
  message = ''
  private unsubscribe!: () => void
  private disposed = false
  edits!: EditReviewCoordinator
  private generation = 0
  private lastWorkflow: 'ask' | 'draft' | 'propose' | null = null
  private pinnedRecipe: LibraryRecipe | null = null
  get requestRecipe(): LibraryRecipe | null {
    return this.pinnedRecipe ? structuredClone(this.pinnedRecipe) : null
  }
  drafts!: PaneDrafts
  private proposalRequest: string | null = null
  get canRefreshProposal(): boolean {
    if (this.edits.proposalOrigin === 'organization') return false
    return this.edits.proposalOrigin === 'draft' ? !!this.drafts.active : !!this.proposalRequest && !!this.transport
  }
  private get reviewText() {
    return reviewMessages(this.repository.settings.language)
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
    this.context = shallowReactive(new DocumentContextStore(this))
    this.edits = shallowReactive(new EditReviewCoordinator(this, () => this.context.afterEdit()))
    this.organization = new OrganizationReview(this)
    this.agent = shallowReactive(new AgentStore(this))
    this.drafts = shallowReactive(new PaneDrafts(this, () => this.session.prepare()))
    this.tasks = shallowReactive(new ChatTasks(this.repository))
    this.sources = shallowReactive(
      new SourceSelection(() => {
        if (this.agentBusy) return
        this.runtime?.invalidateDocumentContext()
        this.edits.invalidate()
      }),
    )
    const repository = this.repository
    let previous = repository.settings
    let conversationCount = repository.data.conversations.length
    this.unsubscribe = repository.subscribe(reason => {
      const settings = repository.settings
      if (repository.data.conversations.length < conversationCount)
        this.drafts.prune(new Set(repository.data.conversations.map(c => c.id)))
      conversationCount = repository.data.conversations.length
      if (
        settings.selectedProfileId !== previous.selectedProfileId ||
        settings.maxIterations !== previous.maxIterations
      ) {
        this.agent.reset()
      }
      if (
        settings.selectedRecipeId !== previous.selectedRecipeId ||
        settings.defaultRecipeId !== previous.defaultRecipeId
      )
        this.tasks.reset()
      if (this.edits.insertionMode !== null && previous.insertionMode !== settings.insertionMode)
        this.edits.invalidate()
      previous = settings
      if (reason === 'session') this.openSession()
      if (repository.mode === 'memory' && this.session.unsaved) void this.flush()
    })
  }

  private openSession() {
    if (!this.session.initializing) {
      this.tasks.reset()
      this.sources.clear()
      this.context.scope = null
      this.context.expire()
      this.message = ''
    }
    this.agent.reset()
    this.edits.resetSession()
    this.generation++
    if (!this.session.initializing || !this.drafts.binding) this.drafts.hide()
    this.lastWorkflow = null
    this.pinnedRecipe = null
    this.proposalRequest = null
    this.session.open()
    if (this.session.initializing) this.drafts.promoteUntitled()
  }
  flush() {
    return this.session.flush()
  }
  exportWorkspace() {
    return this.session.exportWorkspace()
  }
  async importWorkspace(text: string) {
    if (this.running || this.agentBusy || this.edits.applying || this.edits.reviewing || this.session.initializing)
      throw new Error('run_active')
    await this.session.requireSaved()
    await this.repository.importData(text)
  }
  setTransport(transport: ConversationTransport | null) {
    if (transport !== this.transport) {
      this.generation++
      this.agent.reset()
      this.sources.revoke()
      this.edits.invalidate()
      this.context.expire()
    }
    this.session.setTransport(transport)
    this.message = ''
  }
  setDocumentPort(port: PaneWordPort | null) {
    this.context.setPort(port)
  }
  private async leaveCurrent() {
    if (this.session.initializing || this.edits.applying) throw new Error('run_active')
    this.stop()
    await this.session.requireSaved()
  }
  async newChat(): Promise<void> {
    await this.leaveCurrent()
    if (!this.runtime) this.drafts.setMessage('')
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
  async send(text: string, workflow: Workflow) {
    if (this.agentBusy || this.running || this.edits.applying || this.edits.reviewing) throw new Error('run_active')
    const destination = this.transport
    if (!destination) throw new Error('setup_required')
    const context = this.context
    const { scope, port } = context
    const hasReferences = this.sources.selected.length > 0
    if (
      (scope?.strategy === 'complete' && (!context.previewed || !['ask', 'draft'].includes(workflow))) ||
      (hasReferences && (workflow === 'agent' || workflow === 'propose'))
    )
      throw new ContextFailure('context_unavailable')
    const settings = structuredClone(this.repository.settings),
      recipe = this.tasks.pin()
    if (recipe?.task.workflow === 'style') throw new Error('recipe_style_preview_required')
    if (recipe?.task.context === 'document' && !scope) throw new ContextFailure('context_unavailable')
    if (workflow === 'propose' && (!this.edits.proposalAvailable || !scope))
      throw new PlanningFailure('proposal_unsupported')
    await this.session.prepare()
    const runtime = this.runtime!
    if (context.port !== port || context.scope !== scope || this.transport !== destination || this.disposed)
      throw new ContextFailure('cancelled')
    const generation = ++this.generation
    this.pinnedRecipe = recipe
    this.lastWorkflow = workflow === 'agent' ? null : workflow
    this.proposalRequest = workflow === 'propose' ? text : null
    this.edits.invalidate()
    this.drafts.hide()
    this.message = ''
    if (workflow === 'agent') {
      await this.agent.send(runtime, text, settings, recipe)
    } else {
      this.agent.reset()
      const resolve = documentResolver({
        conversationId: runtime.conversationId,
        language: settings.language,
        workflow,
        text,
        scope,
        port,
        destination,
        sources: this.sources,
        preview: context.preview,
        authorized: () =>
          !this.disposed && port === context.port && scope === context.scope && destination === this.transport,
        observed: snapshot => context.observe(snapshot),
        publish: (plan, snapshot) => this.edits.installProposal(plan, snapshot, 'model'),
      })
      runtime.setInstructions(requestInstructions(workflow, settings, recipe, scope, hasReferences))
      await runtime.send(text, [], resolve)
      this.finishGeneration(runtime, workflow, generation)
    }
    await this.flush()
  }
  private finishGeneration(runtime: ConversationRuntime, workflow: string | null, generation: number): void {
    if (generation !== this.generation || this.runtime !== runtime) return
    const view = runtime.view
    if (view.error?.code === 'context_stale' || view.error?.code === 'proposal_stale') {
      this.context.stale()
      return
    }
    this.finishFullRead(runtime, view.phase === 'completed')
    if (workflow === 'draft') {
      const outcome = view.outcomes.at(-1)
      const turn = view.conversation.turns.at(-1)
      if (view.phase === 'completed' && outcome?.outcome === 'completed' && turn?.id === outcome.assistantTurnId) {
        this.drafts.open(turn.id)
      }
    }
  }
  private finishFullRead(runtime: ConversationRuntime, completed: boolean): void {
    if (this.context.scope?.strategy !== 'complete') return
    this.context.preview = null
    // Preserve checked sources on success. Failed requests need a new preview and cannot be replayed.
    if (!completed) runtime.invalidateDocumentContext()
  }
  async retry(): Promise<void> {
    if (this.agentBusy) throw new AgentFailure('agent_stale')
    if (this.edits.applying || this.edits.reviewing) throw new ExecutionFailure('permission_denied')
    const runtime = this.runtime
    if (!runtime) return
    const generation = ++this.generation
    this.drafts.hide()
    this.edits.invalidate()
    await runtime.retry()
    this.finishGeneration(runtime, this.lastWorkflow, generation)
    await this.flush()
  }
  stop(): void {
    this.agent.run?.stop()
    this.generation++
    this.edits.execution.cancel()
    this.runtime?.stop()
    if (this.runtime) this.finishFullRead(this.runtime, false)
    this.edits.invalidate()
    void this.flush()
  }

  async previewSelectedStyleRecipe() {
    this.pinnedRecipe = await this.organization.previewSelectedStyleRecipe()
  }
  async refreshProposal(): Promise<void> {
    if (this.edits.applying || this.edits.reviewing) return
    if (this.edits.proposalOrigin === 'draft') await this.drafts.prepareInsertion()
    else if (this.proposalRequest) await this.send(this.proposalRequest, 'propose')
  }
  error(error: unknown): void {
    if ((error instanceof PlanningFailure || error instanceof ContextFailure) && this.drafts.active) {
      this.message = error.code === 'cancelled' ? this.reviewText.stopped : this.reviewText.selectionNeeded
      return
    }
    if (error instanceof ExecutionFailure) {
      this.message = `${this.reviewText.codes[error.code]}. ${this.reviewText.failed}`
      return
    }
    const code =
      error instanceof Error &&
      [
        'setup_required',
        'history_limit',
        'run_active',
        'retry_unavailable',
        'recipe_style_preview_required',
        'recipe_size',
      ].includes(error.message)
        ? error.message
        : safeRuntimeCode(error)
    this.message = `${code} · Check the connection, storage status or conversation size and try an explicit new request.`
  }

  dispose() {
    this.disposed = true
    this.unsubscribe()
    this.agent.reset()
    this.drafts.clear()
    this.sources.clear()
    this.session.dispose()
    this.edits.setPort(null)
    this.context.dispose()
  }
}
