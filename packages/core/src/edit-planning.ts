import { z } from 'zod'

import { organizationUnchanged } from './organization-contracts.ts'
import { check, checkedSnapshot, digest, makeChange } from './planning-anchors.ts'
import {
  type EditPlan,
  type EditProposalV2,
  EditProposalV2Schema,
  type EditSuggestion,
  EditSuggestionSchema,
  ModelEditOutputSchema,
  type PlannedChange,
  PlanningFailure,
  type PlanningHash,
  type PlanningSnapshot,
  proposalLimits,
  same,
} from './planning-contracts.ts'
import type { Cancellation } from './ports.ts'
import { decodeContract, parseContract, unique, utf8Bytes } from './validation.ts'

export { sealPlanningSnapshot } from './planning-anchors.ts'
export * from './planning-contracts.ts'
export * from './proposal-evidence.ts'
export * from './proposal-review.ts'

export async function proposalFromModel(
  output: string,
  snapshot: PlanningSnapshot,
  identity: ProposalIdentity,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  check(signal)
  if (utf8Bytes(output) > proposalLimits.bytes) throw new PlanningFailure('proposal_invalid')
  let suggestions: z.infer<typeof ModelEditOutputSchema>
  try {
    suggestions = decodeContract(ModelEditOutputSchema, output)
  } catch {
    throw new PlanningFailure('proposal_invalid')
  }
  return buildProposal(suggestions, snapshot, identity, hash, signal)
}
const localChanges = z.array(EditSuggestionSchema).max(proposalLimits.changes)
export type ProposalIdentity = Pick<EditProposalV2, 'id' | 'conversationId' | 'runId' | 'createdAt'>

/** Parse local text and formatting input once. The restricted model schema stays separate. */
export async function proposalFromSuggestions(
  suggestions: { intent: string; changes: EditSuggestion[] },
  snapshot: PlanningSnapshot,
  identity: ProposalIdentity,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  return buildProposal(
    { intent: suggestions.intent, changes: parseContract(localChanges, suggestions.changes) },
    snapshot,
    identity,
    hash,
    signal,
  )
}
async function buildProposal(
  suggestions: { intent: string; changes: EditSuggestion[] },
  snapshot: PlanningSnapshot,
  identity: ProposalIdentity,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  const changes: PlannedChange[] = []
  for (const [index, suggestion] of suggestions.changes.entries())
    changes.push(await makeChange(suggestion, snapshot, `change_${index}`, hash, signal))
  return assemblePlan(
    {
      schemaVersion: 2,
      kind: 'edit_proposal',
      id: identity.id,
      version: 1,
      conversationId: identity.conversationId,
      runId: identity.runId,
      binding: snapshot.evidence.binding,
      snapshotId: snapshot.evidence.id,
      snapshotFingerprint: snapshot.fingerprint,
      createdAt: identity.createdAt,
      intent: suggestions.intent,
      changes,
    },
    snapshot,
    hash,
    signal,
  )
}
function overlaps(a: PlannedChange, b: PlannedChange): boolean {
  if (a.target.blockId !== b.target.blockId) return false
  if (
    ['set_style', 'insert_content', 'organize'].includes(a.suggestion.operation) ||
    ['set_style', 'insert_content', 'organize'].includes(b.suggestion.operation)
  )
    return true
  const [start, end, otherStart, otherEnd] = [a.target.start, a.target.end, b.target.start, b.target.end]
  return start === end || otherStart === otherEnd
    ? start <= otherEnd && otherStart <= end
    : start < otherEnd && otherStart < end
}
export function supportsNativeTracking(snapshot: PlanningSnapshot, changes: PlannedChange[], order: string[]): boolean {
  const active = changes.filter(change => order.includes(change.id))
  return (
    snapshot.evidence.story === 'body' &&
    snapshot.capabilities.trackingMode &&
    snapshot.capabilities.revisions &&
    active.every(
      change =>
        change.anchor.contentSupport === 'plain_text' &&
        ['replace_text', 'insert_text', 'delete_text'].includes(change.suggestion.operation) &&
        !/[\r\n\t]/.test(change.original + change.replacement),
    ) &&
    new Set(active.map(change => change.target.blockId)).size === active.length
  )
}

/** Pure planning: no Word proxy, mutation method, permissions callback or executor is accepted. */
export async function planEditProposal(
  input: EditProposalV2,
  snapshotInput: PlanningSnapshot,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  check(signal)
  // Each live change carries its full anchor and sources. Those repeated excerpts are
  // already bounded by the snapshot. The import byte limit applies to wire data only.
  const parsed = EditProposalV2Schema.safeParse(input)
  if (!parsed.success) throw new PlanningFailure('proposal_invalid')
  const proposal = parsed.data
  const snapshot = await checkedSnapshot(snapshotInput, hash, signal)
  if (
    !same(proposal.binding, snapshot.evidence.binding) ||
    proposal.snapshotId !== snapshot.evidence.id ||
    proposal.snapshotFingerprint !== snapshot.fingerprint
  )
    throw new PlanningFailure('proposal_stale')
  // Re-resolve any supplied plan before a write, even if it came from this process.
  for (const change of proposal.changes) {
    const resolved = await makeChange(change.suggestion, snapshot, change.id, hash, signal)
    if (!same(change, resolved)) throw new PlanningFailure('proposal_stale')
  }
  return assemblePlan(proposal, snapshot, hash, signal)
}

async function assemblePlan(
  proposal: EditProposalV2,
  snapshot: PlanningSnapshot,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  if (proposal.changes.length > proposalLimits.changes) throw new PlanningFailure('proposal_invalid')
  if (
    proposal.changes.length > 1 &&
    proposal.changes.some(change =>
      ['insert_content', 'move_paragraph', 'replace_cell'].includes(change.suggestion.operation),
    )
  )
    throw new PlanningFailure('proposal_conflict')
  let size = 0
  for (const [index, change] of proposal.changes.entries()) {
    size += utf8Bytes(change.original) + utf8Bytes(change.replacement)
    if (size > proposalLimits.totalText) throw new PlanningFailure('proposal_invalid')
    if (proposal.changes.slice(index + 1).some(other => overlaps(change, other)))
      throw new PlanningFailure('proposal_conflict')
  }
  const diff = proposal.changes.map(change => {
    const style = change.suggestion.operation === 'set_style' ? change.suggestion.style : null
    const first = change.richContent?.blocks[0]
    const contentUnchanged =
      change.suggestion.operation === 'insert_content' &&
      change.suggestion.mode === 'replace' &&
      change.richContent?.blocks.length === 1 &&
      first?.type === 'paragraph' &&
      first.style === change.anchor.style &&
      first.list === null &&
      first.runs.every(run => run.marks.length === 0 && run.link === null) &&
      first.runs.map(run => run.text).join('') === change.original
    return {
      changeId: change.id,
      original: change.original,
      replacement: change.replacement,
      oldStyle: change.anchor.style,
      newStyle: style,
      noop:
        change.suggestion.operation === 'organize'
          ? organizationUnchanged(change.anchor.organization!, change.suggestion.format)
          : change.suggestion.operation === 'insert_content'
            ? change.suggestion.text === '' || contentUnchanged
            : change.suggestion.operation === 'move_paragraph'
              ? false
              : style
                ? style === change.anchor.style
                : change.original === change.replacement,
    }
  })
  const noops = diff.filter(d => d.noop).map(d => d.changeId)
  // Build a list from its first item so each following paragraph can join the reviewed predecessor.
  const listOrder = proposal.changes.every(
    c => c.suggestion.operation === 'organize' && c.suggestion.format.kind === 'paragraph' && c.suggestion.format.list,
  )
  const order = proposal.changes
    .filter(c => !noops.includes(c.id))
    .sort((a, b) =>
      listOrder
        ? a.anchor.ordinal - b.anchor.ordinal
        : b.anchor.ordinal - a.anchor.ordinal || b.target.start - a.target.start || (a.id < b.id ? -1 : 1),
    )
    .map(c => c.id)
  if (proposal.tracking === 'native' && !supportsNativeTracking(snapshot, proposal.changes, order))
    throw new PlanningFailure('proposal_unsupported')
  return {
    schemaVersion: 1,
    kind: 'edit_plan',
    proposal,
    contentFingerprint: await digest(hash, proposal, signal),
    status: order.length ? 'ready' : 'noop',
    order,
    noops,
    diff,
    limitations: [
      ...snapshot.evidence.coverage,
      'Bounded planning evidence only; unread regions and annotations remain unchecked.',
      ...(proposal.changes.some(c => c.preservation === 'new_content_only')
        ? [
            'New content only at a verified whole plain paragraph. Surrounding objects must remain unchanged.',
            'Native Undo or a saved copy is required for structural recovery.',
          ]
        : proposal.changes.some(c => c.suggestion.operation === 'organize')
          ? [
              'Only listed organization properties may change. Tracking must be Off; native Undo or a saved copy is required for recovery.',
            ]
          : proposal.changes.some(c => c.destination || c.anchor.local?.kind === 'cell')
            ? ['Only the reviewed paragraph order or selected cell text may change. Tracking must be Off.']
            : ['Plain text preservation only. No rich reconstruction or write preflight.']),
      'Fresh document/target/protection/permission checks are required before any future write.',
      ...(snapshot.protection !== 'none' ? ['Document protection has not been fully verified.'] : []),
    ],
  }
}
/** Revising any model change creates a new exact version and never carries approval. */
export async function reviseEditProposal(
  previous: EditProposalV2,
  suggestions: EditSuggestion[],
  snapshot: PlanningSnapshot,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  const changes: PlannedChange[] = []
  for (const [index, suggestion] of parseContract(localChanges, suggestions).entries())
    changes.push(await makeChange(suggestion, snapshot, `change_${index}`, hash, signal))
  return assemblePlan({ ...previous, version: previous.version + 1, changes }, snapshot, hash, signal)
}
/** Selecting from a live preview creates a new exact version, preserving change identities. */
export async function selectEditProposal(
  previous: EditProposalV2,
  available: PlannedChange[],
  selectedIds: string[],
  snapshot: PlanningSnapshot,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<EditPlan> {
  if (!unique(selectedIds) || selectedIds.some(id => !available.some(change => change.id === id)))
    throw new PlanningFailure('proposal_invalid')
  return assemblePlan(
    {
      ...previous,
      version: previous.version + 1,
      changes: available.filter(change => selectedIds.includes(change.id)),
    },
    snapshot,
    hash,
    signal,
  )
}
