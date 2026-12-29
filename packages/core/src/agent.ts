import { type AgentCode, AgentFailure, type AgentPort, type AgentToolReply, toolResult } from './agent-contracts.ts'
import type { ConversationRuntime } from './conversation-runtime.ts'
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

/** Run one model request at a time. Calls in a batch see the previous calls' Word changes. */
export class AgentRun {
  private phase: AgentPhase = 'idle'
  private code: AgentCode | '' = ''
  private activity: { tool: string; status: 'completed' | 'failed' | 'denied' }[] = []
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
  async start(text: string, resolveContext?: ContextResolver): Promise<void> {
    if (this.phase !== 'idle') throw new Error('run_active')
    const { signal } = this.cancellation
    const tools = this.registry.definitions(this.options.connected)
    this.phase = 'running'
    this.options.changed?.()
    try {
      await this.runtime.send(text, tools, resolveContext)
      while (!signal.aborted && this.runtime.status.phase === 'waiting_tools') {
        const results: ToolResult[] = []
        for (const call of this.runtime.completedCalls()) {
          if (signal.aborted) return
          let reply: AgentToolReply
          try {
            // The runtime has already checked the name against this run's advertised tools.
            const tool = this.registry.get(call.name)
            const args = this.registry.parse(tool, call.argumentsJson)
            reply = await tool.execute(args, { port: this.options.port, signal })
          } catch (error) {
            reply = failureResult(error)
          }
          if (signal.aborted) return
          const { outcome, result } = reply
          results.push({ type: 'tool_result', callId: call.callId, outcome, resultJson: JSON.stringify(result) })
          this.activity.push({ tool: call.name, status: outcome === 'ok' ? 'completed' : outcome })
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
