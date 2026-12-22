import {
  type Cancellation,
  ContextFailure,
  type EditExecutionPort,
  ExecutionFailure,
  type InvalidationReason,
  type ProposalReadPort,
  type StructuralWordPort,
} from '@word-gpt-plus/core'

import { documentAccess } from './capabilities.ts'
import type { OfficeReport } from './types.ts'

type DocumentPort = Required<StructuralWordPort & ProposalReadPort & EditExecutionPort>

/** Capability inspection can advertise scopes without loading the Word reader or
 * writer. Only a new read may start a session. Navigation, edits and recovery
 * always need the existing session that acquired the document witnesses. */
export function lazyDocument(report: OfficeReport, create: () => Promise<DocumentPort>): DocumentPort {
  const access = documentAccess(report)
  let active: DocumentPort | undefined
  let opening: Promise<DocumentPort> | undefined
  let disposed = false
  let epoch = 0
  const listeners = new Set<(reason?: InvalidationReason) => void>()
  function invalidate(reason?: InvalidationReason) {
    epoch++
    for (const listener of listeners) listener(reason)
  }
  async function acquire<T>(signal: Cancellation, read: (port: DocumentPort) => Promise<T>): Promise<T> {
    if (signal.aborted) throw new ContextFailure('cancelled')
    if (disposed || !access.supportedScopes.length) throw new ContextFailure('context_unavailable')
    if (active) return read(active)
    const current = epoch
    opening ??= create()
      .then(port => {
        if (disposed) {
          port.dispose()
          throw new ContextFailure('context_stale')
        }
        port.subscribeInvalidation(invalidate)
        active = port
        return port
      })
      .finally(() => {
        opening = undefined
      })
    const port = await opening
    if (signal.aborted) throw new ContextFailure('cancelled')
    if (disposed || epoch !== current) throw new ContextFailure('context_stale')
    return read(port)
  }
  function live() {
    if (!active || disposed) throw new ContextFailure('context_stale')
    return active
  }
  return {
    adapterKind: 'production',
    ...access,
    readProperties(signal) {
      return acquire(signal, port => port.readProperties(signal))
    },
    readComments(scope, signal, budget) {
      return acquire(signal, port => port.readComments(scope, signal, budget))
    },
    read(scope, query, signal) {
      return acquire(signal, port => port.read(scope, query, signal))
    },
    readForProposal(scope, query, signal, local) {
      return acquire(signal, port => port.readForProposal(scope, query, signal, local))
    },
    async assertFresh(...args) {
      return live().assertFresh(...args)
    },
    async assertPlanningFresh(...args) {
      return live().assertPlanningFresh(...args)
    },
    async navigate(...args) {
      return live().navigate(...args)
    },
    async navigateHeading(...args) {
      return live().navigateHeading(...args)
    },
    async withExecution(...args) {
      if (disposed || !active) throw new ExecutionFailure('stale_target')
      return active.withExecution(...args)
    },
    async withRecovery(...args) {
      if (disposed || !active) throw new ExecutionFailure('recovery_unavailable')
      return active.withRecovery(...args)
    },
    releaseSession(session) {
      active?.releaseSession(session)
    },
    subscribeInvalidation(listener) {
      if (!disposed) listeners.add(listener)
      return () => listeners.delete(listener)
    },
    invalidate() {
      if (active) active.invalidate()
      else invalidate()
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (active) active.dispose()
      else invalidate()
      listeners.clear()
      active = undefined
    },
  }
}
