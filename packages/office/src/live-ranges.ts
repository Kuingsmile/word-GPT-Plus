import { ExecutionFailure, type ExecutionGuard } from '@word-gpt-plus/core'

import { contextMarkupFingerprint } from './context-markup.ts'
import { type NativeEditContext } from './edit-context.ts'
import { type LiveState, onSide, type PendingReadback } from './execution-state.ts'
import { cellProof, queueCellProof } from './local-edit-markup.ts'
import { readVerifiedRevisions } from './native-revisions.ts'
import { nativeOrganizationState } from './organization-markup.ts'
import { inside } from './paragraph-window.ts'
import { queuePictures } from './picture-paragraph.ts'
import { inspectPlanningMarkup } from './planning-markup.ts'
import { inspectTrackedText } from './tracked-text.ts'

/** Reacquire each paragraph, protection and all observed surroundings for every command. */
export async function readLive(
  session: NativeEditContext,
  context: Word.RequestContext,
  guard?: ExecutionGuard,
  pending?: PendingReadback,
): Promise<LiveState[]> {
  session.identity()
  const selection =
    guard && session.seed.selection ? context.document.getSelection().compareLocationWith(session.seed.selection) : null
  const live = [...session.states.values()].map(state => {
    const paragraph = context.document.getParagraphByUniqueLocalId(state.id)
    paragraph.load('uniqueLocalId,styleBuiltIn')
    if (state.organization) {
      paragraph.load('style,leftIndent,firstLineIndent')
      paragraph.listItemOrNullObject.load('level')
      paragraph.listOrNullObject.load('id,levelTypes')
    }
    const table = state.organization?.kind === 'table' ? paragraph.parentTable : undefined
    table?.load('styleBuiltIn')
    const range = table ? table.getRange() : paragraph.getRange('Content')
    range.load('text')
    return {
      state,
      paragraph,
      table,
      range,
      inlinePictures: queuePictures(range),
      xml: range.getOoxml(),
      reviewed: session.nativeTracking ? range.getReviewedText('Current') : null,
      cell: state.cell ? queueCellProof(paragraph, range) : undefined,
      // Word rebases a retained body's start past an insertion at its first character.
      // Reacquire the same private parent body, retaining paragraph identity and neighbor proofs.
      membership: range.compareLocationWith(
        session.nativeTracking || state.organization
          ? session.seed.root.parentBody.getRange('Content')
          : session.seed.root,
      ),
    }
  })
  const surrounding = session.guards.map(g => {
    g.range.load('text')
    return {
      guard: g,
      xml: g.range.getOoxml(),
      relation: g.side ? g.range.compareLocationWith(live.find(l => l.state.id === g.anchorId)!.range) : null,
    }
  })
  await context.sync()
  session.identity()
  guard?.()
  if (selection && selection.value !== 'Equal') throw new ExecutionFailure('stale_target')
  for (const g of surrounding)
    if (
      g.guard.range.text !== g.guard.text ||
      (await contextMarkupFingerprint(g.xml.value)) !== g.guard.rich ||
      (g.guard.side && !onSide(g.relation!.value, g.guard.side))
    )
      throw new ExecutionFailure('stale_target')
  const result: LiveState[] = []
  for (const item of live) {
    const expectedPictures = item.state.pictures ? item.state.pictures.textSpans.length - 1 : 0
    if (
      !inside(item.membership.value) ||
      item.paragraph.uniqueLocalId !== item.state.id ||
      item.inlinePictures.items.length !== expectedPictures
    )
      throw new ExecutionFailure('stale_target')
    const cell = item.cell ? await cellProof(item.cell, item.range.text) : undefined
    if (
      cell &&
      (cell.anchor.row !== item.state.cell?.anchor.row || cell.anchor.column !== item.state.cell.anchor.column)
    )
      throw new ExecutionFailure('stale_target')
    const pendingHere = pending?.state === item.state ? pending : undefined
    const inserted = pendingHere?.inserted ?? session.insertedText.get(item.state)
    const support =
      cell || item.state.pictures ? null : inspectPlanningMarkup(item.xml.value, item.range.text, inserted)
    const organization = item.state.organization
      ? nativeOrganizationState(item.paragraph, item.xml.value, item.table)
      : undefined
    if (
      item.state.createdListId !== undefined &&
      (item.paragraph.listOrNullObject.isNullObject ||
        item.paragraph.listOrNullObject.id !== item.state.createdListId ||
        JSON.stringify(organization?.list) !== JSON.stringify(item.state.organization?.list))
    )
      throw new ExecutionFailure('stale_target')
    const owned =
      pendingHere?.tracked ?? [...session.tracked.values()].find(revisions => revisions.state === item.state)
    let text = item.reviewed?.value ?? item.range.text
    if (owned && support?.contentSupport !== 'plain_text') {
      const proof = inspectTrackedText(
        item.xml.value,
        owned.before,
        owned.after,
        owned.start,
        owned.removed,
        owned.added,
      )
      if (JSON.stringify(proof) !== JSON.stringify(owned.proof)) throw new ExecutionFailure('stale_target')
      await readVerifiedRevisions(context, item.range, owned.proof, () => session.identity())
      guard?.()
      text = proof.current
    }
    const rich = await contextMarkupFingerprint(item.xml.value)
    result.push({
      ...item,
      cell,
      text,
      rich,
      style: item.paragraph.styleBuiltIn,
      ...(organization ? { organization } : {}),
      plain:
        (item.state.organization ? !!organization : !!cell || support?.contentSupport === 'plain_text') ||
        (session.nativeTracking &&
          [...session.tracked.values()].some(t => t.state === item.state) &&
          rich === item.state.rich),
      xml: item.xml.value,
    })
  }
  return result
}
export async function verifyPosition(
  session: NativeEditContext,
  context: Word.RequestContext,
  guard: ExecutionGuard,
): Promise<void> {
  const states = [...session.states.values()].filter(s => s.ordinal !== null)
  if (!states.length) return
  const first = Math.min(...states.map(s => s.ordinal!))
  const count = Math.max(...states.map(s => s.ordinal!)) - first + 1
  const paragraphs = session.seed.root.paragraphs
  paragraphs.load({ uniqueLocalId: true, $skip: first, $top: count })
  await context.sync()
  session.check(guard)
  if (
    paragraphs.items.length !== count ||
    states.some(s => paragraphs.items[s.ordinal! - first]?.uniqueLocalId !== s.id)
  )
    throw new ExecutionFailure('stale_target')
}
export async function resolvePoint(
  session: NativeEditContext,
  context: Word.RequestContext,
  range: Word.Range,
  text: string,
  offset: number,
  guard: ExecutionGuard,
): Promise<Word.Range> {
  if (offset === 0) return range.getRange('Start')
  if (offset === text.length) return range.getRange('End')
  let start = Math.max(0, offset - 128)
  if (/[\uDC00-\uDFFF]/.test(text[start]!)) start++
  const needle = text.slice(start, offset)
  const matches = range.search(needle, {
    matchCase: true,
    matchWildcards: false,
    matchWholeWord: false,
    matchPrefix: false,
    matchSuffix: false,
    ignorePunct: false,
    ignoreSpace: false,
  })
  matches.load('items/text')
  await context.sync()
  session.check(guard)
  if (matches.items.length > 32_768) throw new ExecutionFailure('unsupported')
  const candidates = matches.items
    .filter(m => m.text === needle)
    .map(match => {
      const prefix = range.getRange('Start').expandTo(match.getRange('End'))
      prefix.load('text')
      return { match, prefix }
    })
  await context.sync()
  session.check(guard)
  const exact = candidates.filter(c => c.prefix.text === text.slice(0, offset))
  if (exact.length !== 1) throw new ExecutionFailure('stale_target')
  return exact[0]!.match.getRange('End')
}
