import { type AgentPort, ExecutionFailure } from '@word-gpt-plus/core'

import { agentReadResult } from './agent-read-result.ts'
import type { PaneWordPort } from './document-pipeline.ts'

/** A label refers to the same Word range throughout a run, including across stories. */
export function documentAgent(port: PaneWordPort | null, apply: AgentPort['apply'], referenceCount: number): AgentPort {
  // The attachment resolver already assigned S1 through S{referenceCount} to files and pasted text.
  const labels = new Map<string, string>()
  function word() {
    if (!port) throw new ExecutionFailure('unsupported')
    return port
  }
  return {
    async read(request, signal) {
      return agentReadResult(await word().read(request, signal), labels, referenceCount)
    },
    readImages(request, signal) {
      return word().readImages(request, signal)
    },
    async navigate(label, signal, position) {
      const id = labels.get(label)
      if (!id) throw new ExecutionFailure('stale_target')
      await word().navigate(id, signal, position)
      return { label, position: position ?? 'select' }
    },
    async inspectTable(request, signal) {
      return { ...(await word().inspectTable(request, signal)) }
    },
    async properties(signal) {
      return word().readProperties(signal)
    },
    async comments(request, signal) {
      return { comments: await word().readComments(request, signal) }
    },
    apply,
  }
}
