import {
  type ExecutionAuthority,
  ExecutionFailure,
  type ExecutionReceipt,
  GuardedEditExecutor,
  type PlanningSnapshot,
  type ProposalReview,
} from '@word-gpt-plus/core'

import { newId, proposalFingerprint } from './document-pipeline.ts'
import type { EditReviewSession, PaneWordPort } from './edit-review.ts'
import { reviewMessages } from './locales/review.ts'

const historyLimit = 32

/** Scope write access to one Apply, recovery or revision action. No session-wide write grant. */
export class EditExecution {
  private executor: GuardedEditExecutor | null = null
  private cancellation: AbortController | null = null
  private activeEpoch: number | null = null
  private retained: string[] = []
  receipt: ExecutionReceipt | null = null
  epoch = 0
  constructor(
    private readonly session: EditReviewSession,
    private readonly afterEdit: () => void,
  ) {}
  get applying() {
    return this.cancellation !== null
  }
  get available() {
    return this.supported && this.session.repository.mode === 'persistent'
  }
  get supported() {
    return !!this.executor
  }
  private get reviewText() {
    return reviewMessages(this.session.repository.settings.language)
  }
  canRecover(id: string) {
    return this.retained.includes(id) && !!this.executor?.canRecover(id)
  }
  hasNewerEdits(id: string) {
    return this.retained.includes(id) && !!this.executor?.hasNewerEdits(id)
  }
  history(operations: readonly ExecutionReceipt[]) {
    const conversationId = this.session.runtime?.conversationId
    const previous = operations.filter(r => r.conversationId === conversationId && r.id !== this.receipt?.id)
    // Inverse receipts must not push still-live actions out of reach.
    return previous.filter((r, i) => i >= previous.length - historyLimit || this.retained.includes(r.id)).reverse()
  }
  canReviewRevisions(id: string) {
    return this.retained.includes(id) && !!this.executor?.revisions(id).length
  }
  showRevisions(receipt: ExecutionReceipt) {
    if (
      this.applying ||
      this.session.agentBusy ||
      this.session.runtime?.activeRunId ||
      receipt.conversationId !== this.session.runtime?.conversationId ||
      !this.canReviewRevisions(receipt.id)
    )
      throw new ExecutionFailure('recovery_unavailable')
    this.receipt = receipt
  }
  get nativeRevisions() {
    return this.receipt && this.retained.includes(this.receipt.id)
      ? (this.executor?.revisions(this.receipt.id) ?? [])
      : []
  }
  setPort(port: PaneWordPort | null) {
    this.executor =
      port?.withExecution && port.withRecovery && (!port.features || port.features.includes('execution'))
        ? new GuardedEditExecutor(
            {
              withExecution: (plan, snapshot, guard, work) => port.withExecution!(plan, snapshot, guard, work),
              withRecovery: (session, guard, work) => port.withRecovery!(session, guard, work),
              releaseSession: session => port.releaseSession?.(session),
            },
            {
              hash: proposalFingerprint,
              id: () => newId('receipt'),
              clock: () => new Date().toISOString(),
              save: receipt => this.session.repository.saveExecutionReceipt(receipt),
              yieldBetweenOperations: () => new Promise(resolve => setTimeout(resolve, 0)),
              changed: receipt => {
                if (this.activeEpoch === this.epoch && this.session.runtime?.conversationId === receipt.conversationId)
                  this.receipt = receipt
              },
            },
          )
        : null
  }

  cancel() {
    this.cancellation?.abort()
  }
  revoke() {
    this.epoch++
    this.cancel()
    this.executor?.forgetActions()
    this.retained = []
  }
  async apply(review: ProposalReview, snapshot: PlanningSnapshot) {
    return this.run(review.view.plan.proposal.conversationId, (executor, authority) =>
      executor.apply(review, snapshot, authority),
    )
  }
  async recover(receipt: ExecutionReceipt) {
    if (!this.canRecover(receipt.id) || this.session.agentBusy) throw new ExecutionFailure('recovery_unavailable')
    await this.run(receipt.conversationId, (executor, authority) => executor.inverse(receipt.id, authority))
  }
  async reviewNativeRevisions(action: 'accept' | 'reject') {
    const receipt = this.receipt
    if (!receipt || !this.nativeRevisions.length || this.session.agentBusy)
      throw new ExecutionFailure('recovery_unavailable')
    await this.run(receipt.conversationId, (executor, authority) =>
      executor.reviewRevisions(receipt.id, action, authority),
    )
  }
  async navigateNativeRevision(changeId: string, index: number) {
    if (!this.executor || !this.receipt || !this.nativeRevisions.length || this.applying || this.session.agentBusy)
      throw new ExecutionFailure('recovery_unavailable')
    await this.executor.navigateRevision(
      this.receipt.id,
      changeId,
      index,
      this.authority(this.receipt.conversationId, new AbortController()),
    )
  }
  private authority(conversationId: string, cancellation: AbortController): ExecutionAuthority {
    const epoch = this.epoch
    const agent = this.session.agentBusy ? this.session.agent.run : null
    return {
      signal: cancellation.signal,
      permitted: () => this.available && (!agent || agent.writeAllowed),
      current: () =>
        epoch === this.epoch &&
        this.session.runtime?.conversationId === conversationId &&
        !this.session.runtime.activeRunId,
    }
  }
  private async run(
    conversationId: string,
    work: (executor: GuardedEditExecutor, authority: ExecutionAuthority) => Promise<ExecutionReceipt>,
  ) {
    if (!this.executor || !this.available || this.applying || this.session.runtime?.activeRunId)
      throw new ExecutionFailure('permission_denied')
    const cancellation = new AbortController()
    const authority = this.authority(conversationId, cancellation)
    this.activeEpoch = this.epoch
    this.cancellation = cancellation
    try {
      const receipt = await work(this.executor, authority)
      if (!authority.current()) throw new ExecutionFailure('stale_target')
      this.receipt = receipt
      if (receipt.parentReceiptId) this.retained = this.retained.filter(id => id !== receipt.parentReceiptId)
      if (this.executor.canRecover(receipt.id) || this.executor.revisions(receipt.id).length) {
        this.retained = [...this.retained, receipt.id]
        if (this.retained.length > historyLimit) this.executor.forgetAction(this.retained.shift()!)
      }
      this.session.message =
        receipt.code === 'ok' || receipt.code === 'unchanged'
          ? this.reviewText.settled
          : this.reviewText.codes[receipt.code]
      return receipt
    } finally {
      this.cancellation = null
      this.activeEpoch = null
      if (authority.current()) this.afterEdit()
    }
  }
}

export function receiptOutcome(receipt: ExecutionReceipt) {
  return receipt.code === 'ok' || receipt.code === 'unchanged' ? 'ok' : 'failed'
}
export function receiptResult(receipt: ExecutionReceipt) {
  return {
    receiptId: receipt.id,
    proposalId: receipt.proposalId,
    version: receipt.proposalVersion,
    outcome: receipt.outcome,
    code: receipt.code,
    operations: receipt.operations.map(({ changeId, status, code }) => ({ changeId, status, code })),
    requiresFreshRead: true,
  }
}
