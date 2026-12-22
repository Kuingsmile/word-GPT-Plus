import {
  type AgentExecutionMode,
  AgentFailure,
  type AgentPermissions,
  type AgentTool,
  agentTools,
  BoundedAgent,
  type ConversationRuntime,
  type LibraryRecipe,
  type Settings,
} from '@word-gpt-plus/core'

import type { ConversationController } from './conversation-controller.ts'
import { documentAgent } from './document-agent.ts'
import { requestInstructions } from './document-pipeline.ts'

type Owner = Pick<ConversationController, 'context' | 'edits' | 'transport' | 'runtime' | 'repository'>
export class AgentStore {
  run: BoundedAgent | null = null
  view: BoundedAgent['view'] | null = null
  private evidence: ReturnType<typeof documentAgent> | null = null
  private disabled = new Set<string>()
  private mode: AgentExecutionMode = 'confirm'
  constructor(private readonly owner: Owner) {}
  get busy() {
    return this.view?.phase === 'running' || this.view?.phase === 'waiting_review'
  }
  get navigating() {
    return this.evidence?.navigating ?? false
  }
  get available() {
    return this.owner.transport?.toolsSupported === true
  }
  get executionMode() {
    return this.mode
  }
  set executionMode(mode: AgentExecutionMode) {
    if (this.busy || mode === this.mode) return
    this.mode = mode
  }
  get policy(): AgentPermissions {
    const { context, edits } = this.owner
    const { port, scope } = context
    const capabilities = (port?.features ?? []).filter(
      f => scope?.mode === 'selection' || (f !== 'cell' && f !== 'insertion'),
    )
    return {
      tools: agentTools.tools.map(tool => tool.name).filter(name => !this.disabled.has(name)),
      documentRead: !!scope && !!port?.supportedScopes.includes(scope.mode),
      writeProposal: edits.proposalAvailable,
      reviewedExecution: edits.execution.available,
      capabilities,
    }
  }
  get tools() {
    return agentTools.allowed(this.policy)
  }
  enabled(tool: AgentTool) {
    return agentTools.enabled(tool, { ...this.policy, tools: this.tools.map(t => t.name) })
  }
  toggle(name: string, enabled: boolean) {
    const disabled = new Set(this.disabled)
    if (enabled) disabled.delete(name)
    else disabled.add(name)
    if (disabled.size === this.disabled.size) return
    if (this.busy) this.run?.stop('permission_denied')
    this.disabled = disabled
  }
  clearEvidence() {
    this.evidence?.reset()
  }
  invalidate() {
    this.clearEvidence()
    if (this.busy) this.run?.stop('agent_stale')
  }
  reset() {
    this.run?.stop()
    this.run = null
    this.view = null
    this.evidence = null
  }
  async send(runtime: ConversationRuntime, text: string, settings: Settings, recipe: LibraryRecipe | null) {
    const { context, edits, transport, repository } = this.owner
    if (!transport?.toolsSupported || !transport.contextCeiling) throw new AgentFailure('unsupported')
    const { port, scope } = context
    const policy = this.policy
    const tools = agentTools.allowed(policy)
    if (!tools.length) throw new AgentFailure('permission_denied')
    const epoch = edits.authorityEpoch
    const auto = this.mode === 'auto'
    runtime.invalidateDocumentContext()
    runtime.setInstructions(requestInstructions('agent', settings, recipe, scope, false, tools))
    const evidence = documentAgent({
      port,
      scope,
      query: text,
      conversationId: runtime.conversationId,
      planning: tools.some(t => t.risk === 'write_preview'),
      allowInsertion: tools.some(t => t.capability === 'insertion'),
      observed: snapshot => {
        edits.invalidate()
        context.observe(snapshot)
      },
      install: (plan, snapshot) => edits.installProposal(plan, snapshot, 'model'),
      execute: (reference, signal) => edits.requestExecution(reference, auto, signal),
    })
    this.evidence = evidence
    const agent: BoundedAgent = new BoundedAgent(runtime, {
      ceiling: transport.contextCeiling,
      maxSteps: settings.maxIterations,
      permissions: () => this.policy,
      current: () =>
        this.run === agent &&
        epoch === edits.authorityEpoch &&
        this.owner.runtime === runtime &&
        this.owner.transport === transport &&
        context.port === port &&
        context.scope === scope &&
        ['persistent', 'memory'].includes(repository.mode),
      port: evidence.port,
      assertFresh: evidence.fresh,
      cancellation: () => new AbortController(),
      deadline: (ms, expire) => {
        const timer = setTimeout(expire, ms)
        return () => clearTimeout(timer)
      },
      changed: () => {
        if (this.run === agent) this.view = agent.view
      },
      stopped: () => {
        if (this.run !== agent) return
        evidence.reset()
        edits.execution.cancel()
        edits.invalidate()
      },
    })
    this.run = agent
    await agent.start(text)
  }
}
