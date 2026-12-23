import {
  ContextFailure,
  type ContextScope,
  type LocalPlanningRequest,
  type PlanningTarget,
  type StructuralSnapshot,
} from '@word-gpt-plus/core'

import { assertDraftBoundary, cellProof, queueCellProof } from './local-edit-markup.ts'
import { inside } from './paragraph-window.ts'
import { readStoryBody, separateStory } from './story.ts'

/** Identify the containing story before loading any selected content. */
export async function resolveReadScope(
  host: Word.Document,
  requested: ContextScope,
  local: LocalPlanningRequest | undefined,
  sync: () => Promise<void>,
) {
  let body = host.body
  let story: StructuralSnapshot['story'] = 'body'
  const selection = requested.mode === 'selection' ? host.getSelection() : null
  if (selection) {
    body = selection.parentBody
    body.load('type')
    await sync()
    for (let depth = 0; body.type === 'TableCell' && depth < 8; depth++) {
      body = body.parentBodyOrNullObject
      body.load('type')
      await sync()
      if (body.isNullObject) throw new ContextFailure('context_unavailable')
    }
    const types: Record<string, StructuralSnapshot['story']> = {
      MainDoc: 'body',
      Section: 'body',
      Header: 'header',
      Footer: 'footer',
      Footnote: 'footnote',
      Endnote: 'endnote',
    }
    const selectedStory = types[body.type]
    if (!selectedStory || (requested.bodyOnly && selectedStory !== 'body'))
      throw new ContextFailure('context_unavailable')
    story = selectedStory
  }
  if (separateStory(requested.mode)) {
    body = await readStoryBody(host, requested, sync)
    story = requested.mode === 'section' ? 'body' : requested.mode
  }
  let localRequest = local
  if (selection && local === 'draft') {
    selection.load('text')
    const collapsed = selection.compareLocationWith(selection.getRange('Start'))
    await sync()
    // An inline picture can be a nonempty selection with no Range.text.
    if (selection.text !== '' || collapsed.value !== 'Equal') localRequest = undefined
  }
  if (localRequest) {
    if (!selection || story !== 'body') throw new ContextFailure('context_unavailable')
    body = host.body
  }
  // Only explicit local boundary checks may inspect the complete, size-limited body markup.
  const root = body.getRange('Content')
  let localAnchor: PlanningTarget['local']

  let anchor = selection
  if (selection) {
    if (localRequest) {
      const placement = localRequest === 'draft' ? 'empty_document' : localRequest
      const edge = placement === 'empty_document' || placement === 'start' || placement === 'end'
      const paragraph =
        placement === 'end'
          ? body.paragraphs.getLastOrNullObject()
          : edge
            ? body.paragraphs.getFirstOrNullObject()
            : selection.paragraphs.getFirstOrNullObject()
      paragraph.load('isNullObject,tableNestingLevel,styleBuiltIn')
      await sync()
      if (
        paragraph.isNullObject ||
        paragraph.tableNestingLevel !== (placement === 'cell' ? 1 : 0) ||
        (placement === 'empty_document' && paragraph.styleBuiltIn !== 'Normal')
      )
        throw new ContextFailure('context_unavailable')
      anchor = paragraph.getRange('Content')
      anchor.load('text')
      const selectionLocation = selection.compareLocationWith(
        placement === 'start' || placement === 'end' ? root : anchor,
      )
      const anchorLocation = anchor.compareLocationWith(root)
      const bodyMarkup = edge ? root.getOoxml() : undefined
      const cell = placement === 'cell' ? queueCellProof(paragraph, anchor) : undefined
      await sync()
      if (!inside(selectionLocation.value) || !inside(anchorLocation.value)) throw new ContextFailure('context_stale')
      if (edge) assertDraftBoundary(bodyMarkup!.value, placement, anchor.text)
      localAnchor = placement === 'cell' ? (await cellProof(cell!, anchor.text)).anchor : { kind: 'draft', placement }
    }
  }
  return { body, story, selection, root, anchor, localAnchor }
}
