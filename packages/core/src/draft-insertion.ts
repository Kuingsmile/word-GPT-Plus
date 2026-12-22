import {
  type EditPlan,
  type EditProposalV2,
  PlanningFailure,
  type PlanningHash,
  type PlanningSnapshot,
  proposalFromSuggestions,
} from './edit-planning.ts'
import type { Settings } from './persistence.ts'
import type { Cancellation } from './ports.ts'
import type { ContentFormat } from './rich-content.ts'

/** Application-authored new content, through the same exact v2 review and guarded executor. */
export async function planDraftInsertion(
  text: string,
  mode: Settings['insertionMode'],
  snapshot: PlanningSnapshot,
  identity: Pick<EditProposalV2, 'id' | 'conversationId' | 'runId' | 'createdAt'>,
  hash: PlanningHash,
  signal?: Cancellation,
  format: ContentFormat = 'plain',
): Promise<EditPlan> {
  // The retained new_line preference means a NEW PARAGRAPH after the selection.
  // Resolve structural placement separately from inline append.
  const target = snapshot.targets[0]
  if (
    snapshot.evidence.scope.mode !== 'selection' ||
    snapshot.targets.length !== 1 ||
    !target ||
    (!target.reference.expectedText.length && target.local?.kind !== 'draft')
  )
    throw new PlanningFailure('proposal_stale')
  const original = target.reference.expectedText
  const placement = target.local?.kind === 'draft' ? target.local.placement : undefined
  if (
    mode !== 'none' &&
    text !== '' &&
    (placement || format === 'markdown' || mode === 'new_line' || /[\r\n\t]/.test(text))
  ) {
    const insertion = placement ?? mode
    const atStart = ['before', 'start', 'empty_document'].includes(insertion)
    return await proposalFromSuggestions(
      {
        intent: 'Review new content insertion',
        changes: [
          {
            operation: 'insert_content',
            mode: insertion,
            format,
            text,
            targetId: target.reference.id,
            sourceIds: [target.source.id],
            rationale: '',
            start: atStart || insertion === 'replace' ? 0 : original.length,
            end: atStart ? 0 : original.length,
            original: insertion === 'replace' ? original : '',
          },
        ],
      },
      snapshot,
      identity,
      hash,
      signal,
    )
  }
  return proposalFromSuggestions(
    {
      intent: 'Review draft insertion',
      changes:
        mode === 'none' || text === ''
          ? []
          : [
              {
                operation: mode === 'replace' ? 'replace_text' : 'insert_text',
                targetId: target.reference.id,
                sourceIds: [target.source.id],
                start: mode === 'replace' ? 0 : original.length,
                end: original.length,
                original: mode === 'replace' ? original : '',
                text,
                rationale: '',
              },
            ],
    },
    snapshot,
    identity,
    hash,
    signal,
  )
}
