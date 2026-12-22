import { ExecutionFailure, type RichContent } from '@word-gpt-plus/core'

import { newContentProof } from './new-content-ooxml.ts'
import { inside } from './paragraph-window.ts'

interface InsertionCheck {
  context: Word.RequestContext
  range: Word.Range
  container: Word.Range
  terminal: RichContent['blocks'][number]
  proof: string
  identity: () => void
}

/** After dispatch the insert must be classified even if Stop was requested.
 * Never expand a write range or absorb an earlier run in the same paragraph.
 */
export async function verifyInsertedContent({ context, range, container, terminal, proof, identity }: InsertionCheck) {
  const original = range.getOoxml()
  const membership = range.compareLocationWith(container)
  const first = range.paragraphs.getFirstOrNullObject()
  first.load('uniqueLocalId,isNullObject')
  // Word can omit a final inline image, blank line or paragraph formatting when
  // the content-only range stops immediately before the paragraph mark.
  const needsMark =
    terminal.type === 'image' ||
    (terminal.type === 'paragraph' &&
      (terminal.style !== 'Normal' || terminal.list !== null || terminal.runs.every(run => !run.text)))
  const last = needsMark ? range.paragraphs.getLastOrNullObject() : undefined
  const atBoundary = () => last && range.getRange('End').compareLocationWith(last.getRange('Content').getRange('End'))
  const sameEnd = atBoundary()
  await context.sync()
  identity()
  if (!inside(membership.value) || first.isNullObject || !first.uniqueLocalId)
    throw new ExecutionFailure('postcondition_failed')
  let observed = original.value
  if (last && sameEnd?.value === 'Equal') {
    const withMark = range.expandTo(last.getRange('Whole').getRange('End')).getOoxml()
    const stillSameEnd = atBoundary()
    const stillInside = range.compareLocationWith(container)
    await context.sync()
    identity()
    if (stillSameEnd?.value !== 'Equal' || !inside(stillInside.value))
      throw new ExecutionFailure('postcondition_failed')
    observed = withMark.value
  }
  if (newContentProof(observed, terminal.type) !== proof) throw new ExecutionFailure('postcondition_failed')
  return { first, observed }
}
