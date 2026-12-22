import {
  AgentFailure,
  defaultContextScope,
  type LibraryRecipe,
  type OrganizationRequest,
  PlanningFailure,
  planOrganization,
} from '@word-gpt-plus/core'

import type { ConversationController } from './conversation-controller.ts'
import { newId, proposalFingerprint, proposalIdentity } from './document-pipeline.ts'

type Owner = Pick<ConversationController, 'agentBusy' | 'edits' | 'runtime' | 'context' | 'session' | 'tasks'>
export class OrganizationReview {
  constructor(private readonly owner: Owner) {}
  async readOrganization(): Promise<void> {
    if (this.owner.agentBusy) throw new AgentFailure('agent_stale')
    if (this.owner.edits.applying || this.owner.edits.reviewing || this.owner.runtime?.activeRunId) return
    const port = this.owner.edits.planningPort
    if (!port) throw new PlanningFailure('proposal_unsupported')
    if (!this.owner.runtime) await this.owner.session.prepare()
    this.owner.edits.invalidate()
    const epoch = this.owner.edits.authorityEpoch
    await this.owner.edits.prepare(async signal => {
      const scope = this.owner.context.scope ?? { ...defaultContextScope(), mode: 'document' as const }
      const snapshot = await port.readForProposal(scope, '', signal)
      await port.assertPlanningFresh(snapshot, signal)
      if (signal.aborted || port !== this.owner.context.port || epoch !== this.owner.edits.authorityEpoch)
        throw new PlanningFailure('proposal_stale')
      this.owner.edits.organizationSnapshot = snapshot
    })
  }
  async previewSelectedStyleRecipe(): Promise<LibraryRecipe> {
    if (
      this.owner.agentBusy ||
      this.owner.edits.applying ||
      this.owner.edits.reviewing ||
      this.owner.runtime?.activeRunId
    )
      throw new PlanningFailure('proposal_stale')
    const recipe = this.owner.tasks.pin()
    if (!recipe?.task.style) throw new PlanningFailure('proposal_invalid')
    await this.readOrganization()
    await this.prepareOrganization({ recipe: recipe.task.style })
    return recipe
  }
  async prepareOrganization(request: OrganizationRequest): Promise<void> {
    if (this.owner.agentBusy) throw new AgentFailure('agent_stale')
    if (this.owner.edits.applying || this.owner.edits.reviewing || this.owner.runtime?.activeRunId) return
    const cell = 'cellText' in request
    if (cell && !this.owner.runtime) await this.owner.session.prepare()
    const captured = this.owner.edits.organizationSnapshot,
      port = this.owner.edits.planningPort,
      conversation = this.owner.runtime?.conversationId,
      epoch = this.owner.edits.authorityEpoch
    if ((!cell && !captured) || !port || !conversation) throw new PlanningFailure('proposal_stale')
    this.owner.edits.invalidate()
    await this.owner.edits.prepare(async signal => {
      const snapshot = cell ? await port.readForProposal(defaultContextScope(), '', signal, 'cell') : captured!
      const plan = await planOrganization(
        snapshot,
        request,
        proposalIdentity(conversation, newId('organize')),
        proposalFingerprint,
        signal,
      )
      await port.assertPlanningFresh(snapshot, signal)
      if (
        signal.aborted ||
        port !== this.owner.context.port ||
        epoch !== this.owner.edits.authorityEpoch ||
        conversation !== this.owner.runtime?.conversationId
      )
        throw new PlanningFailure('proposal_stale')
      this.owner.edits.installProposal(plan, snapshot, 'organization')
      if (!cell) this.owner.edits.organizationSnapshot = snapshot
    })
  }
  async navigateHeading(ordinal: number): Promise<void> {
    const snapshot = this.owner.edits.organizationSnapshot
    if (
      !snapshot ||
      !this.owner.context.port?.navigateHeading ||
      this.owner.edits.applying ||
      this.owner.edits.reviewing ||
      this.owner.runtime?.activeRunId
    )
      throw new PlanningFailure('proposal_stale')
    await this.owner.context.port.navigateHeading(snapshot.evidence, ordinal, new AbortController().signal)
  }
}
