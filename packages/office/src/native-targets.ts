import {
  contextLimits,
  ExecutionFailure,
  type ExecutionGuard,
  type OrganizationState,
  type PlannedChange,
  type PlanningSnapshot,
  ProposalStyleSchema,
} from '@word-gpt-plus/core'

import { contextMarkupFingerprint } from './context-markup.ts'
import { cellProof, queueCellProof } from './local-edit-markup.ts'
import { nativeOrganizationState } from './organization-markup.ts'
import { inside } from './paragraph-window.ts'
import { inspectPictureParagraph, type PictureState, queuePictures } from './picture-paragraph.ts'
import { inspectPlanningMarkup } from './planning-markup.ts'

/** Private native witnesses, never a serialized target or a model-supplied host handle. */
export interface NativeWriteSeed {
  document: Office.Document
  url: string
  root: Word.Range
  selection?: Word.Range
  targets: Map<string, Word.Range>
  guards: { range: Word.Range; expectedText: string; rich?: string; edge?: 'prefix' | 'suffix'; level?: number }[]
  check(): void
}
export type CellProof = Awaited<ReturnType<typeof cellProof>>
export interface ParagraphState {
  id: string
  blockId: string
  ordinal: number | null
  base: number
  text: string
  rich: string
  style: string
  organization?: OrganizationState
  /** Only a verified list created by this execution can receive another approved item. */
  createdListId?: number
  cell?: CellProof
  pictures?: PictureState
}
export interface RangeGuard {
  range: Word.Range
  text: string
  rich: string
  side?: 'Before' | 'After'
  anchorId?: string
}

interface NativeTarget {
  paragraph: Word.Paragraph
  range: Word.Range
  isTable: boolean
  preserveAdjacent: boolean
}
interface Neighbor {
  adjacent: Word.Paragraph
  anchorId: string
  side: 'Before' | 'After'
}

/** Reacquire every target by its native session-local ID. Only read neighbor metadata in this batch. */
export async function matchNativeParagraphs(
  context: Word.RequestContext,
  targets: NativeTarget[],
  check: ExecutionGuard,
): Promise<Neighbor[]> {
  const ids = new Set(targets.map(t => t.paragraph.uniqueLocalId))
  if (!targets.length || ids.size !== targets.length || ids.has('')) throw new ExecutionFailure('stale_target')
  const neighbors: Neighbor[] = []
  const resolved = targets.map(({ paragraph, range, isTable, preserveAdjacent }) => {
    const anchorId = paragraph.uniqueLocalId
    const native = context.document.getParagraphByUniqueLocalId(anchorId)
    native.load('uniqueLocalId')
    const content = isTable ? native.parentTable.getRange() : native.getRange('Content')
    if (preserveAdjacent) {
      neighbors.push({ adjacent: paragraph.getPreviousOrNullObject(), anchorId, side: 'Before' })
      neighbors.push({ adjacent: paragraph.getNextOrNullObject(), anchorId, side: 'After' })
    }
    return { anchorId, native, same: content.compareLocationWith(range) }
  })
  for (const { adjacent } of neighbors) adjacent.load('isNullObject,uniqueLocalId')
  await context.sync()
  check()
  if (resolved.some(r => r.native.uniqueLocalId !== r.anchorId || r.same.value !== 'Equal'))
    throw new ExecutionFailure('stale_target')
  return neighbors.filter(({ adjacent }) => !adjacent.isNullObject && !ids.has(adjacent.uniqueLocalId))
}

/** Native acquisition is read-only. The session owns tracking and dispatch only after all these checks. */
export async function acquireNativeTargets(
  context: Word.RequestContext,
  seed: NativeWriteSeed,
  changes: PlannedChange[],
  evidence: PlanningSnapshot['evidence'],
  nativeTracking: boolean,
  check: ExecutionGuard,
) {
  const states = new Map<string, ParagraphState>()
  const anchors = new Map(
    changes.flatMap(change =>
      [change.anchor, ...(change.destination ? [change.destination] : [])].map(
        anchor => [anchor.reference.blockId, { change, anchor }] as const,
      ),
    ),
  )
  const targets = [...anchors.values()].map(({ change, anchor }) => {
    const witness = seed.targets.get(anchor.reference.id)
    if (!witness) throw new ExecutionFailure('stale_target')
    const paragraph = witness.paragraphs.getFirstOrNullObject()
    witness.load('text')
    paragraph.load('uniqueLocalId,styleBuiltIn,isNullObject,tableNestingLevel')
    const organization = change.suggestion.operation === 'organize'
    if (organization) {
      paragraph.load('style,leftIndent,firstLineIndent')
      paragraph.listItemOrNullObject.load('level')
      paragraph.listOrNullObject.load('levelTypes')
    }
    const table = organization && anchor.organization?.kind === 'table' ? paragraph.parentTable : undefined
    table?.load('styleBuiltIn')
    const range = table ? table.getRange() : paragraph.getRange('Content')
    range.load('text')
    const prefix = range.getRange('Start').expandTo(witness.getRange('Start'))
    prefix.load('text')
    return {
      change,
      anchor,
      witness,
      paragraph,
      table,
      range,
      prefix,
      inlinePictures: queuePictures(range),
      xml: range.getOoxml(),
      witnessXml: witness.getOoxml(),
      relation: witness.compareLocationWith(range),
      membership: range.compareLocationWith(seed.root),
      cell: anchor.local?.kind === 'cell' ? queueCellProof(paragraph, range) : undefined,
    }
  })
  await context.sync()
  check()
  for (const t of targets) {
    const cell = t.cell ? await cellProof(t.cell, t.range.text) : undefined
    const pictures =
      t.anchor.contentSupport === 'text_spans' ? inspectPictureParagraph(t.xml.value, t.range.text) : null
    if (
      t.anchor.contentSupport === 'text_spans' &&
      (nativeTracking ||
        !pictures ||
        t.relation.value !== 'Equal' ||
        evidence.story !== 'body' ||
        t.change.textSpan === undefined ||
        JSON.stringify(pictures.textSpans) !==
          JSON.stringify(evidence.blocks.find(b => b.id === t.anchor.reference.blockId)?.textSpans))
    )
      throw new ExecutionFailure('unsupported')
    const support = cell || pictures ? null : inspectPlanningMarkup(t.xml.value, t.range.text)
    const organization =
      t.change.suggestion.operation === 'organize'
        ? nativeOrganizationState(t.paragraph, t.xml.value, t.table)
        : undefined
    if (
      t.paragraph.isNullObject ||
      t.inlinePictures.items.length !== (pictures ? pictures.textSpans.length - 1 : 0) ||
      t.paragraph.tableNestingLevel !== (t.table || cell ? 1 : 0) ||
      !t.paragraph.uniqueLocalId ||
      !inside(t.relation.value) ||
      !inside(t.membership.value) ||
      (t.change.suggestion.operation === 'organize' && !organization) ||
      (organization
        ? JSON.stringify(organization) !== JSON.stringify(t.anchor.organization)
        : !cell && !pictures && support?.contentSupport !== 'plain_text') ||
      (!organization && !ProposalStyleSchema.safeParse(t.paragraph.styleBuiltIn).success) ||
      t.range.text.slice(t.prefix.text.length, t.prefix.text.length + t.anchor.reference.end) !==
        t.anchor.reference.expectedText ||
      (t.anchor.wholeParagraph && t.relation.value !== 'Equal')
    )
      throw new ExecutionFailure('unsupported')
    if (
      t.witness.text !== t.anchor.reference.expectedText ||
      (await contextMarkupFingerprint(t.witnessXml.value)) !== t.anchor.reference.blockFingerprint ||
      (cell && JSON.stringify(cell.anchor) !== JSON.stringify(t.anchor.local))
    )
      throw new ExecutionFailure('stale_target')
    states.set(t.anchor.reference.blockId, {
      id: t.paragraph.uniqueLocalId,
      blockId: t.anchor.reference.blockId,
      ordinal: evidence.scope.mode === 'selection' ? null : t.anchor.ordinal,
      base: t.prefix.text.length,
      text: t.range.text,
      rich: await contextMarkupFingerprint(t.xml.value),
      style: t.paragraph.styleBuiltIn,
      ...(organization ? { organization } : {}),
      ...(cell ? { cell } : {}),
      ...(pictures ? { pictures: { textSpans: pictures.textSpans, structure: await pictures.structure() } } : {}),
    })
    if (
      t.change.suggestion.operation === 'insert_content' &&
      (t.relation.value !== 'Equal' || t.change.anchor.reference.expectedText !== t.range.text)
    )
      throw new ExecutionFailure('unsupported')
  }
  check()
  const neighbors = await matchNativeParagraphs(
    context,
    targets.map(t => ({
      paragraph: t.paragraph,
      range: t.range,
      isTable: !!t.table,
      preserveAdjacent:
        nativeTracking || (!t.table && ['insert_content', 'organize'].includes(t.change.suggestion.operation)),
    })),
    check,
  )
  return { states, neighbors, ranges: targets.map(t => t.range) }
}

/** Limit the number of OOXML payloads in a single Office request. Ranges stay in this run until verified. */
const guardBatchSize = 8
export async function captureRangeGuards(
  context: Word.RequestContext,
  seed: NativeWriteSeed,
  evidence: PlanningSnapshot['evidence'],
  targets: Word.Range[],
  neighbors: Neighbor[],
  check: ExecutionGuard,
): Promise<RangeGuard[]> {
  const guards: RangeGuard[] = []
  for (let offset = 0; offset < neighbors.length; offset += guardBatchSize) {
    const pending = neighbors.slice(offset, offset + guardBatchSize).map(({ adjacent, side, anchorId }) => {
      const range = adjacent.getRange('Whole')
      range.load('text')
      return { range, side, anchorId, xml: range.getOoxml() }
    })
    await context.sync()
    check()
    for (const { range, side, anchorId, xml } of pending) {
      if (range.text.length > contextLimits.excerpt || xml.value.length > contextLimits.markup)
        throw new ExecutionFailure('unsupported')
      guards.push({ range, side, anchorId, text: range.text, rich: await contextMarkupFingerprint(xml.value) })
    }
  }
  if (evidence.story !== 'body') {
    const section = context.document.sections.getFirstOrNullObject()
    const scope = evidence.scope
    const others = [context.document.body.getRange('Content')]
    const selected = scope.variant === 'first' ? 'FirstPage' : scope.variant === 'even' ? 'EvenPages' : 'Primary'
    for (const type of ['Primary', 'FirstPage', 'EvenPages'] as const) {
      if (scope.mode !== 'header' || type !== selected) others.push(section.getHeader(type).getRange('Content'))
      if (scope.mode !== 'footer' || type !== selected) others.push(section.getFooter(type).getRange('Content'))
    }
    const stories = others.map(range => {
      range.load('text')
      return { range, xml: range.getOoxml(), relation: range.compareLocationWith(seed.root) }
    })
    await context.sync()
    check()
    for (const { range, xml, relation } of stories) {
      if (
        range.text.length > contextLimits.excerpt ||
        xml.value.length > contextLimits.markup ||
        relation.value !== 'Unrelated'
      )
        throw new ExecutionFailure('unsupported')
      guards.push({ range, text: range.text, rich: await contextMarkupFingerprint(xml.value) })
    }
  }
  for (let offset = 0; offset < seed.guards.length; offset += guardBatchSize) {
    const pending = seed.guards.slice(offset, offset + guardBatchSize).map(captured => {
      const range = captured.range
      range.load('text')
      const paragraph = captured.level === undefined ? null : range.paragraphs.getFirstOrNullObject()
      paragraph?.load('outlineLevel')
      return {
        captured,
        range,
        paragraph,
        markup: range.getOoxml(),
        relations: targets.map(target => range.compareLocationWith(target)),
      }
    })
    await context.sync()
    check()
    for (const { captured, range, paragraph, markup, relations } of pending) {
      const text =
        captured.edge === 'prefix'
          ? range.text.slice(0, 128)
          : captured.edge === 'suffix'
            ? range.text.slice(-128)
            : range.text
      if (text !== captured.expectedText || (paragraph && paragraph.outlineLevel !== captured.level))
        throw new ExecutionFailure('stale_target')
      const overlap = relations.some(r => inside(r.value))
      if (overlap && !captured.rich) continue
      const rich = await contextMarkupFingerprint(markup.value)
      if (captured.rich && rich !== captured.rich) throw new ExecutionFailure('stale_target')
      if (!overlap) guards.push({ range, text: range.text, rich })
    }
  }
  check()
  return guards
}
