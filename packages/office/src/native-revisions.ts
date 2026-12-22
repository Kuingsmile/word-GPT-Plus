import { ExecutionFailure } from '@word-gpt-plus/core'

import { inside } from './paragraph-window.ts'
import type { TrackedTextProof } from './tracked-text.ts'

/** Match a tracked paragraph's native revision objects against its independent
 * markup proof. Word's collection order is not a stable identity.
 */
export async function readVerifiedRevisions(
  context: Word.RequestContext,
  range: Word.Range,
  proof: TrackedTextProof,
  identity: () => void,
): Promise<Word.TrackedChange[]> {
  const changes = range.getTrackedChanges()
  changes.load('items/author,items/date,items/text,items/type')
  const original = range.getReviewedText('Original'),
    current = range.getReviewedText('Current')
  await context.sync()
  identity()
  if (original.value !== proof.original || changes.items.length !== proof.revisions.length)
    throw new ExecutionFailure('stale_target')
  const ordered = matchRevisions(changes.items, proof.revisions)
  const ranges = ordered.map(revision => revision.getRange())
  const relations = ranges.map(revision => revision.compareLocationWith(range))
  await context.sync()
  identity()
  if (relations.some(r => !inside(r.value))) throw new ExecutionFailure('stale_target')
  if (current.value !== proof.current) {
    // Some native hosts return both insertion and deletion text for Current, even in No Markup.
    // Admit that shape only with an independent exact native range decomposition of every revision.
    if (current.value !== proof.markup) throw new ExecutionFailure('stale_target')
    range.load('text')
    const spans = ranges.map(revision => {
      const prefix = range.getRange('Start').expandTo(revision.getRange('Start'))
      const suffix = revision.getRange('End').expandTo(range.getRange('End'))
      for (const part of [revision, prefix, suffix]) part.load('text')
      return { text: revision, prefix, suffix }
    })
    await context.sync()
    identity()
    const projection = range.text
    const view =
      projection === proof.markup
        ? 'markup'
        : projection === proof.current
          ? 'current'
          : projection === proof.original
            ? 'original'
            : null
    if (!view) throw new ExecutionFailure('stale_target')
    for (const [index, span] of spans.entries()) {
      const expected = proof.spans[index]!
      const start =
        view === 'markup' ? expected.start : view === 'current' ? expected.currentStart : expected.originalStart
      const end = view === 'markup' ? expected.end : view === 'current' ? expected.currentEnd : expected.originalEnd
      if (
        span.text.text !== projection.slice(start, end) ||
        span.prefix.text !== projection.slice(0, start) ||
        span.suffix.text !== projection.slice(end)
      )
        throw new ExecutionFailure('stale_target')
    }
  }
  return ordered
}

export function matchRevisions(
  items: Word.TrackedChange[],
  expected: TrackedTextProof['revisions'],
): Word.TrackedChange[] {
  if (items.length !== expected.length) throw new ExecutionFailure('stale_target')
  const ordered: Word.TrackedChange[] = []
  for (const revision of expected) {
    const matching = items.filter(
      r =>
        r.type === revision.type &&
        r.text === revision.text &&
        r.author === revision.author &&
        r.date.toISOString() === revision.date,
    )
    if (matching.length !== 1 || ordered.includes(matching[0]!)) throw new ExecutionFailure('stale_target')
    ordered.push(matching[0]!)
  }
  return ordered
}
