import {
  type Cancellation,
  ContextFailure,
  type ContextScope,
  type EditExecutionPort,
  type EditExecutionSession,
  type EditPlan,
  ExecutionFailure,
  type ExecutionGuard,
  type GroundedSource,
  type InvalidationReason,
  type LocalPlanningRequest,
  type PlanningSnapshot,
  type ProposalReadPort,
  type SourcePosition,
  type StructuralSnapshot,
  type StructuralWordPort,
  type WordFeature,
} from '@word-gpt-plus/core'

import { documentAccess } from './capabilities.ts'
import { captureObservation } from './context-reader.ts'
import {
  checkObservation,
  type Observation,
  sourceWitness,
  trackedRanges,
  verifyObservation,
  verifyPlanningPositions,
} from './context-witness.ts'
import { documentComments, documentProperties } from './document-metadata.ts'
import { readPlanningTargets } from './read-targets.ts'
import type { OfficeReport } from './types.ts'
import { checkExecutionSupport, type Enqueue, WriteSessions } from './write-sessions.ts'

/** Production read/navigation port. Proxies stay private and only survive as bounded session-local witnesses. */
export class ProductionStructuralWordPort implements StructuralWordPort, ProposalReadPort, EditExecutionPort {
  readonly adapterKind = 'production' as const
  private epoch = 0
  private observation: Observation | null = null
  private planningSnapshot: PlanningSnapshot | null = null
  private readonly writes: WriteSessions
  features: WordFeature[] = []
  private report: OfficeReport | null = null
  private listeners = new Set<(reason?: InvalidationReason) => void>()
  private disposed = false
  private registeredDocument: Office.Document | null = null
  private registerPromise: Promise<void> | null = null
  // Word also emits selection events for our own navigation and writes. Verify the
  // selected range before discarding it. Other scopes are independent of the caret.
  private changed = () => {
    const observation = this.observation
    if (!observation || observation.snapshot.scope.mode !== 'selection') return
    const target = observation.selection ?? observation.witnesses.get(0)?.range
    if (!target) return
    const invalidate = () => {
      if (this.observation === observation) this.invalidate('selection')
    }
    void this.enqueue(async () => {
      if (this.observation !== observation) return
      await Word.run(target, async context => {
        const position = context.document.getSelection().compareLocationWith(target)
        await context.sync()
        if (position.value !== 'Equal') invalidate()
      })
    }).catch(invalidate)
  }
  supportedScopes: ContextScope['mode'][] = []
  planningAvailable = false
  constructor(
    private readonly enqueue: Enqueue,
    private readonly cleanup: Enqueue = enqueue,
  ) {
    this.writes = new WriteSessions(enqueue, cleanup)
  }
  configureScopes(report: OfficeReport): void {
    const changed = this.report !== null && JSON.stringify(this.report) !== JSON.stringify(report)
    this.report = structuredClone(report)
    const access = documentAccess(report)
    this.features = access.features
    this.supportedScopes = access.supportedScopes
    this.planningAvailable = access.planningAvailable
    if (changed) this.invalidate()
  }
  subscribeInvalidation(listener: (reason?: InvalidationReason) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  invalidate(reason: InvalidationReason = 'host'): void {
    this.clearObservation()
    for (const listener of this.listeners) listener(reason)
  }
  private clearObservation(): void {
    this.epoch++
    this.planningSnapshot = null
    const previous = this.observation
    this.observation = null
    if (previous) this.release(previous)
  }
  private release(observation: Observation): void {
    this.releaseRanges(trackedRanges(observation))
  }
  private releaseRanges(ranges: Word.Range[]): void {
    if (!ranges.length) return
    void this.cleanup(() =>
      Word.run(ranges, async context => {
        for (const range of ranges) range.untrack()
        await context.sync()
      }),
    ).catch(() => {
      /* Invalid host handles are already fenced; cleanup cannot restore authority. */
    })
  }
  private check(signal: Cancellation, epoch: number): void {
    if (signal.aborted) throw new ContextFailure('cancelled')
    if (this.disposed || epoch !== this.epoch) throw new ContextFailure('context_stale')
  }
  private async register(): Promise<void> {
    if (typeof Office === 'undefined' || typeof Word === 'undefined') throw new ContextFailure('context_unavailable')
    const document = Office.context.document
    if (this.registeredDocument === document) return
    if (this.registerPromise) return await this.registerPromise
    if (this.registeredDocument) {
      this.registeredDocument.removeHandlerAsync(
        Office.EventType.DocumentSelectionChanged,
        { handler: this.changed },
        () => {},
      )
      this.registeredDocument = null
      this.clearObservation()
    }
    this.registerPromise = new Promise<void>((resolve, reject) => {
      if (typeof document.addHandlerAsync !== 'function') {
        reject(new ContextFailure('context_unavailable'))
        return
      }
      let settled = false
      const timer = setTimeout(() => {
        settled = true
        reject(new ContextFailure('context_unavailable'))
      }, 5000)
      document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, this.changed, result => {
        clearTimeout(timer)
        if (
          settled ||
          result.status !== Office.AsyncResultStatus.Succeeded ||
          this.disposed ||
          Office.context.document !== document
        ) {
          if (result.status === Office.AsyncResultStatus.Succeeded)
            document.removeHandlerAsync(Office.EventType.DocumentSelectionChanged, { handler: this.changed }, () => {})
          reject(new ContextFailure('context_unavailable'))
          return
        }
        settled = true
        this.registeredDocument = document
        resolve()
      })
    })
    try {
      await this.registerPromise
    } finally {
      this.registerPromise = null
    }
  }
  async read(
    scope: ContextScope,
    query: string,
    signal: Cancellation,
    local?: LocalPlanningRequest,
  ): Promise<StructuralSnapshot> {
    const requested = { ...scope }
    if (
      !this.supportedScopes.includes(requested.mode) ||
      (requested.page !== undefined &&
        (!this.features.includes('pages') || !['document', 'section'].includes(requested.mode))) ||
      (local && requested.mode !== 'selection') ||
      (local === 'cell' && !this.report?.apiFacts.some(f => f.id === 'C28' && f.available))
    )
      throw new ContextFailure('context_unavailable')
    await this.register()
    this.clearObservation()
    const epoch = this.epoch
    return await this.enqueue(async () => {
      this.check(signal, epoch)

      const captured = await captureObservation(
        requested,
        query,
        local,
        epoch,
        () => this.check(signal, epoch),
        ranges => this.releaseRanges(ranges),
        this.features.includes('pages'),
      )
      try {
        this.check(signal, epoch)
        this.observation = captured
        return structuredClone(captured.snapshot)
      } catch (error) {
        this.release(captured)
        throw error
      }
    }, signal as AbortSignal).catch(error => {
      throw error instanceof ContextFailure ? error : new ContextFailure('context_unavailable')
    })
  }
  async assertFresh(snapshot: StructuralSnapshot, signal: Cancellation): Promise<void> {
    const observation = this.observation
    if (!observation || snapshot.id !== observation.snapshot.id || snapshot.version !== observation.snapshot.version)
      throw new ContextFailure('context_stale')

    await this.enqueue(
      () => verifyObservation(observation, () => this.check(signal, observation.epoch)),
      signal as AbortSignal,
    ).catch(error => {
      throw error instanceof ContextFailure ? error : new ContextFailure('context_stale')
    })
  }
  private async metadata<T>(
    feature: WordFeature,
    signal: Cancellation,
    read: (host: Word.Document, sync: () => Promise<void>) => Promise<T>,
  ) {
    if (!this.features.includes(feature)) throw new ContextFailure('context_unavailable')
    await this.register()
    const epoch = this.epoch,
      owner = Office.context.document,
      url = owner.url
    return this.enqueue(async () => {
      this.check(signal, epoch)
      return Word.run(async context =>
        read(context.document, async () => {
          this.check(signal, epoch)
          await context.sync()
          this.check(signal, epoch)
          if (Office.context.document !== owner || owner.url !== url) throw new ContextFailure('context_stale')
        }),
      )
    }, signal as AbortSignal)
  }
  readProperties(signal: Cancellation) {
    return this.metadata('properties', signal, documentProperties)
  }
  readComments(scope: ContextScope, signal: Cancellation, byteBudget: number) {
    if (!this.supportedScopes.includes(scope.mode)) throw new ContextFailure('context_unavailable')
    return this.metadata('comments', signal, (host, sync) => documentComments(host, scope, sync, byteBudget))
  }
  async navigateHeading(snapshot: StructuralSnapshot, ordinal: number, signal: Cancellation): Promise<void> {
    await this.assertFresh(snapshot, signal)
    const observation = this.observation
    const heading = observation?.guards.find(g => g.ordinal === ordinal)
    if (
      !observation ||
      !heading ||
      !snapshot.outline.some(
        h => h.ordinal === ordinal && h.level === heading.level && h.title === heading.text.slice(0, 256),
      )
    )
      throw new ContextFailure('context_stale')

    await this.select(observation, heading.range, signal)
  }
  private async select(
    observation: Observation,
    range: Word.Range,
    signal: Cancellation,
    position: SourcePosition = 'select',
  ) {
    await this.enqueue(async () => {
      checkObservation(observation, () => this.check(signal, observation.epoch))
      await Word.run(range, async context => {
        this.check(signal, observation.epoch)
        range.select(position === 'start' ? 'Start' : position === 'end' ? 'End' : 'Select')
        await context.sync()
      })
      // Retire the old selection while navigation is still active. Word can deliver
      // its selection event later, after the agent has already resumed.
      if (
        this.observation === observation &&
        observation.snapshot.scope.mode === 'selection' &&
        (position !== 'select' || observation.selection)
      )
        this.invalidate('selection')
    }, signal as AbortSignal)
  }
  async readForProposal(
    scope: ContextScope,
    query: string,
    signal: Cancellation,
    local?: LocalPlanningRequest,
  ): Promise<PlanningSnapshot> {
    if (scope.strategy === 'complete') throw new ContextFailure('context_unavailable')
    const evidence = await this.read(scope, query, signal, local)
    const observation = this.observation
    const report = this.report
    if (!observation || observation.snapshot.id !== evidence.id || !report)
      throw new ContextFailure('context_unavailable')

    const check = () => checkObservation(observation, () => this.check(signal, observation.epoch))
    const snapshot = await this.enqueue(
      () => readPlanningTargets(observation, report, signal, check),
      signal as AbortSignal,
    )
    check()
    this.planningSnapshot = snapshot
    return structuredClone(snapshot)
  }
  async assertPlanningFresh(snapshot: PlanningSnapshot, signal: Cancellation) {
    const captured = this.planningSnapshot
    if (!captured || captured.fingerprint !== snapshot.fingerprint || captured.evidence.id !== snapshot.evidence.id)
      throw new ContextFailure('context_stale')
    await this.assertFresh(captured.evidence, signal)
    const observation = this.observation
    if (!observation) throw new ContextFailure('context_stale')
    // assertFresh has already compared the live selection and tracked witness in one batch.
    if (captured.evidence.scope.mode === 'selection') return

    await this.enqueue(
      () => verifyPlanningPositions(observation, captured.targets, () => this.check(signal, observation.epoch)),
      signal as AbortSignal,
    )
  }
  async navigate(reference: GroundedSource, signal: Cancellation, position?: SourcePosition) {
    const observation = this.observation
    if (!observation) throw new ContextFailure('context_stale')
    const range = sourceWitness(observation, reference)
    await this.assertFresh(observation.snapshot, signal)
    await this.select(observation, range, signal, position)
  }
  /** Native proxies are captured only from this exact live proposal acquisition, then independently reread. */
  async withExecution<T>(
    plan: EditPlan,
    snapshot: PlanningSnapshot,
    guard: ExecutionGuard,
    work: (session: EditExecutionSession) => Promise<T>,
  ): Promise<T> {
    checkExecutionSupport(this.report, plan)
    const signal = {
      get aborted() {
        guard()
        return false
      },
    }
    await this.assertPlanningFresh(snapshot, signal)
    const observation = this.observation
    if (!observation) throw new ExecutionFailure('stale_target')

    return this.writes.execute(
      plan,
      snapshot,
      observation,
      () => {
        guard()
        if (this.disposed || this.observation !== observation) throw new ExecutionFailure('stale_target')
      },
      work,
    )
  }
  withRecovery<T>(session: EditExecutionSession, guard: ExecutionGuard, work: () => Promise<T>) {
    return this.writes.withRecovery(session, guard, work)
  }
  releaseSession(session: EditExecutionSession) {
    this.writes.releaseSession(session)
  }
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.writes.dispose()
    this.invalidate()
    this.listeners.clear()
    this.registeredDocument?.removeHandlerAsync(
      Office.EventType.DocumentSelectionChanged,
      { handler: this.changed },
      () => {},
    )
    this.registeredDocument = null
  }
}
