import {
  AgentFailure,
  type AgentProposalRef,
  type AgentToolReply,
  approvalFor,
  type BoundedAgent,
  type Cancellation,
  type ConversationRuntime,
  type EditExecutionPort,
  type EditPlan,
  type EditSuggestion,
  ExecutionFailure,
  planEditProposal,
  type PlannedChange,
  PlanningFailure,
  type PlanningSnapshot,
  type ProposalReadPort,
  ProposalReview,
  reviseEditProposal,
  selectEditProposal,
  type Settings,
  type StructuralWordPort,
  supportsNativeTracking,
  toolResult,
} from '@word-gpt-plus/core'
import { shallowReactive } from 'vue'

import type { WorkspaceRepository } from './data/repository.ts'
import { proposalFingerprint, proposalReference } from './document-pipeline.ts'
import { EditExecution, receiptOutcome, receiptResult } from './edit-execution.ts'
import { reviewMessages } from './locales/review.ts'

export type PaneWordPort = StructuralWordPort & Partial<ProposalReadPort & EditExecutionPort>
function hasPlanningPort(port: PaneWordPort | null): port is PaneWordPort & ProposalReadPort {
  return !!port?.readForProposal && !!port.assertPlanningFresh && port.planningAvailable !== false
}
export interface EditReviewSession {
  readonly repository: WorkspaceRepository
  readonly runtime: ConversationRuntime | null
  readonly agent: { readonly run: BoundedAgent | null }
  readonly agentBusy: boolean
  message: string
}

export class EditReviewCoordinator {
  private port: PaneWordPort | null = null
  private reviewCancellation: AbortController | null = null
  private proposalReview: ProposalReview | null = null
  private proposalSnapshot: PlanningSnapshot | null = null
  private catalog: PlannedChange[] = []
  get authorityEpoch() {
    return this.execution.epoch
  }
  proposalOrigin: 'model' | 'draft' | 'organization' | null = null
  insertionMode: Settings['insertionMode'] | null = null
  organizationSnapshot: PlanningSnapshot | null = null
  proposalView: ProposalReview['view'] | null = null

  readonly execution: EditExecution
  constructor(
    private readonly session: EditReviewSession,
    afterEdit: () => void,
  ) {
    this.execution = shallowReactive(new EditExecution(session, afterEdit))
  }
  get applying() {
    return this.execution.applying
  }
  get reviewing(): boolean {
    return this.reviewCancellation !== null
  }
  get proposalChoices(): PlannedChange[] {
    return structuredClone(this.catalog)
  }
  get proposalCount(): number {
    return this.catalog.length
  }
  get proposalWritesAvailable(): boolean {
    return this.execution.supported && !!this.proposalSnapshot?.capabilities.protectionInspection
  }
  get nativeTrackingAvailable(): boolean {
    const plan = this.proposalView?.plan
    return (
      !!plan &&
      !!this.proposalSnapshot &&
      this.proposalWritesAvailable &&
      supportsNativeTracking(this.proposalSnapshot, plan.proposal.changes, plan.order)
    )
  }
  get planningPort() {
    return hasPlanningPort(this.port) ? this.port : null
  }
  get proposalAvailable(): boolean {
    return this.planningPort !== null
  }
  private get reviewText() {
    return reviewMessages(this.session.repository.settings.language)
  }

  setPort(port: PaneWordPort | null) {
    this.revokeAuthority()
    this.port = port
    this.execution.setPort(port)
  }
  invalidate(): void {
    this.reviewCancellation?.abort()
    this.organizationSnapshot = null
    this.proposalReview?.invalidate()
    this.proposalView = this.proposalReview?.view ?? null
    this.proposalSnapshot = null
  }
  revokeAuthority(): void {
    this.execution.revoke()
    this.invalidate()
  }
  resetSession(): void {
    this.revokeAuthority()
    this.proposalReview = null
    this.proposalView = null
    this.catalog = []
    this.proposalOrigin = null
    this.insertionMode = null
    this.execution.receipt = null
  }

  async prepare(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.applying || this.reviewing) throw new PlanningFailure('proposal_stale')
    const cancellation = new AbortController()
    this.reviewCancellation = cancellation
    try {
      await work(cancellation.signal)
    } finally {
      this.reviewCancellation = null
    }
  }
  private matchesAgentReview(reference: AgentProposalRef): boolean {
    const view = this.proposalView
    return (
      !!view &&
      view.status === 'proposed' &&
      reference.proposalId === view.plan.proposal.id &&
      reference.version === view.plan.proposal.version &&
      reference.fingerprint === view.plan.contentFingerprint
    )
  }

  private pendingDecision() {
    if (!this.session.agentBusy) return null
    const agent = this.session.agent.run
    const pending = agent?.view.pending
    if (!agent || !pending || !this.matchesAgentReview(pending)) throw new AgentFailure('agent_stale')
    return { agent, pending }
  }
  async rejectProposal(): Promise<void> {
    if (this.applying || this.reviewing || !this.proposalReview) return
    const decision = this.pendingDecision()
    this.proposalReview.reject()
    this.proposalView = this.proposalReview.view
    this.session.message = this.reviewText.rejected
    if (decision) await decision.agent.resolveReview(decision.pending, { status: 'rejected' }, 'denied')
  }
  stopApply() {
    this.execution.cancel()
    this.session.message = this.reviewText.stopped
  }
  /** Confirm the exact preview. Applying or rejecting is enough to resume the reasoning loop. */
  async applyProposal(): Promise<void> {
    if (this.applying || this.reviewing) return
    const decision = this.pendingDecision()
    const receipt = await this.apply()
    if (decision?.agent.view.pending)
      await decision.agent.resolveReview(decision.pending, receiptResult(receipt), receiptOutcome(receipt))
  }
  async requestExecution(reference: AgentProposalRef, auto: boolean, signal: Cancellation): Promise<AgentToolReply> {
    if (signal.aborted || !this.matchesAgentReview(reference) || !this.proposalSnapshot)
      throw new AgentFailure('agent_stale')
    const plan = this.proposalView!.plan
    if (plan.status === 'noop') return toolResult({ status: 'unchanged', changes: 0 })
    if (!auto || !safeForAutoApply(plan, this.proposalSnapshot)) return { kind: 'review', reference }
    const receipt = await this.apply()
    return toolResult(receiptResult(receipt), receiptOutcome(receipt))
  }
  private async apply() {
    const review = this.proposalReview,
      snapshot = this.proposalSnapshot
    if (!review || !snapshot || this.session.runtime?.activeRunId) throw new ExecutionFailure('stale_target')
    if (this.session.agentBusy && !this.session.agent.run?.writeAllowed) throw new ExecutionFailure('permission_denied')
    if (!this.execution.available || !this.proposalWritesAvailable) throw new ExecutionFailure('permission_denied')
    review.approve(approvalFor(review.view.plan))
    this.proposalView = review.view
    try {
      return await this.execution.apply(review, snapshot)
    } finally {
      if (this.proposalReview === review) {
        this.proposalView = review.view
        this.proposalSnapshot = null
      }
    }
  }
  installProposal(
    plan: EditPlan,
    snapshot: PlanningSnapshot,
    origin: 'model' | 'draft' | 'organization',
    mode: Settings['insertionMode'] | null = null,
  ): void {
    this.proposalReview = new ProposalReview(plan)
    this.proposalView = this.proposalReview.view
    this.proposalSnapshot = snapshot
    this.catalog = structuredClone(plan.proposal.changes)
    this.proposalOrigin = origin
    this.insertionMode = mode
  }
  async selectProposalChanges(selectedIds: string[]): Promise<void> {
    await this.updateReview(async (current, snapshot, signal) => ({
      plan: await selectEditProposal(current, this.catalog, selectedIds, snapshot, proposalFingerprint, signal),
      catalog: this.catalog,
    }))
  }
  async setNativeTracking(enabled: boolean): Promise<void> {
    await this.updateReview(async (current, snapshot, signal) => ({
      plan: await planEditProposal(
        { ...current, version: current.version + 1, tracking: enabled ? 'native' : 'untracked' },
        snapshot,
        proposalFingerprint,
        signal,
      ),
      catalog: this.catalog,
    }))
  }
  /** Preview text/selection changes are serialized and revalidated; approval is always discarded. */
  async reviseProposal(changeId: string, replacement: string): Promise<void> {
    await this.updateReview(async (current, snapshot, signal) => {
      if (!this.catalog.some(c => c.id === changeId)) throw new PlanningFailure('proposal_invalid')
      const changes: EditSuggestion[] = this.catalog.map(c => {
        if (c.id !== changeId) return c.suggestion
        if (
          c.suggestion.operation !== 'replace_text' &&
          c.suggestion.operation !== 'insert_text' &&
          c.suggestion.operation !== 'insert_content' &&
          c.suggestion.operation !== 'replace_cell'
        )
          throw new PlanningFailure('proposal_unsupported')
        return { ...c.suggestion, text: replacement }
      })
      const { tracking, ...catalogProposal } = current
      const full = await reviseEditProposal(catalogProposal, changes, snapshot, proposalFingerprint, signal)
      const selectedIds = current.changes.map(c => c.id)
      return {
        plan: await planEditProposal(
          {
            ...full.proposal,
            ...(tracking ? { tracking } : {}),
            changes: full.proposal.changes.filter(c => selectedIds.includes(c.id)),
          },
          snapshot,
          proposalFingerprint,
          signal,
        ),
        catalog: full.proposal.changes,
      }
    })
  }
  private async updateReview(
    update: (
      current: EditPlan['proposal'],
      snapshot: PlanningSnapshot,
      signal: AbortSignal,
    ) => Promise<{ plan: EditPlan; catalog: PlannedChange[] }>,
  ): Promise<void> {
    const decision = this.pendingDecision()
    if (this.applying || this.reviewing) throw new PlanningFailure('proposal_stale')
    const review = this.proposalReview
    const snapshot = this.proposalSnapshot
    const port = this.planningPort
    if (!review || !snapshot || !port) throw new PlanningFailure('proposal_stale')
    const current = review.view
    if (!['proposed', 'approved'].includes(current.status) || this.session.runtime?.activeRunId)
      throw new PlanningFailure('proposal_stale')
    await this.prepare(async signal => {
      const updated = await update(current.plan.proposal, snapshot, signal)
      try {
        await port.assertPlanningFresh(snapshot, signal)
      } catch (error) {
        decision?.agent.stop('agent_stale')
        review.invalidate()
        if (review === this.proposalReview) {
          this.proposalSnapshot = null
          this.proposalView = review.view
        }
        throw error
      }
      if (
        signal.aborted ||
        review !== this.proposalReview ||
        snapshot !== this.proposalSnapshot ||
        this.session.runtime?.activeRunId
      )
        throw new PlanningFailure('proposal_stale')
      decision?.agent.reviseReview(decision.pending, proposalReference(updated.plan))
      review.revise(updated.plan)
      this.proposalView = review.view
      this.catalog = structuredClone(updated.catalog)
      this.session.message = this.reviewText.updated
    })
  }
}

export function safeForAutoApply(plan: EditPlan, snapshot: PlanningSnapshot): boolean {
  return (
    plan.status === 'ready' &&
    plan.proposal.tracking !== 'native' &&
    snapshot.evidence.story === 'body' &&
    snapshot.protection === 'none' &&
    snapshot.access === 'read_write' &&
    snapshot.capabilities.protectionInspection &&
    snapshot.capabilities.plainTextEdits &&
    plan.proposal.changes.every(
      change =>
        change.anchor.contentSupport === 'plain_text' &&
        change.preservation === 'plain_text_only' &&
        (change.suggestion.operation === 'insert_text' || change.suggestion.operation === 'replace_text') &&
        /[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(change.replacement) &&
        !/[\r\n\t\f\u0085\u2028\u2029]/.test(change.original + change.replacement),
    )
  )
}
