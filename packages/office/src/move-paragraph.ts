import { ExecutionFailure, type ExecutionGuard, type ExecutionResult, type PlannedChange } from '@word-gpt-plus/core'

import { contextMarkupFingerprint } from './context-markup.ts'
import { type NativeEditContext } from './edit-context.ts'
import { failure, unchanged } from './execution-state.ts'
import { readLive, verifyPosition } from './live-ranges.ts'
import { paragraphMoveProof } from './local-edit-markup.ts'

export async function moveParagraph(
  session: NativeEditContext,
  change: PlannedChange,
  guard: ExecutionGuard,
  dispatch: () => Promise<void>,
): Promise<ExecutionResult> {
  const source = session.states.get(change.target.blockId)
  const destination = session.states.get(change.destination?.reference.blockId ?? '')
  if (!source || !destination || session.nativeTracking || !['Normal', 'NoSpacing'].includes(source.style))
    throw new ExecutionFailure('unsupported')
  const style = source.style as 'Normal' | 'NoSpacing'
  session.beginOperation()
  let proof: Awaited<ReturnType<typeof paragraphMoveProof>> | undefined
  let dispatched = false,
    syncFailed = false,
    copyId: string | undefined
  try {
    await session.active(guard)
    await Word.run(session.seed.root, async context => {
      const preflight = async () => {
        const live = await readLive(session, context, guard)
        if (live.some(item => !unchanged(item) || !item.plain)) throw new ExecutionFailure('stale_target')
        await verifyPosition(session, context, guard)
        await session.safety(
          context,
          live.map(item => item.paragraph.getRange('Whole')),
          guard,
        )
        const body = context.document.body.getRange('Content').getOoxml()
        await context.sync()
        session.check(guard)
        return { xml: body.value, anchor: live.find(item => item.state === destination)! }
      }
      const initial = await preflight()
      const expected = await paragraphMoveProof(initial.xml, source, destination)
      proof = expected
      await dispatch()
      await session.active(guard)
      const final = await preflight()
      if ((await contextMarkupFingerprint(final.xml)) !== expected.before) throw new ExecutionFailure('stale_target')
      session.seed.check()
      session.check(guard)
      dispatched = true
      const copy = final.anchor.range.insertParagraph(source.text, 'After')
      copy.styleBuiltIn = style
      copy.load('uniqueLocalId')
      try {
        await context.sync()
      } catch {
        syncFailed = true
        throw new ExecutionFailure('sync_failed')
      }
      copyId = copy.uniqueLocalId
      if (!copyId || copyId === source.id || copyId === destination.id)
        throw new ExecutionFailure('postcondition_failed')
      await session.active(guard)
      const original = context.document.getParagraphByUniqueLocalId(source.id)
      const anchor = context.document.getParagraphByUniqueLocalId(destination.id)
      const next = anchor.getNextOrNullObject()
      next.load('uniqueLocalId,isNullObject,styleBuiltIn')
      await session.safety(
        context,
        [original.getRange('Whole'), anchor.getRange('Whole'), copy.getRange('Whole')],
        guard,
      )
      const copied = context.document.body.getRange('Content').getOoxml()
      await context.sync()
      if (
        next.isNullObject ||
        next.uniqueLocalId !== copyId ||
        next.styleBuiltIn !== style ||
        !(await expected.preserved(copied.value, true))
      )
        throw new ExecutionFailure('postcondition_failed')
      // Preserve the original until a separate read proves the copy and all surrounding content.
      session.seed.check()
      session.check(guard)
      original.delete()
      try {
        await context.sync()
      } catch {
        syncFailed = true
        throw new ExecutionFailure('sync_failed')
      }
    })
  } catch (error) {
    if (!dispatched) throw error instanceof ExecutionFailure ? error : new ExecutionFailure('unsupported')
  }
  const expected = proof!
  try {
    return await Word.run(async context => {
      session.identity()
      const body = context.document.body.getRange('Content').getOoxml()
      const anchor = context.document.getParagraphByUniqueLocalId(destination.id)
      anchor.load('uniqueLocalId')
      const next = anchor.getNextOrNullObject()
      next.load('uniqueLocalId,isNullObject,styleBuiltIn')
      await context.sync()
      session.identity()
      const after = await contextMarkupFingerprint(body.value)
      if (after === expected.before)
        return failure(
          syncFailed ? 'sync_failed' : 'postcondition_failed',
          expected.before,
          after,
          'failed',
          syncFailed,
        )
      if (
        anchor.uniqueLocalId !== destination.id ||
        !copyId ||
        next.isNullObject ||
        next.uniqueLocalId !== copyId ||
        next.styleBuiltIn !== style ||
        !(await expected.preserved(body.value, false))
      )
        throw new ExecutionFailure('postcondition_failed')
      await session.safety(context, [next.getRange('Whole')], () => {})
      const confirmed = context.document.body.getRange('Content').getOoxml()
      await context.sync()
      session.identity()
      if ((await contextMarkupFingerprint(confirmed.value)) !== after)
        throw new ExecutionFailure('postcondition_failed')
      return {
        status: 'applied',
        code: syncFailed ? 'sync_failed' : 'ok',
        dispatched: true,
        syncFailed,
        before: expected.before,
        after,
      }
    })
  } catch {
    return failure(syncFailed ? 'sync_failed' : 'postcondition_failed', expected.before, null, 'unknown', syncFailed)
  }
}
