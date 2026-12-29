import {
  AgentFailure,
  AgentRun,
  type ContextResolver,
  type ConversationPrompt,
  type ConversationRuntime,
} from '@word-gpt-plus/core'

import type { ConversationController } from './conversation-controller.ts'
import { documentAgent } from './document-agent.ts'

type Owner = Pick<ConversationController, 'context' | 'edits' | 'transport'>
export class AgentStore {
  private run: AgentRun | null = null
  view: AgentRun['view'] | null = null
  trackChanges = false
  private retained = false
  constructor(private readonly owner: Owner) {}
  get busy() {
    return this.view?.phase === 'running'
  }
  get available() {
    return this.owner.transport?.toolsSupported === true
  }
  stop() {
    if (!this.run) return
    this.run.stop()
    this.run = null
    this.releaseTargets()
  }
  releaseTargets() {
    if (this.retained) this.owner.context.port?.releaseTargets()
    this.retained = false
  }
  reset() {
    this.stop()
    this.releaseTargets()
    this.view = null
  }
  async send(runtime: ConversationRuntime, prompt: ConversationPrompt, resolve?: ContextResolver, referenceCount = 0) {
    if (!this.available) throw new AgentFailure('unsupported')
    const { context, edits } = this.owner
    const { port } = context
    this.releaseTargets()
    edits.clearOutline()
    edits.trackingNotice = null
    const trackChanges = this.trackChanges
    this.retained = !!port
    const run: AgentRun = new AgentRun(runtime, {
      connected: !!port,
      port: documentAgent(port, (edit, signal) => edits.forAgent(edit, signal, trackChanges), referenceCount),
      cancellation: () => new AbortController(),
      changed: () => {
        if (this.run === run) this.view = run.view
      },
    })
    this.run = run
    try {
      await run.start(prompt, resolve)
    } finally {
      if (this.run === run) {
        this.run = null
        // Keep only the most recent run's live ranges for timeline navigation.
        if (run.view.phase !== 'completed' || !run.view.activity.some(row => row.targets.length)) this.releaseTargets()
      }
    }
  }
  get canNavigate() {
    return this.retained && !this.busy
  }
}
