import {
  ExecutionFailure,
  type ExecutionGuard,
  type ExecutionResult,
  type PlannedChange,
  ProposalStyleSchema,
} from '@word-gpt-plus/core'

import { type NativeEditContext } from './edit-context.ts'
import { type LiveState, unchanged } from './execution-state.ts'
import { readLive, resolvePoint, verifyPosition } from './live-ranges.ts'
import { inside } from './paragraph-window.ts'
import { queuePictures, textSegment } from './picture-paragraph.ts'
import { classifyText } from './text-readback.ts'
import { minimizeTrackedText } from './tracked-text.ts'

const ready = (live: LiveState) => unchanged(live) && (live.plain || !!live.state.pictures)

export async function applyText(
  session: NativeEditContext,
  change: PlannedChange,
  inverse: boolean,
  guard: ExecutionGuard,
  dispatch: () => Promise<void>,
): Promise<ExecutionResult> {
  session.beginOperation()
  session.check(guard)
  await session.active(guard)
  const state = session.states.get(change.target.blockId)
  if (!state) throw new ExecutionFailure('stale_target')
  if (/[\r\n\t\f]/.test(change.original + change.replacement)) throw new ExecutionFailure('unsupported')
  if (inverse && !session.originals.has(change.id)) throw new ExecutionFailure('recovery_unavailable')
  let dispatched = false,
    syncFailed = false,
    before: string | null = null
  let original = inverse ? change.replacement : change.original
  let replacement = inverse ? change.original : change.replacement
  let start = state.base + change.target.start
  if (session.nativeTracking) {
    const minimal = minimizeTrackedText(original, replacement, start)
    original = minimal.removed
    replacement = minimal.added
    start = minimal.start
  }
  const end = start + original.length
  const styleChange = change.suggestion.operation === 'set_style'
  if (state.pictures && (change.textSpan === undefined || styleChange || session.nativeTracking))
    throw new ExecutionFailure('unsupported')
  const newStyle = ProposalStyleSchema.parse(
    styleChange
      ? inverse
        ? session.originals.get(change.id)!.style
        : change.suggestion.operation === 'set_style'
          ? change.suggestion.style
          : state.style
      : state.style,
  )
  const expected = styleChange ? state.text : state.text.slice(0, start) + replacement + state.text.slice(end)
  try {
    await Word.run(session.seed.root, async context => {
      const current = await readLive(session, context, guard)
      if (!current.every(ready)) throw new ExecutionFailure('stale_target')
      await verifyPosition(session, context, guard)
      const live = current.find(s => s.state === state)!
      await session.safety(
        context,
        current.map(s => s.range),
        guard,
        session.revisionEvidence(current),
      )
      if (state.text.slice(start, end) !== original) throw new ExecutionFailure('stale_target')
      const segment = await textSegment(context, live, change.textSpan, () => session.check(guard))
      if (start < segment.start || end > segment.start + segment.text.length) throw new ExecutionFailure('stale_target')
      const from = await resolvePoint(session, context, segment.range, segment.text, start - segment.start, guard)
      const to = await resolvePoint(session, context, segment.range, segment.text, end - segment.start, guard)
      const target = from.expandTo(to)
      if (typeof target.insertText !== 'function' || typeof target.delete !== 'function')
        throw new ExecutionFailure('unsupported')
      target.load('text')
      await context.sync()
      session.check(guard)
      if (target.text !== original) throw new ExecutionFailure('stale_target')
      before = live.cell?.anchor.tableFingerprint ?? live.rich
      // Persist pessimistic dispatch before queuing a content mutation, then repeat fresh host checks.
      await dispatch()
      await session.beginTracking(context, guard)
      const recheck = await readLive(session, context, guard)
      if (!recheck.every(ready)) throw new ExecutionFailure('stale_target')
      await session.safety(
        context,
        recheck.map(s => s.range),
        guard,
        session.revisionEvidence(recheck),
      )
      await verifyPosition(session, context, guard)
      session.check(guard)
      await session.active(guard)
      const finalRange = recheck.find(s => s.state === state)!.range
      const prefix = finalRange.getRange('Start').expandTo(target.getRange('Start'))
      prefix.load('text')
      target.load('text')
      const membership = target.compareLocationWith(finalRange)
      const inSegment = state.pictures ? target.compareLocationWith(segment.range) : null
      const embedded = state.pictures ? queuePictures(target) : null
      await context.sync()
      session.check(guard)
      if (
        prefix.text !== state.text.slice(0, start) ||
        target.text !== original ||
        !inside(membership.value) ||
        (inSegment && !inside(inSegment.value)) ||
        embedded?.items.length
      )
        throw new ExecutionFailure('stale_target')
      await session.safety(
        context,
        recheck.map(s => s.range),
        guard,
        session.revisionEvidence(recheck),
      )
      const final = await readLive(session, context, guard)
      if (!final.every(ready)) throw new ExecutionFailure('stale_target')
      if (!inverse) session.seed.check()
      if (!inverse) session.originals.set(change.id, { text: original, style: state.style })
      dispatched = true
      if (styleChange) live.paragraph.styleBuiltIn = newStyle
      else if (start === end) target.insertText(replacement, 'Start')
      else if (replacement === '') target.delete()
      else target.insertText(replacement, 'Replace')
      try {
        await context.sync()
      } catch {
        syncFailed = true
        // Reject the run callback too: Office.run may implicitly sync unsynchronized commands on success.
        throw new ExecutionFailure('sync_failed')
      }
    })
  } catch (error) {
    if (!dispatched) throw error instanceof ExecutionFailure ? error : new ExecutionFailure('unsupported')
    syncFailed = true
  }
  // Cancellation or revocation cannot skip classification of an already dispatched write.
  // A separate run independently rereads after a rejected sync; no content mutation is repeated.
  return await classifyText(
    session,
    state,
    expected,
    newStyle,
    before!,
    syncFailed,
    styleChange ? undefined : { change, start, original, replacement },
  )
}
