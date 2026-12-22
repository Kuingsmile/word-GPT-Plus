import { z } from 'zod'

import type { ProposalReview } from './edit-planning.ts'
import {
  type EditPlan,
  planEditProposal,
  type PlannedChange,
  type PlanningHash,
  type PlanningSnapshot,
  proposalLimits,
} from './edit-planning.ts'
import type { Cancellation } from './ports.ts'
import { cloneJson, FingerprintSchema, IdSchema, parseContract, TimestampSchema, unique } from './validation.ts'

export const ExecutionCodeSchema = z.enum([
  'ok',
  'unchanged',
  'pending',
  'dispatched',
  'cancelled',
  'permission_denied',
  'approval_required',
  'stale_target',
  'protected_content',
  'unsupported',
  'sync_failed',
  'postcondition_failed',
  'receipt_failed',
  'duplicate_invocation',
  'recovery_unavailable',
  'tracking_conflict',
  'tracking_cleanup_failed',
])
export type ExecutionCode = z.infer<typeof ExecutionCodeSchema>
export class ExecutionFailure extends Error {
  readonly code: ExecutionCode
  constructor(code: ExecutionCode) {
    super(code)
    this.code = code
  }
}
export const ExecutionResultSchema = z
  .strictObject({
    status: z.enum(['applied', 'failed', 'unknown']),
    code: ExecutionCodeSchema,
    dispatched: z.boolean(),
    syncFailed: z.boolean(),
    before: FingerprintSchema.nullable(),
    after: FingerprintSchema.nullable(),
  })
  .refine(v => v.status !== 'applied' || (v.dispatched && v.before !== null && v.after !== null))
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>
export const TrackingReportSchema = z.strictObject({
  original: z.enum(['Off', 'TrackAll', 'TrackMineOnly']),
  cleanup: z.enum(['pending', 'unchanged', 'restored', 'external_change', 'failed']),
})
export type TrackingReport = z.infer<typeof TrackingReportSchema>
/** Live-only revision metadata. Never stored in receipts, history or provider context. */
export interface NativeRevision {
  changeId: string
  index: number
  type: 'Added' | 'Deleted'
  text: string
  author: string
  date: string
}
/** Content-free, inert history. Even an exported receipt cannot provide a native inverse handle. */
export const ExecutionReceiptSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('edit_execution_receipt'),
  id: IdSchema,
  conversationId: IdSchema,
  runId: IdSchema,
  proposalId: IdSchema,
  proposalVersion: z.number().int().min(1),
  contentFingerprint: FingerprintSchema,
  direction: z.enum(['apply', 'inverse', 'accept_revisions', 'reject_revisions']),
  tracking: TrackingReportSchema.optional(),
  parentReceiptId: IdSchema.nullable(),
  at: TimestampSchema,
  outcome: z.enum(['planned', 'completed', 'noop', 'failed', 'partial', 'cancelled', 'unknown']),
  code: ExecutionCodeSchema,
  recovery: z.literal('native_undo_or_saved_copy'),
  operations: z
    .array(
      z.strictObject({
        changeId: IdSchema,
        status: z.enum(['planned', 'applied', 'failed', 'unknown']),
        code: ExecutionCodeSchema,
        dispatched: z.boolean(),
        syncFailed: z.boolean(),
        before: FingerprintSchema.nullable(),
        after: FingerprintSchema.nullable(),
      }),
    )
    .max(proposalLimits.changes)
    .refine(v => unique(v.map(o => o.changeId))),
})
export type ExecutionReceipt = z.infer<typeof ExecutionReceiptSchema>
export type ExecutionGuard = () => void
export interface EditExecutionSession {
  /** Stable live Word identities for ordering overlapping undos. Never copied into a receipt. */
  readonly affectedParagraphIds?: readonly string[]
  readonly recoverySupported?: boolean
  readonly trackingReport?: TrackingReport
  readonly revisions?: NativeRevision[]
  finishTracking?(): Promise<void>
  navigateRevision?(changeId: string, index: number, guard: ExecutionGuard): Promise<void>
  reviewRevisions?(
    change: PlannedChange,
    action: 'accept' | 'reject',
    guard: ExecutionGuard,
    beforeDispatch: () => Promise<void>,
  ): Promise<ExecutionResult>
  apply(change: PlannedChange, guard: ExecutionGuard, beforeDispatch: () => Promise<void>): Promise<ExecutionResult>
  inverse(change: PlannedChange, guard: ExecutionGuard, beforeDispatch: () => Promise<void>): Promise<ExecutionResult>
}
/** Acquires live Word ranges and serializes document writes. */
export interface EditExecutionPort {
  withExecution<T>(
    plan: EditPlan,
    snapshot: PlanningSnapshot,
    guard: ExecutionGuard,
    work: (session: EditExecutionSession) => Promise<T>,
  ): Promise<T>
  withRecovery<T>(session: EditExecutionSession, guard: ExecutionGuard, work: () => Promise<T>): Promise<T>
  /** Queue host handle cleanup when a live action is consumed, superseded or no longer authorized. */
  releaseSession?(session: EditExecutionSession): void
}
export interface ExecutionAuthority {
  signal: Cancellation
  /** Application-owned, synchronous and rechecked after every awaited phase and before dispatch. */
  permitted(): boolean
  current(): boolean
}
export interface ExecutorOptions {
  hash: PlanningHash
  id(): string
  clock(): string
  /** Must settle before a write. The dispatch record is pessimistically unknown until readback. */
  save(receipt: ExecutionReceipt): Promise<void>
  yieldBetweenOperations?(): Promise<void>
  changed?(receipt: ExecutionReceipt): void
}
const invocations = new WeakMap<ProposalReview, Promise<ExecutionReceipt>>()
function codeFor(error: unknown): ExecutionCode {
  const code = ExecutionCodeSchema.safeParse(error instanceof Error ? Reflect.get(error, 'code') : null)
  return code.success ? code.data : 'stale_target'
}
const copy = (receipt: ExecutionReceipt) => cloneJson(receipt)

interface LiveAction {
  kind: 'inverse' | 'revisions'
  session: EditExecutionSession
  plan: EditPlan
}

/** Only a live review object can supply approval. Serialized lifecycle/receipts are never inputs. */
export class GuardedEditExecutor {
  private readonly actions = new Map<string, LiveAction>()
  private epoch = 0
  private readonly port: EditExecutionPort
  private readonly options: ExecutorOptions
  constructor(port: EditExecutionPort, options: ExecutorOptions) {
    this.port = port
    this.options = options
  }
  /** A saved receipt carries no authority. Keep native witnesses only while its action is reachable. */
  forgetAction(id: string): void {
    const action = this.actions.get(id)
    if (action) this.port.releaseSession?.(action.session)
    this.actions.delete(id)
  }
  forgetActions(): void {
    this.epoch++
    for (const { session } of this.actions.values()) this.port.releaseSession?.(session)
    this.actions.clear()
  }
  apply(review: ProposalReview, snapshot: PlanningSnapshot, authority: ExecutionAuthority): Promise<ExecutionReceipt> {
    const previous = invocations.get(review)
    if (previous) return previous.then(copy)
    const operation = this.execute(review, snapshot, authority)
    invocations.set(review, operation)
    return operation.then(copy)
  }
  private guard(authority: ExecutionAuthority): void {
    if (authority.signal.aborted) throw new ExecutionFailure('cancelled')
    if (!authority.current()) throw new ExecutionFailure('stale_target')
    if (!authority.permitted()) throw new ExecutionFailure('permission_denied')
  }
  private receipt(
    plan: EditPlan,
    direction: ExecutionReceipt['direction'],
    parentReceiptId: string | null,
  ): ExecutionReceipt {
    return copy({
      schemaVersion: 1,
      kind: 'edit_execution_receipt',
      id: this.options.id(),
      conversationId: plan.proposal.conversationId,
      runId: plan.proposal.runId,
      proposalId: plan.proposal.id,
      proposalVersion: plan.proposal.version,
      contentFingerprint: plan.contentFingerprint,
      direction,
      parentReceiptId,
      at: this.options.clock(),
      outcome: 'planned',
      code: 'pending',
      recovery: 'native_undo_or_saved_copy',
      operations: plan.proposal.changes.map(c => ({
        changeId: c.id,
        status: 'planned',
        code: plan.noops.includes(c.id) ? 'unchanged' : 'pending',
        dispatched: false,
        syncFailed: false,
        before: null,
        after: null,
      })),
    })
  }
  private async save(receipt: ExecutionReceipt): Promise<void> {
    this.options.changed?.(copy(receipt))
    try {
      await this.options.save(copy(receipt))
    } catch {
      throw new ExecutionFailure('receipt_failed')
    }
  }
  private async run(
    session: EditExecutionSession,
    plan: EditPlan,
    receipt: ExecutionReceipt,
    guard: ExecutionGuard,
  ): Promise<void> {
    const order = receipt.direction === 'inverse' ? [...plan.order].reverse() : plan.order
    for (const [index, changeId] of order.entries()) {
      const operation = receipt.operations.find(o => o.changeId === changeId)!
      try {
        if (index) await this.options.yieldBetweenOperations?.()
        guard()
        const change = plan.proposal.changes.find(c => c.id === changeId)!
        const dispatch = async () => {
          guard()
          Object.assign(operation, { status: 'unknown', code: 'dispatched', dispatched: true })
          if (session.trackingReport) receipt.tracking = session.trackingReport
          await this.save(receipt)
          guard()
        }
        const result = parseContract(
          ExecutionResultSchema,
          receipt.direction === 'accept_revisions' || receipt.direction === 'reject_revisions'
            ? await session.reviewRevisions!(
                change,
                receipt.direction === 'accept_revisions' ? 'accept' : 'reject',
                guard,
                dispatch,
              )
            : await session[receipt.direction === 'inverse' ? 'inverse' : 'apply'](change, guard, dispatch),
        )
        Object.assign(operation, result)
        await this.save(receipt)
        if (result.status !== 'applied' || result.syncFailed) {
          receipt.code = result.code
          break
        }
      } catch (error) {
        const code = codeFor(error)
        // An unexpected exception after dispatch never becomes a claim of no mutation.
        if (operation.status !== 'applied')
          Object.assign(operation, { status: operation.dispatched ? 'unknown' : 'failed', code })
        receipt.code = code
        break
      }
    }
  }
  private finish(receipt: ExecutionReceipt, plan: EditPlan): void {
    const relevant = receipt.operations.filter(o => !plan.noops.includes(o.changeId))
    const applied = relevant.filter(o => o.status === 'applied').length
    receipt.outcome = relevant.some(o => o.status === 'unknown')
      ? 'unknown'
      : !relevant.length
        ? receipt.code === 'pending'
          ? 'noop'
          : 'failed'
        : applied === relevant.length
          ? 'completed'
          : applied
            ? 'partial'
            : receipt.code === 'cancelled'
              ? 'cancelled'
              : 'failed'
    if (receipt.code === 'pending') receipt.code = receipt.outcome === 'noop' ? 'unchanged' : 'ok'
    receipt.at = this.options.clock()
  }
  private async execute(
    review: ProposalReview,
    snapshot: PlanningSnapshot,
    authority: ExecutionAuthority,
  ): Promise<ExecutionReceipt> {
    const epoch = this.epoch
    const original = review.view.plan
    const receipt = this.receipt(original, 'apply', null)
    let session: EditExecutionSession | null = null
    try {
      const plan = await planEditProposal(original.proposal, snapshot, this.options.hash, authority.signal)
      // Compare the reconstructed plan with the live approval once, then guard by identity.
      const stillApproved = review.approvedWhile(plan)
      const guard = () => {
        this.guard(authority)
        if (epoch !== this.epoch || !stillApproved()) throw new ExecutionFailure('approval_required')
      }
      if (plan.status !== 'noop') guard()
      await this.save(receipt)
      if (plan.status !== 'noop')
        await this.port.withExecution(plan, snapshot, guard, async acquired => {
          session = acquired
          try {
            await this.run(acquired, plan, receipt, guard)
          } finally {
            await acquired.finishTracking?.()
            if (acquired.trackingReport) {
              receipt.tracking = acquired.trackingReport
              if (receipt.code === 'pending' && ['external_change', 'failed'].includes(receipt.tracking.cleanup))
                receipt.code = receipt.tracking.cleanup === 'failed' ? 'tracking_cleanup_failed' : 'tracking_conflict'
            }
          }
        })
    } catch (error) {
      receipt.code = codeFor(error)
    }
    this.finish(receipt, original)
    // Persist before offering any inverse. A failed journal is a stop, never a write retry.
    try {
      await this.save(receipt)
    } catch {
      receipt.code = 'receipt_failed'
      this.options.changed?.(copy(receipt))
    }
    if (session) {
      const live: EditExecutionSession = session
      // Stop can arrive after the final dispatch. A verified, journaled change still needs
      // a way back. Any inverse requires its own new authority and Word target checks.
      const retain =
        receipt.outcome === 'completed' && receipt.code === 'ok' && epoch === this.epoch && authority.current()
      const kind = live.recoverySupported !== false ? 'inverse' : live.revisions?.length ? 'revisions' : null
      if (retain && kind) this.actions.set(receipt.id, { kind, session: live, plan: original })
      else this.port.releaseSession?.(live)
    }
    review.settleExecution(
      original.contentFingerprint,
      receipt.outcome === 'completed'
        ? 'applied'
        : receipt.operations.some(o => o.status === 'applied')
          ? 'partially_applied'
          : 'stale',
    )
    return copy(receipt)
  }
  canRecover(id: string): boolean {
    return this.actions.get(id)?.kind === 'inverse' && !this.hasNewerEdits(id)
  }
  hasNewerEdits(id: string): boolean {
    const live = this.actions.get(id)
    if (live?.kind !== 'inverse' || !live.session.affectedParagraphIds?.length) return false
    const affected = new Set(live.session.affectedParagraphIds)
    let newer = false
    for (const action of this.actions.values()) {
      if (action === live) newer = true
      else if (newer && action.session.affectedParagraphIds?.some(p => affected.has(p))) return true
    }
    return false
  }
  revisions(id: string): NativeRevision[] {
    const live = this.actions.get(id)
    return live?.kind === 'revisions' ? (live.session.revisions ?? []).map(r => ({ ...r })) : []
  }
  async navigateRevision(id: string, changeId: string, index: number, authority: ExecutionAuthority): Promise<void> {
    const live = this.actions.get(id)
    if (live?.kind !== 'revisions' || !live.session.navigateRevision) throw new ExecutionFailure('recovery_unavailable')
    const guard = () => {
      this.guard(authority)
      if (this.actions.get(id) !== live) throw new ExecutionFailure('recovery_unavailable')
    }
    await this.port.withRecovery(live.session, guard, () => live.session.navigateRevision!(changeId, index, guard))
  }
  async reviewRevisions(
    id: string,
    action: 'accept' | 'reject',
    authority: ExecutionAuthority,
  ): Promise<ExecutionReceipt> {
    return this.followUp(id, action === 'accept' ? 'accept_revisions' : 'reject_revisions', authority)
  }
  async inverse(id: string, authority: ExecutionAuthority): Promise<ExecutionReceipt> {
    return this.followUp(id, 'inverse', authority)
  }
  private async followUp(
    id: string,
    direction: Exclude<ExecutionReceipt['direction'], 'apply'>,
    authority: ExecutionAuthority,
  ): Promise<ExecutionReceipt> {
    const live = this.actions.get(id)
    if (
      !live ||
      (direction === 'inverse' ? !this.canRecover(id) : live.kind !== 'revisions' || !live.session.reviewRevisions)
    )
      throw new ExecutionFailure('recovery_unavailable')
    this.guard(authority)
    const receipt = this.receipt(live.plan, direction, id)
    this.actions.delete(id)
    const epoch = this.epoch
    const guard = () => {
      this.guard(authority)
      if (epoch !== this.epoch) throw new ExecutionFailure('recovery_unavailable')
    }
    try {
      await this.save(receipt)
      await this.port.withRecovery(live.session, guard, () => this.run(live.session, live.plan, receipt, guard))
    } catch (error) {
      receipt.code = codeFor(error)
    } finally {
      this.port.releaseSession?.(live.session)
    }
    this.finish(receipt, live.plan)
    try {
      await this.save(receipt)
    } catch {
      receipt.code = 'receipt_failed'
      this.options.changed?.(copy(receipt))
    }
    return copy(receipt)
  }
}
