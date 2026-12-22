import { ExecutionFailure, type ExecutionGuard, type ExecutionResult, type PlannedChange } from '@word-gpt-plus/core'

import { contextMarkupFingerprint } from './context-markup.ts'
import { type NativeEditContext } from './edit-context.ts'
import { failure, onSide, unchanged } from './execution-state.ts'
import { verifyInsertedContent } from './inserted-content.ts'
import { readLive, verifyPosition } from './live-ranges.ts'
import { assertDraftBoundary } from './local-edit-markup.ts'
import { compileNewContent, newContentProof } from './new-content-ooxml.ts'

async function preserved(session: NativeEditContext, inserted: Word.Range): Promise<void> {
  session.identity()
  await Word.run(session.seed.root, async context => {
    const values = session.guards.map(g => {
      g.range.load('text')
      return { g, xml: g.range.getOoxml(), relation: g.side ? g.range.compareLocationWith(inserted) : null }
    })
    await context.sync()
    session.identity()
    for (const { g, xml, relation } of values)
      if (
        g.range.text !== g.text ||
        (await contextMarkupFingerprint(xml.value)) !== g.rich ||
        (g.side && !onSide(relation!.value, g.side))
      )
        throw new ExecutionFailure('stale_target')
  })
}
/** One pessimistically journaled structural operation. No parsed existing content is serialized. */
export async function insertContent(
  session: NativeEditContext,
  change: PlannedChange,
  guard: ExecutionGuard,
  dispatch: () => Promise<void>,
): Promise<ExecutionResult> {
  const suggestion = change.suggestion
  if (suggestion.operation !== 'insert_content' || !change.richContent || change.preservation !== 'new_content_only')
    throw new ExecutionFailure('unsupported')
  session.beginOperation()
  const state = session.states.get(change.target.blockId)
  if (!state) throw new ExecutionFailure('stale_target')
  const placement = change.anchor.local?.kind === 'draft' ? change.anchor.local.placement : undefined
  const side =
    placement === 'before' || placement === 'start'
      ? 'Before'
      : placement === 'after' || placement === 'end' || suggestion.mode === 'new_line'
        ? 'After'
        : null
  const xml = compileNewContent(change.richContent),
    proof = newContentProof(xml)
  let inserted: Word.Range | null = null,
    dispatched = false,
    syncFailed = false
  try {
    await session.active(guard)
    await Word.run(session.seed.root, async context => {
      let live = await readLive(session, context, guard)
      if (live.some(s => !unchanged(s) || !s.plain)) throw new ExecutionFailure('stale_target')
      await session.safety(
        context,
        live.map(s => s.range),
        guard,
      )
      await verifyPosition(session, context, guard)
      await dispatch()
      live = await readLive(session, context, guard)
      if (live.some(s => !unchanged(s) || !s.plain)) throw new ExecutionFailure('stale_target')
      await session.safety(
        context,
        live.map(s => s.range),
        guard,
      )
      await verifyPosition(session, context, guard)
      await session.active(guard)
      session.check(guard)
      session.seed.check()
      // Close the awaited active-document check with another full target/surroundings read.
      const body = context.document.body
      if (placement && side === 'Before' && typeof body.paragraphs.getLastOrNullObject !== 'function')
        throw new ExecutionFailure('unsupported')
      const edgePlacement =
        placement === 'empty_document' || placement === 'start' || placement === 'end' ? placement : undefined
      const edge =
        edgePlacement === 'end'
          ? body.paragraphs.getLastOrNullObject()
          : edgePlacement
            ? body.paragraphs.getFirstOrNullObject()
            : undefined
      edge?.load('isNullObject,uniqueLocalId')
      const bodyMarkup = edge ? body.getRange('Content').getOoxml() : undefined
      const final = await readLive(session, context, guard)
      const target = final.find(s => s.state === state)!
      if (
        final.some(s => !unchanged(s) || !s.plain) ||
        target.text !== change.anchor.reference.expectedText ||
        state.base !== 0
      )
        throw new ExecutionFailure('stale_target')
      if (edge && edgePlacement) {
        if (
          edge.isNullObject ||
          edge.uniqueLocalId !== state.id ||
          (edgePlacement === 'empty_document' && state.style !== 'Normal')
        )
          throw new ExecutionFailure('stale_target')
        assertDraftBoundary(bodyMarkup!.value, edgePlacement, target.text)
      }
      session.check(guard)
      session.seed.check()
      dispatched = true
      // Retained new_line semantics: a native paragraph after the selected paragraph.
      // Both native commands are in this same classified operation; failure may be partial.
      const range = side
        ? target.range.insertParagraph('', side).getRange('Content')
        : suggestion.mode === 'append'
          ? target.range.getRange('End')
          : target.range
      inserted = range.insertOoxml(xml, suggestion.mode === 'append' ? 'Start' : 'Replace').track()
      session.owned.push(inserted)
      try {
        await context.sync()
      } catch {
        syncFailed = true
        throw new ExecutionFailure('sync_failed')
      }
    })
  } catch (error) {
    if (!dispatched) throw error instanceof ExecutionFailure ? error : new ExecutionFailure('unsupported')
    syncFailed = true
  }
  // Never skip classification after a dispatched operation, even after Stop or failed sync.
  try {
    if (!inserted) throw new ExecutionFailure('postcondition_failed')
    await preserved(session, inserted)
    const result = await Word.run(inserted, async context => {
      const range = inserted!
      const { first, observed } = await verifyInsertedContent({
        context,
        range,
        container: placement ? context.document.body.getRange('Content') : session.seed.root,
        terminal: change.richContent!.blocks.at(-1)!,
        proof,
        identity: () => session.identity(),
      })
      const insertedId = first.uniqueLocalId
      // Fresh active-document read, separate from the tracked insertion batch.
      await Word.run(async active => {
        const paragraph = active.document.getParagraphByUniqueLocalId(insertedId)
        paragraph.load('uniqueLocalId')
        await active.sync()
        session.identity()
        if (paragraph.uniqueLocalId !== insertedId) throw new ExecutionFailure('stale_target')
      })
      await session.safety(context, [range], () => {})
      if (side || suggestion.mode === 'append') {
        const original = context.document.getParagraphByUniqueLocalId(state.id)
        const anchor = original.getRange('Content')
        anchor.load('text')
        const anchorXml = anchor.getOoxml()
        const location = placement && side ? range.compareLocationWith(original.getRange('Whole')) : null
        const adjacent =
          placement && side
            ? side === 'Before'
              ? original.getPreviousOrNullObject()
              : original.getNextOrNullObject()
            : null
        const placed = adjacent && (side === 'Before' ? range.paragraphs.getLastOrNullObject() : first)
        adjacent?.load('isNullObject,uniqueLocalId')
        placed?.load('isNullObject,uniqueLocalId')
        await context.sync()
        if (side) {
          if (
            anchor.text !== state.text ||
            (await contextMarkupFingerprint(anchorXml.value)) !== state.rich ||
            (location && !onSide(location.value, side)) ||
            (adjacent &&
              (!placed ||
                adjacent.isNullObject ||
                placed.isNullObject ||
                adjacent.uniqueLocalId !== placed.uniqueLocalId))
          )
            throw new ExecutionFailure('postcondition_failed')
        } else {
          const first = change.richContent!.blocks[0]!
          if (first.type !== 'paragraph' || anchor.text !== state.text + first.runs.map(r => r.text).join(''))
            throw new ExecutionFailure('postcondition_failed')
        }
      }
      return {
        status: 'applied',
        code: syncFailed ? 'sync_failed' : 'ok',
        dispatched: true,
        syncFailed,
        before: state.rich,
        after: await contextMarkupFingerprint(observed),
      } as ExecutionResult
    })
    await preserved(session, inserted)
    return result
  } catch {
    // Structural partial states cannot safely be retried or inverted from paragraph text.
    return failure(syncFailed ? 'sync_failed' : 'postcondition_failed', state.rich, null, 'unknown', syncFailed)
  }
}
