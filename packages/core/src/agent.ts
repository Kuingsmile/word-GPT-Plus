import {
  type AgentCode,
  AgentFailure,
  type AgentPort,
  type AgentToolReply,
  type ToolData,
  toolResult,
} from './agent-contracts.ts'
import type { ConversationPrompt, ConversationRuntime } from './conversation-runtime.ts'
import type { ContentPart } from './conversations.ts'
import { ContextFailure, type ContextResolver } from './document-context.ts'
import { ExecutionFailure } from './edit-execution.ts'
import type { Cancellation } from './ports.ts'
import type { ToolRegistry } from './tool-registry.ts'
import { agentTools } from './tools/index.ts'

export * from './agent-contracts.ts'
export * from './tool-registry.ts'
export { agentTools } from './tools/index.ts'

export interface AgentOptions {
  connected: boolean
  port: AgentPort
  registry?: ToolRegistry
  cancellation(): { signal: Cancellation; abort(): void }
  changed?(): void
}
type ToolResult = Extract<ContentPart, { type: 'tool_result' }>
export type AgentPhase = 'idle' | 'running' | 'completed' | 'cancelled' | 'failed'

export interface ActivityTarget {
  id: string
  paragraph?: number
  label?: string
}
export interface AgentActivity {
  callId: string
  tool: string
  status: 'running' | 'completed' | 'failed' | 'denied' | 'cancelled'
  targets: ActivityTarget[]
}

/** Run one model request at a time. Calls in a batch see the previous calls' Word changes. */
export class AgentRun {
  private phase: AgentPhase = 'idle'
  private code: AgentCode | '' = ''
  private activity: AgentActivity[] = []
  private targets = new Map<string, ActivityTarget>()
  private readonly cancellation: ReturnType<AgentOptions['cancellation']>
  private readonly registry: ToolRegistry
  private readonly runtime: ConversationRuntime
  private readonly options: AgentOptions
  constructor(runtime: ConversationRuntime, options: AgentOptions) {
    this.runtime = runtime
    this.options = options
    this.registry = options.registry ?? agentTools
    this.cancellation = options.cancellation()
  }
  get view() {
    return { phase: this.phase, code: this.code, activity: [...this.activity] }
  }
  // Navigation uses live references from this run only. Imported summaries and
  // arbitrary target IDs supplied by the model never grant a navigation handle.
  private activityTargets(tool: string, args: ToolData, result: ToolData) {
    const targets = new Set<ActivityTarget>()
    const remember = (block: ToolData) => {
      if (typeof block.targetId !== 'string') return
      const target = {
        id: block.targetId,
        ...(typeof block.label === 'string' ? { label: block.label } : {}),
        ...(block.type === 'paragraph' && typeof block.ordinal === 'number' ? { paragraph: block.ordinal + 1 } : {}),
      }
      targets.add(target)
      this.targets.set(target.id, target)
    }
    if (tool === 'read_document' && Array.isArray(result.blocks)) result.blocks.forEach(remember)
    if (tool === 'inspect_table') remember(result)
    if (tool === 'navigate_source' && typeof result.label === 'string') {
      for (const target of this.targets.values()) if (target.label === result.label) targets.add(target)
    }
    const include = (id: unknown) => {
      const target = typeof id === 'string' && this.targets.get(id)
      if (target) targets.add(target)
    }
    include(args.targetId)
    include(args.destinationId)
    if (Array.isArray(args.targetIds)) args.targetIds.forEach(include)
    if (Array.isArray(args.changes)) for (const change of args.changes) include(change.targetId)
    return [...targets]
  }
  async start(prompt: ConversationPrompt, resolveContext?: ContextResolver): Promise<void> {
    if (this.phase !== 'idle') throw new Error('run_active')
    const { signal } = this.cancellation
    const tools = this.registry.definitions(this.options.connected)
    this.phase = 'running'
    this.options.changed?.()
    try {
      await this.runtime.send(prompt, tools, resolveContext)
      while (!signal.aborted && this.runtime.status.phase === 'waiting_tools') {
        const results: ToolResult[] = []
        for (const call of this.runtime.completedCalls()) {
          if (signal.aborted) return
          let reply: AgentToolReply
          const row: AgentActivity = { callId: call.historyId, tool: call.name, status: 'running', targets: [] }
          const index = this.activity.push(row) - 1
          this.options.changed?.()
          let args: ToolData = {}
          try {
            if (signal.aborted) return
            // The runtime has already checked the name against this run's advertised tools.
            const tool = this.registry.get(call.name)
            args = this.registry.parse(tool, call.argumentsJson)
            reply = await tool.execute(args, {
              port: this.options.port,
              signal,
              visionSupported: this.runtime.visionSupported,
            })
          } catch (error) {
            reply = failureResult(error)
          }
          if (signal.aborted) return
          const { outcome, result, images } = reply
          results.push({
            type: 'tool_result',
            callId: call.callId,
            outcome,
            resultJson: JSON.stringify(result),
            ...(images?.length && outcome === 'ok' && this.runtime.visionSupported ? { images } : {}),
          })
          this.activity[index] = {
            ...row,
            status: outcome === 'ok' ? 'completed' : outcome,
            targets: outcome === 'ok' ? this.activityTargets(call.name, args, result) : [],
          }
          this.options.changed?.()
        }
        if (signal.aborted) return
        this.runtime.recordToolResults(results)
        await this.runtime.continueAfterTools(tools)
      }
      if (signal.aborted) return
      const { phase } = this.runtime.status
      this.phase = phase === 'completed' || phase === 'cancelled' ? phase : 'failed'
      if (this.phase === 'failed') this.code = 'protocol'
    } catch (error) {
      if (signal.aborted) return
      this.runtime.stop()
      this.phase = 'failed'
      this.code = error instanceof AgentFailure ? error.code : 'protocol'
    } finally {
      this.options.changed?.()
    }
  }
  stop() {
    if (this.phase !== 'running') return
    this.phase = 'cancelled'
    this.code = 'cancelled'
    this.activity = this.activity.map(row => (row.status === 'running' ? { ...row, status: 'cancelled' } : row))
    this.cancellation.abort()
    this.runtime.stop()
    this.options.changed?.()
  }
}
function failureResult(error: unknown) {
  const code =
    error instanceof AgentFailure || error instanceof ContextFailure || error instanceof ExecutionFailure
      ? error.code
      : 'tool_failed'
  return toolResult(
    { code, ...(error instanceof ExecutionFailure && error.officeCode ? { officeCode: error.officeCode } : {}) },
    'failed',
  )
}
