import {
  type EditExecutionSession,
  type EditPlan,
  ExecutionFailure,
  type ExecutionGuard,
  type PlanningSnapshot,
} from '@word-gpt-plus/core'

import { documentAccess } from './capabilities.ts'
import type { Observation } from './context-witness.ts'
import { NativeEditSession, serializeDocument } from './edit-execution.ts'
import type { OfficeReport } from './types.ts'

export type Enqueue = <T>(work: () => Promise<T>, signal?: AbortSignal) => Promise<T>

export function checkExecutionSupport(report: OfficeReport | null, plan: EditPlan) {
  if (!report || !documentAccess(report).features.includes('execution')) throw new ExecutionFailure('unsupported')
  if (
    plan.proposal.changes.some(c => c.textSpan !== undefined) &&
    !report.apiFacts.some(f => f.id === 'C31' && f.available)
  )
    throw new ExecutionFailure('unsupported')
  if (plan.proposal.tracking === 'native' && !report.apiFacts.some(f => f.id === 'C12' && f.available))
    throw new ExecutionFailure('unsupported')
  if (
    plan.proposal.changes.some(c => c.suggestion.operation === 'organize') &&
    (!report.apiFacts.some(f => f.id === 'C26' && f.available) ||
      plan.proposal.changes.some(c => c.suggestion.operation !== 'organize'))
  )
    throw new ExecutionFailure('unsupported')
  if (
    plan.proposal.changes.some(c => c.suggestion.operation === 'insert_content') &&
    !report.apiFacts.some(f => f.id === 'C25' && f.available)
  )
    throw new ExecutionFailure('unsupported')
  if (
    (plan.proposal.changes.some(c => c.suggestion.operation === 'move_paragraph') &&
      !report.apiFacts.some(f => f.id === 'C27' && f.available)) ||
    (plan.proposal.changes.some(c => c.suggestion.operation === 'replace_cell') &&
      !report.apiFacts.some(f => f.id === 'C28' && f.available))
  )
    throw new ExecutionFailure('unsupported')
}

/** Live handles are owned here, independently from the observation used by the next read. */
export class WriteSessions {
  private writeSessions = new Set<NativeEditSession>()
  private disposed = false
  constructor(
    private readonly enqueue: Enqueue,
    private readonly cleanup: Enqueue,
  ) {}
  async execute<T>(
    plan: EditPlan,
    snapshot: PlanningSnapshot,
    observation: Observation,
    guard: ExecutionGuard,
    work: (session: EditExecutionSession) => Promise<T>,
  ) {
    return await this.enqueue(() =>
      serializeDocument(observation.document, async () => {
        guard()
        if (this.writeSessions.size >= 64) throw new ExecutionFailure('unsupported')
        const session = new NativeEditSession(
          {
            document: observation.document,
            url: observation.url,
            root: observation.root,
            selection: observation.selection,
            targets: new Map(snapshot.targets.map(t => [t.reference.id, observation.witnesses.get(t.ordinal)!.range])),
            guards: [
              ...observation.guards.map(g => ({ range: g.range, expectedText: g.text, level: g.level })),
              ...[...observation.witnesses.entries()].flatMap(([ordinal, w]) => {
                const block = observation.snapshot.blocks.find(b => b.ordinal === ordinal)!
                return [
                  { range: w.range, expectedText: w.text, rich: w.rich },
                  ...(w.before ? [{ range: w.before, expectedText: block.before, edge: 'suffix' as const }] : []),
                  ...(w.after ? [{ range: w.after, expectedText: block.after, edge: 'prefix' as const }] : []),
                ]
              }),
            ],
            check: guard,
          },
          plan,
          snapshot,
        )
        this.writeSessions.add(session)
        try {
          await session.acquire(guard)
        } catch (error) {
          await session.release().catch(() => {})
          this.writeSessions.delete(session)
          throw error
        }
        return await work(session)
      }),
    )
  }

  async withRecovery<T>(session: EditExecutionSession, guard: ExecutionGuard, work: () => Promise<T>): Promise<T> {
    if (!(session instanceof NativeEditSession) || this.disposed || !this.writeSessions.has(session))
      throw new ExecutionFailure('recovery_unavailable')
    return await this.enqueue(() =>
      serializeDocument(session.seed.document, async () => {
        guard()
        return await work()
      }),
    )
  }
  releaseSession(session: EditExecutionSession): void {
    if (!(session instanceof NativeEditSession) || !this.writeSessions.delete(session)) return
    // Use the same host queue as writes. Superseding a review cannot untrack ranges mid-batch.
    void this.cleanup(() => session.release()).catch(() => {})
  }

  dispose() {
    this.disposed = true
    for (const session of this.writeSessions) this.releaseSession(session)
  }
}
