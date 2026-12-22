import { z } from 'zod'

import { DocumentBindingSchema } from './documents.ts'
import { type EditPlan, EditPlanSchema, PlanningFailure, same } from './planning-contracts.ts'
import { cloneJson, FingerprintSchema, IdSchema } from './validation.ts'

export const ProposalApprovalSchema = z.strictObject({
  proposalId: IdSchema,
  version: z.number().int().min(1),
  binding: DocumentBindingSchema,
  contentFingerprint: FingerprintSchema,
})
export const ProposalLifecycleSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal('proposal_lifecycle'),
    plan: EditPlanSchema,
    status: z.enum(['proposed', 'approved', 'rejected', 'stale', 'applied', 'partially_applied']),
    approval: ProposalApprovalSchema.nullable(),
  })
  .refine(value =>
    value.status === 'approved'
      ? value.approval !== null && same(value.approval, approvalFor(value.plan))
      : value.approval === null,
  )
export type ProposalLifecycle = z.infer<typeof ProposalLifecycleSchema>
export function approvalFor(plan: EditPlan): z.infer<typeof ProposalApprovalSchema> {
  return {
    proposalId: plan.proposal.id,
    version: plan.proposal.version,
    binding: plan.proposal.binding,
    contentFingerprint: plan.contentFingerprint,
  }
}
/** Serialized proposal state is inert. Execution requires approval from a live review. */
export class ProposalReview {
  #state: ProposalLifecycle
  constructor(plan: EditPlan) {
    this.#state = {
      schemaVersion: 1,
      kind: 'proposal_lifecycle',
      plan: cloneJson(plan),
      status: 'proposed',
      approval: null,
    }
  }
  get view(): ProposalLifecycle {
    return cloneJson(this.#state)
  }
  /** Match the revalidated exact plan once. Every review transition replaces the private state. */
  approvedWhile(plan: EditPlan): () => boolean {
    const approved = this.#state
    const exact = approved.status === 'approved' && same(approved.plan, plan)
    return () => exact && this.#state === approved
  }
  approve(expected: z.infer<typeof ProposalApprovalSchema>): void {
    const exact = approvalFor(this.#state.plan)
    if (this.#state.status !== 'proposed' || this.#state.plan.status === 'noop' || !same(expected, exact))
      throw new PlanningFailure('proposal_stale')
    this.#state = { ...this.#state, status: 'approved', approval: exact }
  }
  reject(): void {
    if (!['proposed', 'approved'].includes(this.#state.status)) throw new PlanningFailure('proposal_stale')
    this.#state = { ...this.#state, status: 'rejected', approval: null }
  }
  invalidate(): void {
    if (['proposed', 'approved'].includes(this.#state.status))
      this.#state = { ...this.#state, status: 'stale', approval: null }
  }
  revise(plan: EditPlan): void {
    if (
      !['proposed', 'approved'].includes(this.#state.status) ||
      plan.proposal.id !== this.#state.plan.proposal.id ||
      plan.proposal.version !== this.#state.plan.proposal.version + 1
    )
      throw new PlanningFailure('proposal_stale')
    this.#state = { ...this.#state, plan: cloneJson(plan), status: 'proposed', approval: null }
  }
  /** Display transition only; receipts and serialized states cannot grant execution authority. */
  settleExecution(fingerprint: string, status: 'applied' | 'partially_applied' | 'stale'): void {
    if (fingerprint !== this.#state.plan.contentFingerprint || this.#state.status === 'rejected') return
    this.#state = { ...this.#state, status, approval: null }
  }
}
