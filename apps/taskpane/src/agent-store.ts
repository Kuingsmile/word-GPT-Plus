import { AgentFailure, AgentRun, agentTools, type ContextResolver, type ConversationRuntime } from '@word-gpt-plus/core'

import type { ConversationController } from './conversation-controller.ts'
import { documentAgent } from './document-agent.ts'

type Owner = Pick<ConversationController, 'context' | 'edits' | 'transport' | 'sources'>
export class AgentStore {
  private run: AgentRun | null = null
  view: AgentRun['view'] | null = null
  constructor(private readonly owner: Owner) {}
  get busy() {
    return this.view?.phase === 'running'
  }
  get available() {
    return this.owner.transport?.toolsSupported === true
  }
  get tools() {
    return agentTools.available(!!this.owner.context.port)
  }
  stop() {
    if (!this.run) return
    this.run.stop()
    this.run = null
    this.owner.context.port?.releaseTargets()
  }
  reset() {
    this.stop()
    this.view = null
  }
  async send(runtime: ConversationRuntime, text: string, resolve?: ContextResolver) {
    if (!this.available) throw new AgentFailure('unsupported')
    const { context, edits } = this.owner
    const { port } = context
    edits.clearOutline()
    const run: AgentRun = new AgentRun(runtime, {
      connected: !!port,
      port: documentAgent(port, (edit, signal) => edits.forAgent(edit, signal), this.owner.sources.selected.length),
      cancellation: () => new AbortController(),
      changed: () => {
        if (this.run === run) this.view = run.view
      },
    })
    this.run = run
    try {
      await run.start(text, resolve)
    } finally {
      if (this.run === run) {
        this.run = null
        port?.releaseTargets()
      }
    }
  }
}
