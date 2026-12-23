import type { z } from 'zod'

import {
  type EditSuggestion,
  type PlannedChange,
  PlanningFailure,
  type PlanningHash,
  type PlanningSnapshot,
  PlanningSnapshotSchema,
  type PlanningTarget,
  same,
  SnapshotDataSchema,
} from './planning-contracts.ts'
import type { Cancellation } from './ports.ts'
import { parseContract } from './validation.ts'

export function check(signal?: Cancellation): void {
  if (signal?.aborted) throw new PlanningFailure('cancelled')
}
function boundary(text: string, offset: number): boolean {
  return (
    offset <= text.length &&
    !(
      offset > 0 &&
      offset < text.length &&
      /[\uD800-\uDBFF]/.test(text[offset - 1]!) &&
      /[\uDC00-\uDFFF]/.test(text[offset]!)
    )
  )
}
export async function digest(hash: PlanningHash, value: unknown, signal?: Cancellation): Promise<string> {
  check(signal)
  const result = await hash(typeof value === 'string' ? value : JSON.stringify(value))
  check(signal)
  return result
}
export async function sealPlanningSnapshot(
  input: z.infer<typeof SnapshotDataSchema>,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<PlanningSnapshot> {
  // Seal the canonical schema order so the pre-write hash is independent of object construction order.
  const data = parseContract(SnapshotDataSchema, input)
  return { ...data, fingerprint: await digest(hash, data, signal) }
}
export async function checkedSnapshot(input: PlanningSnapshot, hash: PlanningHash, signal?: Cancellation) {
  const snapshot = parseContract(PlanningSnapshotSchema, input)
  const { fingerprint, ...data } = snapshot
  if ((await digest(hash, data, signal)) !== fingerprint) throw new PlanningFailure('proposal_stale')
  for (const block of snapshot.evidence.blocks)
    if ((await digest(hash, block.text, signal)) !== block.textFingerprint) throw new PlanningFailure('proposal_stale')
  return snapshot
}
function capabilitiesFor(suggestion: EditSuggestion, target: PlanningTarget) {
  const capabilities: PlannedChange['requiredCapabilities'] = [
    suggestion.operation === 'organize'
      ? 'formatting'
      : suggestion.operation === 'insert_content'
        ? 'richInsert'
        : suggestion.operation === 'set_style'
          ? 'formatting'
          : 'plainTextEdits',
  ]
  if (target.reference.scope.story === 'header' || target.reference.scope.story === 'footer')
    capabilities.push('headersFooters')
  return capabilities
}
export async function makeChange(
  suggestion: EditSuggestion,
  snapshot: PlanningSnapshot,
  id: string,
  hash: PlanningHash,
  signal?: Cancellation,
): Promise<PlannedChange> {
  check(signal)
  const anchor = snapshot.targets.find(t => t.reference.id === suggestion.targetId)
  if (!anchor) throw new PlanningFailure('proposal_stale')
  const text = anchor.reference.expectedText
  const wholeText = suggestion.start === 0 && suggestion.end === text.length && suggestion.original === text
  let textSpan: number | undefined
  if (anchor.contentSupport === 'text_spans') {
    const spans = snapshot.evidence.blocks.find(b => b.id === anchor.reference.blockId)?.textSpans
    // Some Word hosts omit the picture from Range.text. An insertion at a shared
    // offset would have two possible sides, so never guess which one was meant.
    const matches = spans?.flatMap(({ start, end }, i) =>
      start <= suggestion.start && suggestion.end <= end ? [i] : [],
    )
    if (
      !['replace_text', 'delete_text', 'insert_text'].includes(suggestion.operation) ||
      matches?.length !== 1 ||
      ('text' in suggestion && /[\r\n\t\f\uFFFC]/.test(suggestion.text))
    )
      throw new PlanningFailure('proposal_unsupported')
    textSpan = matches[0]
  }
  if (
    (anchor.local?.kind === 'cell' && suggestion.operation !== 'replace_cell') ||
    (anchor.local?.kind === 'draft' && suggestion.operation !== 'insert_content') ||
    (suggestion.operation === 'replace_cell' &&
      (anchor.local?.kind !== 'cell' || !wholeText || /[\r\n\t\f]/.test(text + suggestion.text)))
  )
    throw new PlanningFailure('proposal_unsupported')
  let destination: PlanningTarget | undefined
  if (suggestion.operation === 'move_paragraph') {
    destination = snapshot.targets.find(t => t.reference.id === suggestion.destinationId)
    const sourceBlock = snapshot.evidence.blocks.find(block => block.id === anchor.reference.blockId)
    if (
      !destination ||
      destination === anchor ||
      !wholeText ||
      snapshot.evidence.story !== 'body' ||
      !['document', 'section'].includes(snapshot.evidence.scope.mode) ||
      !anchor.wholeParagraph ||
      !destination.wholeParagraph ||
      destination.contentSupport !== 'plain_text' ||
      !text.length ||
      !destination.reference.expectedText.length ||
      sourceBlock?.heading !== 0 ||
      !['Normal', 'NoSpacing', null].includes(anchor.style) ||
      anchor.path[0] !== destination.path[0] ||
      snapshot.evidence.outline.some(
        h =>
          h.level === 1 &&
          h.ordinal > Math.min(anchor.ordinal, destination!.ordinal) &&
          h.ordinal <= Math.max(anchor.ordinal, destination!.ordinal),
      ) ||
      !same(suggestion.sourceIds, [anchor.source.id, destination.source.id])
    )
      throw new PlanningFailure('proposal_unsupported')
  }
  if (
    suggestion.operation === 'organize' &&
    (!anchor.wholeParagraph ||
      suggestion.start !== 0 ||
      suggestion.end !== anchor.reference.end ||
      suggestion.original !== anchor.reference.expectedText ||
      anchor.organization?.kind !== suggestion.format.kind ||
      (suggestion.format.kind === 'paragraph' &&
        suggestion.format.list?.type === 'existing' &&
        !anchor.organization.list) ||
      (suggestion.format.kind === 'paragraph' &&
        suggestion.format.list &&
        anchor.organization.list &&
        suggestion.format.list.type !== 'existing' &&
        suggestion.format.list.type !== anchor.organization.list.type))
  )
    throw new PlanningFailure('proposal_unsupported')
  if (
    (suggestion.operation === 'organize'
      ? !anchor.organization
      : suggestion.operation !== 'replace_cell' && anchor.contentSupport !== 'plain_text' && textSpan === undefined) ||
    snapshot.access === 'protected' ||
    snapshot.protection === 'restricted'
  )
    throw new PlanningFailure('proposal_protected')
  if (suggestion.operation === 'insert_content') {
    const placement = anchor.local?.kind === 'draft' ? anchor.local.placement : undefined
    const atStart = ['before', 'start', 'empty_document'].includes(suggestion.mode)
    const replace = suggestion.mode === 'replace'
    if (
      snapshot.evidence.scope.mode !== 'selection' ||
      snapshot.targets.length !== 1 ||
      !anchor.wholeParagraph ||
      (placement ? suggestion.mode !== placement : !['replace', 'append', 'new_line'].includes(suggestion.mode)) ||
      (placement === 'empty_document' && text !== '') ||
      (!placement && text === '') ||
      suggestion.start !== (atStart || replace ? 0 : text.length) ||
      suggestion.end !== (atStart ? 0 : text.length) ||
      suggestion.original !== (replace ? text : '') ||
      anchor.reference.scope.story !== 'body'
    )
      throw new PlanningFailure('proposal_unsupported')
  }
  if (
    suggestion.start > suggestion.end ||
    !boundary(text, suggestion.start) ||
    !boundary(text, suggestion.end) ||
    text.slice(suggestion.start, suggestion.end) !== suggestion.original ||
    (suggestion.operation === 'insert_text' && suggestion.start !== suggestion.end) ||
    (suggestion.operation === 'replace_text' && suggestion.start === suggestion.end && suggestion.text !== '') ||
    (suggestion.operation === 'delete_text' && suggestion.start === suggestion.end) ||
    (suggestion.operation === 'set_style' &&
      (!anchor.wholeParagraph || suggestion.start !== 0 || suggestion.end !== text.length))
  )
    throw new PlanningFailure('proposal_invalid')
  // Repeated text is allowed only with independently different semantic/rich/neighborhood evidence.
  if (
    snapshot.targets.filter(
      t =>
        t.reference.expectedText === text &&
        t.reference.blockFingerprint === anchor.reference.blockFingerprint &&
        t.reference.containerId === anchor.reference.containerId &&
        same(t.reference.scope, anchor.reference.scope) &&
        same(t.path, anchor.path) &&
        t.reference.before === anchor.reference.before &&
        t.reference.after === anchor.reference.after,
    ).length > 1
  )
    throw new PlanningFailure('proposal_ambiguous')
  const requiredCapabilities = capabilitiesFor(suggestion, anchor)
  if (requiredCapabilities.some(c => !snapshot.capabilities[c]) || snapshot.access !== 'read_write')
    throw new PlanningFailure('proposal_unsupported')
  const sources = suggestion.sourceIds.map(sourceId => {
    const source = snapshot.targets.find(t => t.source.id === sourceId)?.source
    if (!source) throw new PlanningFailure('proposal_invalid')
    return source
  })
  const target = {
    ...anchor.reference,
    start: suggestion.start,
    end: suggestion.end,
    expectedText: suggestion.original,
    contentFingerprint: await digest(hash, suggestion.original, signal),
    before: text.slice(Math.max(0, suggestion.start - 128), suggestion.start),
    after: text.slice(suggestion.end, suggestion.end + 128),
  }
  const richContent =
    suggestion.operation === 'insert_content'
      ? (await import('./markdown.ts')).convertNewContent(suggestion.text, suggestion.format)
      : undefined
  if (suggestion.operation === 'insert_content' && suggestion.mode === 'append' && richContent) {
    const first = richContent.blocks[0]!
    if (anchor.style !== 'Normal' || first.type !== 'paragraph' || first.style !== 'Normal' || first.list)
      throw new PlanningFailure('proposal_unsupported')
  }
  return {
    id,
    suggestion,
    anchor,
    ...(destination ? { destination } : {}),
    target,
    ...(textSpan !== undefined ? { textSpan } : {}),
    original: suggestion.original,
    replacement:
      'text' in suggestion ? suggestion.text : suggestion.operation === 'delete_text' ? '' : suggestion.original,
    sources,
    requiredCapabilities,
    requiredPermissions: ['document_write', 'fresh_target_preflight'],
    preservation:
      suggestion.operation === 'insert_content'
        ? 'new_content_only'
        : suggestion.operation === 'organize'
          ? 'organization_only'
          : suggestion.operation === 'move_paragraph'
            ? 'paragraph_order'
            : suggestion.operation === 'replace_cell'
              ? 'cell_text_only'
              : 'plain_text_only',
    ...(richContent ? { richContent } : {}),
  }
}
