import {
  type EditExecutionSession,
  type EditPlan,
  ExecutionFailure,
  type ExecutionGuard,
  type ExecutionResult,
  type PlannedChange,
  type PlanningSnapshot,
} from '@word-gpt-plus/core'

import { organize } from './apply-format.ts'
import { applyText } from './apply-text.ts'
import { NativeEditContext } from './edit-context.ts'
import { insertContent } from './insert-content.ts'
import { moveParagraph } from './move-paragraph.ts'
import { type NativeWriteSeed } from './native-targets.ts'
import { navigateRevision, reviewRevisions } from './review-revisions.ts'

const documentTails = new WeakMap<Office.Document, Promise<void>>()
export async function serializeDocument<T>(document: Office.Document, work: () => Promise<T>): Promise<T> {
  const result = (documentTails.get(document) ?? Promise.resolve()).then(work)
  documentTails.set(
    document,
    result.then(
      () => undefined,
      () => undefined,
    ),
  )
  return await result
}

/** The only mutation entry points exposed to core. Session handles never enter a receipt. */
export class NativeEditSession implements EditExecutionSession {
  private readonly context: NativeEditContext
  constructor(
    readonly seed: NativeWriteSeed,
    plan: EditPlan,
    snapshot: PlanningSnapshot,
  ) {
    this.context = new NativeEditContext(seed, plan, snapshot)
  }
  get recoverySupported() {
    return this.context.recoverySupported
  }
  get affectedParagraphIds() {
    return [...this.context.states.values()].map(state => state.id)
  }
  get trackingReport() {
    return this.context.trackingReport
  }
  get revisions() {
    return this.context.revisions
  }
  acquire(guard: ExecutionGuard) {
    return this.context.acquire(guard)
  }
  release() {
    return this.context.release()
  }
  finishTracking() {
    return this.context.finishTracking()
  }
  apply(change: PlannedChange, guard: ExecutionGuard, dispatch: () => Promise<void>): Promise<ExecutionResult> {
    this.seed.check()
    if (change.suggestion.operation === 'insert_content') return insertContent(this.context, change, guard, dispatch)
    if (change.suggestion.operation === 'organize') return organize(this.context, change, guard, dispatch)
    if (change.suggestion.operation === 'move_paragraph') return moveParagraph(this.context, change, guard, dispatch)
    return applyText(this.context, change, false, guard, dispatch)
  }

  inverse(change: PlannedChange, guard: ExecutionGuard, dispatch: () => Promise<void>): Promise<ExecutionResult> {
    if (!this.recoverySupported) throw new ExecutionFailure('recovery_unavailable')
    return applyText(this.context, change, true, guard, dispatch)
  }

  navigateRevision(changeId: string, index: number, guard: ExecutionGuard) {
    return navigateRevision(this.context, changeId, index, guard)
  }
  reviewRevisions(
    change: PlannedChange,
    action: 'accept' | 'reject',
    guard: ExecutionGuard,
    dispatch: () => Promise<void>,
  ) {
    return reviewRevisions(this.context, change, action, guard, dispatch)
  }
}
