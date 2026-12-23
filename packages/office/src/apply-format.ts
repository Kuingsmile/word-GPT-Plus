import {
  ExecutionFailure,
  type ExecutionGuard,
  type ExecutionResult,
  organizationUnchanged,
  type PlannedChange,
} from '@word-gpt-plus/core'

import { type NativeEditContext } from './edit-context.ts'
import { failure, unchanged } from './execution-state.ts'
import { readLive, verifyPosition } from './live-ranges.ts'
import { organizationPayload, organizationPreserved } from './organization-markup.ts'

export async function organize(
  session: NativeEditContext,
  change: PlannedChange,
  guard: ExecutionGuard,
  dispatch: () => Promise<void>,
): Promise<ExecutionResult> {
  if (
    change.suggestion.operation !== 'organize' ||
    session.nativeTracking ||
    session.snapshot.evidence.story !== 'body'
  )
    throw new ExecutionFailure('unsupported')
  session.beginOperation()
  const format = change.suggestion.format
  const state = session.states.get(change.target.blockId)
  if (!state?.organization) throw new ExecutionFailure('unsupported')
  const newList = format.kind === 'paragraph' && !!format.list && !state.organization.list
  const previous = change.anchor.reference.previousBlockId
  const preceding = newList && previous ? session.states.get(previous) : undefined
  const previousList = preceding?.organization?.list
  const joinId =
    format.kind === 'paragraph' &&
    previousList &&
    previousList.type === format.list?.type &&
    previousList.level === format.list.level
      ? preceding?.createdListId
      : undefined
  let dispatched = false,
    syncFailed = false,
    before = '',
    originalXml = '',
    expectedText = state.text
  if (format.kind === 'paragraph' && format.pageBreak && !state.organization.pageBreak)
    expectedText = '\f' + expectedText
  try {
    await session.active(guard)
    await Word.run(session.seed.root, async context => {
      const preflight = async () => {
        const current = await readLive(session, context, guard)
        if (current.some(s => !unchanged(s) || !s.plain)) throw new ExecutionFailure('stale_target')
        await verifyPosition(session, context, guard)
        await session.safety(
          context,
          current.map(s => s.range),
          guard,
        )
        const live = current.find(s => s.state === state)!
        if (!live.organization || JSON.stringify(live.organization) !== JSON.stringify(state.organization))
          throw new ExecutionFailure('stale_target')
        if (joinId !== undefined) {
          const previousParagraph = live.paragraph.getPreviousOrNullObject()
          previousParagraph.load('uniqueLocalId')
          await context.sync()
          session.check(guard)
          if (previousParagraph.isNullObject || previousParagraph.uniqueLocalId !== preceding?.id)
            throw new ExecutionFailure('stale_target')
        }
        if (format.kind === 'paragraph' && format.style?.kind === 'custom') {
          const style = context.document.getStyles().getByNameOrNullObject(format.style.name)
          style.load('isNullObject,type')
          await context.sync()
          session.check(guard)
          if (style.isNullObject || style.type !== 'Paragraph') throw new ExecutionFailure('unsupported')
        }
        return live
      }
      const initial = await preflight()
      originalXml = initial.xml
      before = initial.rich
      const originalPayload = await organizationPayload(initial.xml, format, newList)
      await dispatch()
      await session.active(guard)
      const final = await preflight()
      if ((await organizationPayload(final.xml, format, newList)) !== originalPayload)
        throw new ExecutionFailure('stale_target')
      session.seed.check()
      session.check(guard)
      dispatched = true
      if (format.kind === 'table') final.table!.styleBuiltIn = format.style
      else {
        const paragraph = final.paragraph
        if (format.style?.kind === 'builtin') paragraph.styleBuiltIn = format.style.name
        if (format.style?.kind === 'custom') paragraph.style = format.style.name
        if (format.list) {
          if (joinId !== undefined) paragraph.attachToList(joinId, format.list.level)
          else if (newList) {
            if (format.list.type === 'existing') throw new ExecutionFailure('unsupported')
            const list = paragraph.startNewList()
            if (format.list.type === 'bullet') list.setLevelBullet(format.list.level, 'Solid')
            else list.setLevelNumbering(format.list.level, 'Arabic')
            if (format.list.level) paragraph.listItem.level = format.list.level
          } else paragraph.listItem.level = format.list.level
        }
        if (format.leftIndent !== undefined) paragraph.leftIndent = format.leftIndent
        if (format.firstLineIndent !== undefined) paragraph.firstLineIndent = format.firstLineIndent
        if (format.pageBreak && !state.organization!.pageBreak)
          final.range.getRange('Start').insertBreak('Page', 'Before')
      }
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
      const current = await readLive(session, context)
      const live = current.find(s => s.state === state)!
      await session.safety(
        context,
        current.map(s => s.range),
        () => {},
      )
      const final = await readLive(session, context)
      if (final.some(s => s.rich !== current.find(c => c.state === s.state)!.rich))
        throw new ExecutionFailure('postcondition_failed')
      const listId = newList && live.organization?.list ? live.paragraph.listOrNullObject.id : undefined
      if (
        current.every(s => s.state === state || unchanged(s)) &&
        (live.text === expectedText || live.text === state.text) &&
        live.organization &&
        organizationUnchanged(live.organization, format) &&
        (!newList || (Number.isInteger(listId) && (joinId === undefined || listId === joinId))) &&
        (await organizationPreserved(originalXml, live.xml, format, newList))
      ) {
        if (listId !== undefined) state.createdListId = listId
        Object.assign(state, { text: live.text, style: live.style, rich: live.rich, organization: live.organization })
        return {
          status: 'applied',
          code: syncFailed ? 'sync_failed' : 'ok',
          dispatched: true,
          syncFailed,
          before,
          after: live.rich,
        }
      }
      return failure(
        syncFailed ? 'sync_failed' : 'postcondition_failed',
        before,
        live.rich,
        current.every(unchanged) ? 'failed' : 'unknown',
        syncFailed,
      )
    })
  } catch {
    return failure('postcondition_failed', before, null, 'unknown', syncFailed)
  }
}
