import {
  AgentFailure,
  type AgentPort,
  type AgentProposalRef,
  type AgentRead,
  type AgentToolReply,
  type Cancellation,
  ContextFailure,
  type ContextScope,
  type EditPlan,
  type GroundedSource,
  PlanningFailure,
  type PlanningSnapshot,
  type StructuralSnapshot,
} from '@word-gpt-plus/core'

import { agentReadResult } from './agent-read-result.ts'
import {
  acquireDocument,
  type LiveDocument,
  proposalFingerprint,
  proposalIdentity,
  proposalReference,
  type ReadPort,
} from './document-pipeline.ts'

export function requestedScope(chosen: ContextScope, request: AgentRead): ContextScope {
  const mode = request.scope ?? (request.section ? 'section' : chosen.mode)
  // Narrow the body to a selection or section. Other stories need a user scope change.
  if (mode !== chosen.mode && !(chosen.mode === 'document' && (mode === 'selection' || mode === 'section')))
    throw new AgentFailure('permission_denied')
  if (request.section && (mode !== 'section' || (chosen.mode !== 'document' && request.section !== chosen.section + 1)))
    throw new AgentFailure('permission_denied')
  if (request.page && !['document', 'section'].includes(mode)) throw new PlanningFailure('proposal_unsupported')
  if (
    mode === 'selection' &&
    (request.heading || request.headingLevel || request.window || request.chunk || request.chunkSize)
  )
    throw new PlanningFailure('proposal_unsupported')
  const resetPage =
    mode !== chosen.mode ||
    request.window ||
    request.chunkSize ||
    request.heading ||
    request.headingLevel ||
    request.page ||
    request.keyword
  return {
    ...chosen,
    mode,
    ...(chosen.mode === 'document' && mode === 'selection' ? { bodyOnly: true as const } : {}),
    section: request.section ? request.section - 1 : chosen.section,
    window: request.window ? request.window - 1 : mode === chosen.mode ? chosen.window : 0,
    chunk: request.chunk ? request.chunk - 1 : resetPage ? 0 : chosen.chunk,
    ...(request.page ? { page: request.page } : {}),
    ...(request.headingLevel ? { headingLevel: request.headingLevel } : {}),
    ...(request.heading ? { heading: request.heading } : {}),
    ...(request.keyword ? { keyword: request.keyword } : {}),
    ...(request.chunkSize ? { chunkSize: request.chunkSize } : {}),
    ...(request.chunk || request.chunkSize ? { strategy: 'sequential' as const } : {}),
  }
}

interface DocumentAgentOptions {
  port: ReadPort | null
  scope: ContextScope | null
  query: string
  conversationId: string
  planning: boolean
  allowInsertion: boolean
  observed(snapshot: StructuralSnapshot): void
  install(plan: EditPlan, snapshot: PlanningSnapshot): void
  execute(reference: AgentProposalRef, signal: Cancellation): Promise<AgentToolReply>
}

/** Live ranges are scoped to this run. Neither a restored tool record nor a receipt can populate them. */
export function documentAgent(options: DocumentAgentOptions) {
  let live: LiveDocument | null = null
  let sources: GroundedSource[] = []
  let navigating = false
  function reset() {
    live = null
    sources = []
  }
  function word() {
    if (!options.port || !options.scope) throw new AgentFailure('permission_denied')
    return { host: options.port, scope: options.scope }
  }
  function current(signal: Cancellation) {
    if (signal.aborted) throw new AgentFailure('cancelled')
    if (!live) throw new PlanningFailure('proposal_stale')
    return live
  }
  async function fresh() {
    await live?.fresh()
  }
  const identity = () => proposalIdentity(options.conversationId)
  const port: AgentPort = {
    hash: proposalFingerprint,
    identity,
    async read(request, signal, byteBudget, tokenBudget) {
      reset()
      const { host, scope: chosen } = word()
      const scope = requestedScope(chosen, request)
      if (!host.supportedScopes.includes(scope.mode)) throw new PlanningFailure('proposal_unsupported')
      if (scope.page && !host.features?.includes('pages')) throw new ContextFailure('pages_unavailable')
      const acquired = await acquireDocument({
        port: host,
        scope,
        query: options.query,
        signal,
        planning: options.planning,
        local: options.allowInsertion && scope.mode === 'selection' && !scope.keyword ? 'draft' : undefined,
        observed: snapshot => {
          if (chosen.mode === 'document' && snapshot.story !== 'body') throw new AgentFailure('permission_denied')
          options.observed(snapshot)
        },
      })
      const read = agentReadResult(acquired, byteBudget, tokenBudget)
      live = acquired
      sources = read.sources
      return read.result
    },
    async navigate(label, signal, position = 'select') {
      const source = sources.find(s => s.label === label)
      if (!source) throw new PlanningFailure('proposal_stale')
      navigating = true
      try {
        await word().host.navigate(source, signal, position)
      } finally {
        navigating = false
        reset()
      }
      return { status: position === 'select' ? 'selected' : 'cursor_placed', position, label, requiresFreshRead: true }
    },
    async inspectTable(signal) {
      reset()
      const { host, scope } = word()
      if (scope.mode !== 'selection') throw new AgentFailure('permission_denied')
      live = await acquireDocument({
        port: host,
        scope,
        query: '',
        signal,
        planning: true,
        local: 'cell',
        observed: options.observed,
      })
      const cell = live.requirePlan().targets[0]
      if (cell?.local?.kind !== 'cell') throw new PlanningFailure('proposal_unsupported')
      return {
        targetId: cell.reference.id,
        row: cell.local.row + 1,
        column: cell.local.column + 1,
        rows: cell.local.rows,
        columns: cell.local.columns,
        text: cell.reference.expectedText,
      }
    },
    async properties(signal) {
      const { host } = word()
      if (!host.readProperties) throw new AgentFailure('unsupported')
      return host.readProperties(signal)
    },
    async comments(signal, byteBudget) {
      const { host, scope } = word()
      if (!host.readComments) throw new AgentFailure('unsupported')
      const result = await host.readComments(scope, signal, byteBudget)
      return { ...result, count: result.comments.length }
    },
    async plan(signal) {
      return current(signal).requirePlan()
    },
    fromModel(output, signal) {
      return current(signal).fromModel(output, identity())
    },
    async preview(plan, snapshot, signal) {
      if (current(signal).snapshot !== snapshot) throw new AgentFailure('agent_stale')
      await fresh()
      if (current(signal).snapshot !== snapshot) throw new AgentFailure('agent_stale')
      options.install(plan, snapshot)
      return {
        ...proposalReference(plan),
        changes: plan.order.length,
        status: plan.order.length ? 'proposed' : 'unchanged',
      }
    },
    async execute(reference, signal) {
      current(signal)
      await fresh()
      if (signal.aborted) throw new AgentFailure('cancelled')
      return options.execute(reference, signal)
    },
  }
  return {
    port,
    fresh,
    reset,
    get navigating() {
      return navigating
    },
  }
}
