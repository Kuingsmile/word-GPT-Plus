import { AgentBudget } from './agent-budget.ts'
import {
  agentCeilings,
  type AgentCode,
  AgentFailure,
  type AgentPermissions,
  type AgentPort,
  type AgentProposalRef,
  type ToolData,
  type ToolOutcome,
} from './agent-contracts.ts'
import type { ConversationRuntime, GenerationGuard } from './conversation-runtime.ts'
import type { ContentPart } from './conversations.ts'
import type { Cancellation } from './ports.ts'
import type { AgentTool, ToolRegistry } from './tool-registry.ts'
import { agentTools } from './tools/index.ts'
import { limits } from './validation.ts'

export * from './agent-contracts.ts'
export * from './tool-registry.ts'
export { agentTools } from './tools/index.ts'
export const allowedAgentTools = (policy: AgentPermissions) => agentTools.definitions(policy)

export interface AgentOptions {
  permissions(): AgentPermissions
  current(): boolean
  port: AgentPort
  registry?: ToolRegistry
  ceiling: { contextTokens: number; outputTokens: number }
  maxSteps: number
  cancellation(): { signal: Cancellation; abort(): void }
  deadline(ms: number, expire: () => void): () => void
  changed?(): void
  stopped?(): void
  assertFresh?(signal: Cancellation): Promise<void>
}
type ToolResult = Extract<ContentPart, { type: 'tool_result' }>
type ToolCall = Extract<ContentPart, { type: 'tool_call' }>

export type AgentPhase = 'idle' | 'running' | 'waiting_review' | 'completed' | 'cancelled' | 'failed'

/** The runtime owns the transcript and provider continuity. This loop owns tool dispatch and review. */
export class BoundedAgent {
  private phase: AgentPhase = 'idle'
  private code: AgentCode | '' = ''
  private activity: { tool: string; status: 'completed' | 'failed' | 'review' | 'denied' }[] = []
  private writesEnded = false
  private granted: AgentTool[] = []
  private dispatchingWrite: string | undefined
  private consecutiveFailures = 0
  private pending: { call: ToolCall; reference: AgentProposalRef } | null = null
  private clearDeadline: (() => void) | undefined
  private readonly cancellation: ReturnType<AgentOptions['cancellation']>
  private readonly runtime: ConversationRuntime
  private readonly options: AgentOptions
  private readonly registry: ToolRegistry
  private readonly budget: AgentBudget
  private readonly guard: GenerationGuard

  constructor(runtime: ConversationRuntime, options: AgentOptions) {
    this.runtime = runtime
    this.options = options
    this.registry = options.registry ?? agentTools
    this.cancellation = options.cancellation()
    this.budget = new AgentBudget(options.maxSteps, options.ceiling)
    this.guard = {
      beforeModel: input => {
        this.check()
        if (runtime.turnCount > limits.turns - 2) throw new AgentFailure('agent_context')
        this.budget.admit(input)
        this.changed()
      },
      event: event => this.budget.output(event),
      beforePublish: () => this.fresh(),
    }
  }
  get view() {
    return {
      phase: this.phase,
      code: this.code,
      ...this.budget.view,
      activity: this.activity.map(item => ({ ...item })),
      pending: this.pending ? { ...this.pending.reference } : null,
    }
  }
  private changed() {
    this.options.changed?.()
  }
  private policy() {
    const policy = this.options.permissions()
    // A continuation includes earlier results. Check the original grant before forwarding
    // the entire prefix, even when the most recent tool needs fewer permissions.
    if (this.granted.some(tool => !policy.tools.includes(tool.name) || !this.registry.enabled(tool, policy)))
      throw new AgentFailure('permission_denied')
    return {
      ...policy,
      tools: this.granted.map(t => t.name),
      writeProposal: policy.writeProposal && !this.writesEnded,
      reviewedExecution: policy.reviewedExecution && !this.writesEnded,
    }
  }
  private check(name?: string) {
    if (this.cancellation.signal.aborted) throw new AgentFailure(this.code || 'cancelled')
    if (!this.options.current()) throw new AgentFailure('agent_stale')
    const policy = this.policy()
    if (name && !this.registry.allowed(policy).some(t => t.name === name)) throw new AgentFailure('permission_denied')
  }
  /** Word calls this again after asynchronous preflight, immediately before dispatch. */
  get writeAllowed(): boolean {
    const name = this.pending?.call.name ?? this.dispatchingWrite
    if (!name) return false
    try {
      this.check(name)
      return true
    } catch {
      return false
    }
  }
  private tools() {
    const tools = this.registry.definitions(this.policy())
    if (!tools.length) throw new AgentFailure('permission_denied')
    return tools
  }
  private async fresh() {
    this.check()
    try {
      await this.options.assertFresh?.(this.cancellation.signal)
    } catch (error) {
      throw error instanceof AgentFailure ? error : new AgentFailure('agent_stale')
    }
    this.check()
  }
  async start(text: string): Promise<void> {
    if (this.phase !== 'idle') throw new AgentFailure('agent_stale')
    this.phase = 'running'
    this.clearDeadline = this.options.deadline(agentCeilings.timeMs, () => this.stop('agent_timeout'))
    this.changed()
    try {
      this.granted = this.registry.allowed(this.options.permissions())
      await this.fresh()
      await this.runtime.send(text, this.tools(), undefined, this.guard)
      await this.pump()
    } catch (error) {
      this.fail(error)
    }
  }
  private async pump() {
    while (this.phase === 'running') {
      this.check()
      const { phase, error } = this.runtime.status
      if (phase !== 'waiting_tools') {
        if (phase !== 'completed') throw new AgentFailure(agentCode(error?.code))
        this.phase = 'completed'
        this.clearDeadline?.()
        this.changed()
        return
      }
      const calls = this.runtime.completedCalls()
      // Validate the entire batch before dispatch. A direct write can never share a batch.
      const batch = calls.map(call => {
        this.check(call.name)
        const tool = this.registry.get(call.name)
        if (tool.risk === 'write_direct' && calls.length !== 1) throw new AgentFailure('agent_invalid_call')
        return { call, tool, args: this.registry.parse(tool, call.argumentsJson) }
      })
      const results: ToolResult[] = []
      for (const { call, tool, args } of batch) {
        this.check(tool.name)
        const budget = this.budget.tool()
        this.changed()
        try {
          if (tool.risk === 'write_direct') this.dispatchingWrite = tool.name
          const reply = await tool.execute(args, {
            port: this.options.port,
            signal: this.cancellation.signal,
            ...budget,
          })
          this.check(tool.name)
          if (reply.kind === 'review') {
            if (tool.risk !== 'write_direct') throw new AgentFailure('agent_invalid_call')
            if (!sameReference(reply.reference, args)) throw new AgentFailure('agent_stale')
            this.pending = { call, reference: reply.reference }
            this.runtime.waitForReview()
            this.phase = 'waiting_review'
            this.activity.push({ tool: tool.name, status: 'review' })
            this.changed()
            return
          }
          results.push(this.result(call, reply.result, reply.outcome ?? 'ok', tool.risk === 'write_direct'))
        } catch (error) {
          this.check(tool.name)
          if (error instanceof AgentFailure) throw error
          results.push(this.result(call, toolFailure(error), 'failed', tool.risk === 'write_direct'))
        } finally {
          this.dispatchingWrite = undefined
        }
        this.changed()
        if (this.consecutiveFailures >= 2) {
          // Complete the batch locally so history also explains the final failure.
          for (const skipped of calls.slice(results.length))
            results.push(this.result(skipped, { code: 'agent_loop' }, 'denied'))
          this.runtime.recordToolResults(results)
          throw new AgentFailure('agent_loop')
        }
      }
      this.runtime.recordToolResults(results)
      await this.continueRun()
    }
  }
  private result(call: ToolCall, data: ToolData, outcome: ToolOutcome, direct = false): ToolResult {
    const resultJson = JSON.stringify(data)
    this.budget.result(resultJson)
    // Finish explaining the result, but never automatically retry a rejected or uncertain write.
    if (direct && outcome !== 'ok') this.writesEnded = true
    this.activity.push({ tool: call.name, status: outcome === 'ok' ? 'completed' : outcome })
    this.consecutiveFailures = outcome === 'failed' ? this.consecutiveFailures + 1 : 0
    return { type: 'tool_result', callId: call.callId, outcome, resultJson }
  }
  private async continueRun() {
    await this.fresh()
    await this.runtime.continueAfterTools(this.tools(), this.guard)
  }
  /** Only a local revision of the current preview may move a waiting call to a new version. */
  reviseReview(previous: AgentProposalRef, next: AgentProposalRef): void {
    if (
      !this.pending ||
      !sameReference(this.pending.reference, previous) ||
      next.proposalId !== previous.proposalId ||
      next.version !== previous.version + 1
    )
      throw new AgentFailure('agent_stale')
    this.pending.reference = { ...next }
    this.changed()
  }
  /** The user decision is the continuation gesture. Only this exact live review can resolve the call. */
  async resolveReview(reference: AgentProposalRef, result: ToolData, outcome: ToolOutcome = 'ok'): Promise<void> {
    const pending = this.pending
    if (!pending || !sameReference(pending.reference, reference)) throw new AgentFailure('agent_stale')
    try {
      this.check(pending.call.name)
      this.runtime.recordToolResults([this.result(pending.call, result, outcome, true)])
      this.pending = null
      this.phase = 'running'
      this.changed()
      await this.continueRun()
      await this.pump()
    } catch (error) {
      this.fail(error)
    }
  }
  stop(code: AgentCode = 'cancelled'): void {
    if (['completed', 'cancelled', 'failed'].includes(this.phase)) return
    this.code = code
    this.phase = code === 'cancelled' ? 'cancelled' : 'failed'
    this.pending = null
    this.cancellation.abort()
    this.runtime.stop()
    this.clearDeadline?.()
    this.options.stopped?.()
    this.changed()
  }
  private fail(error: unknown): void {
    if (this.cancellation.signal.aborted) return
    this.stop(error instanceof AgentFailure ? error.code : 'protocol')
  }
}
function toolFailure(error: unknown) {
  const code = error instanceof Error ? Reflect.get(error, 'code') : null
  if (code === 'pages_unavailable')
    return { code, recovery: 'Word cannot report physical pages here. Ask for a heading, keyword or selection.' }
  if (code === 'context_limit' || code === 'context_empty')
    return { code, recovery: 'Use a smaller chunkSize or another window and check the search filters.' }
  if (code === 'proposal_protected' || code === 'proposal_unsupported')
    return {
      code,
      recovery:
        'Choose a plain paragraph or propose separate edits within the supplied textSpans around pictures. Explain any remaining limitation.',
    }
  if (
    code === 'proposal_invalid' ||
    code === 'proposal_conflict' ||
    code === 'proposal_stale' ||
    code === 'proposal_ambiguous'
  )
    return { code, recovery: 'Read a fresh target and match offsets and original text exactly.' }
  return { code: 'tool_failed', recovery: 'Check arguments or read a fresh scope.' }
}

function agentCode(code: string | undefined): AgentCode {
  return [
    'permission_denied',
    'agent_steps',
    'agent_timeout',
    'agent_context',
    'agent_output',
    'agent_loop',
    'agent_invalid_call',
    'agent_stale',
    'cancelled',
    'unsupported',
  ].includes(code ?? '')
    ? (code as AgentCode)
    : 'protocol'
}

function sameReference(expected: AgentProposalRef, actual: Record<string, unknown>) {
  return (
    expected.proposalId === actual.proposalId &&
    expected.version === actual.version &&
    expected.fingerprint === actual.fingerprint
  )
}
