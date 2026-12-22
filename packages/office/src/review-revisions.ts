import { ExecutionFailure, type ExecutionGuard, type ExecutionResult, type PlannedChange } from '@word-gpt-plus/core'

import { type NativeEditContext } from './edit-context.ts'
import { failure, unchanged } from './execution-state.ts'
import { afterInsertion } from './inserted-text.ts'
import { readLive, verifyPosition } from './live-ranges.ts'
import { readVerifiedRevisions } from './native-revisions.ts'
import { inspectPlanningMarkup } from './planning-markup.ts'
import { inspectTrackedText } from './tracked-text.ts'

async function ownedRevisionObjects(
  session: NativeEditContext,
  context: Word.RequestContext,
  changeId: string,
  guard: ExecutionGuard,
) {
  const owned = session.tracked.get(changeId)
  if (!owned) throw new ExecutionFailure('recovery_unavailable')
  await session.active(guard)
  const live = await readLive(session, context, guard)
  if (live.some(s => !unchanged(s) || !s.plain)) throw new ExecutionFailure('stale_target')
  const affected = live.find(s => s.state === owned.state)!
  const proof = inspectTrackedText(affected.xml, owned.before, owned.after, owned.start, owned.removed, owned.added)
  if (JSON.stringify(proof) !== JSON.stringify(owned.proof)) throw new ExecutionFailure('stale_target')
  const revisions = await readVerifiedRevisions(context, affected.range, owned.proof, () => session.identity())
  await session.safety(
    context,
    live.map(s => s.range),
    guard,
    session.revisionEvidence(live),
  )
  await verifyPosition(session, context, guard)
  const final = await readLive(session, context, guard)
  if (final.some(s => !unchanged(s) || !s.plain)) throw new ExecutionFailure('stale_target')
  session.check(guard)
  return { owned, revisions, affected }
}
export async function navigateRevision(
  session: NativeEditContext,
  changeId: string,
  index: number,
  guard: ExecutionGuard,
): Promise<void> {
  session.beginOperation()
  await Word.run(session.seed.root, async context => {
    const { revisions } = await ownedRevisionObjects(session, context, changeId, guard)
    const revision = revisions[index]
    if (!revision) throw new ExecutionFailure('stale_target')
    guard()
    revision.getRange().select('Select')
    await context.sync()
  })
}
export async function reviewRevisions(
  session: NativeEditContext,
  change: PlannedChange,
  action: 'accept' | 'reject',
  guard: ExecutionGuard,
  dispatch: () => Promise<void>,
): Promise<ExecutionResult> {
  session.beginOperation()
  const owned = session.tracked.get(change.id)
  if (!owned) throw new ExecutionFailure('recovery_unavailable')
  const before = owned.state.rich
  let dispatched = false,
    syncFailed = false
  try {
    await Word.run(session.seed.root, async context => {
      await ownedRevisionObjects(session, context, change.id, guard)
      await dispatch()
      const { revisions } = await ownedRevisionObjects(session, context, change.id, guard)
      guard()
      dispatched = true
      for (const revision of [...revisions].reverse()) revision[action]()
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
  try {
    await session.active()
    return await Word.run(session.seed.root, async context => {
      const inserted =
        action === 'accept' ? afterInsertion(undefined, owned.start, owned.removed, owned.added) : undefined
      const pending = { state: owned.state, inserted }
      const live = await readLive(session, context, undefined, pending)
      const affected = live.find(s => s.state === owned.state)!
      const remaining = affected.range.getTrackedChanges()
      remaining.load('items/type')
      await context.sync()
      session.identity()
      const expected = action === 'accept' ? owned.after : owned.before
      const plain = inspectPlanningMarkup(affected.xml, affected.text, inserted).contentSupport === 'plain_text'
      if (
        remaining.items.length ||
        !plain ||
        affected.text !== expected ||
        affected.style !== owned.state.style ||
        live.some(s => s.state !== owned.state && !unchanged(s))
      )
        throw new ExecutionFailure('postcondition_failed')
      await session.safety(
        context,
        live.map(s => s.range),
        () => {},
        session.revisionEvidence(live).map((evidence, index) => (live[index]!.state === owned.state ? [] : evidence)),
      )
      const final = await readLive(session, context, undefined, pending)
      if (
        final.some(
          s =>
            s.rich !== live.find(c => c.state === s.state)!.rich ||
            s.text !== live.find(c => c.state === s.state)!.text ||
            s.style !== live.find(c => c.state === s.state)!.style,
        )
      )
        throw new ExecutionFailure('postcondition_failed')
      Object.assign(owned.state, { text: affected.text, rich: affected.rich })
      if (inserted) session.insertedText.set(owned.state, inserted)
      session.tracked.delete(change.id)
      return {
        status: 'applied',
        code: syncFailed ? 'sync_failed' : 'ok',
        dispatched: true,
        syncFailed,
        before,
        after: affected.rich,
      }
    })
  } catch {
    return failure(syncFailed ? 'sync_failed' : 'postcondition_failed', before, null, 'unknown', syncFailed)
  }
}
