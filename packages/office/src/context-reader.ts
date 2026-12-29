import { type AgentRead, type ContextBlock, ContextFailure, type StructuralSnapshot } from '@word-gpt-plus/core'

import { pictureSegments } from './picture-paragraph.ts'
import { readPageIndices } from './range-metadata.ts'
import { readStoryBody, storyScope } from './story.ts'

export interface WordTarget {
  range: Word.Range
  ordinal: number
  type: ContextBlock['type'] | 'cell'
}
type Sync = () => Promise<void>

async function selectionRanges(selection: Word.Range, sync: Sync): Promise<Word.Range[]> {
  selection.load('text')
  await sync()
  if (!/[\r\n]/.test(selection.text)) return [selection]
  // Whole selected paragraphs are individually addressable for text changes and lists.
  const paragraphs = selection.paragraphs.load({ tableNestingLevel: true })
  await sync()
  if (!paragraphs.items.length || paragraphs.items.some(p => p.tableNestingLevel)) return [selection]
  const ranges = paragraphs.items.map(p => p.getRange('Content'))
  const positions = ranges.map(r => r.compareLocationWith(selection))
  await sync()
  return positions.every(p => ['Equal', 'Inside', 'InsideStart', 'InsideEnd'].includes(p.value)) ? ranges : [selection]
}

async function storyRanges(host: Word.Document, request: AgentRead, sync: Sync) {
  if (request.scope === 'selection') {
    const ranges = await selectionRanges(host.getSelection(), sync)
    return ranges.map((range, ordinal) => ({ range, ordinal, type: 'selection' as const, table: undefined }))
  }
  const body = await readStoryBody(host, request, sync)
  const paragraphs = body.paragraphs
  paragraphs.load({ tableNestingLevel: true })
  await sync()
  let previous: Word.Range | undefined
  const rows = paragraphs.items.map((p, ordinal) => {
    const table = p.tableNestingLevel ? p.parentTable : undefined
    const range = table ? table.getRange() : p.getRange('Content')
    const comparison = table && previous ? range.compareLocationWith(previous) : undefined
    previous = table ? range : undefined
    return { range, ordinal, table, type: table ? ('table' as const) : ('paragraph' as const), comparison }
  })
  if (rows.some(row => row.comparison)) await sync()
  return rows.filter(row => row.comparison?.value !== 'Equal')
}

function paragraphInfo(range: Word.Range) {
  const paragraph = range.paragraphs.getFirstOrNullObject()
  paragraph.load('outlineLevel,styleBuiltIn,leftIndent,firstLineIndent')
  const item = paragraph.listItemOrNullObject.load('level,listString')
  const list = paragraph.listOrNullObject.load('levelTypes')
  return () => {
    const levelType = item.isNullObject || list.isNullObject ? undefined : list.levelTypes[item.level]
    const type: NonNullable<ContextBlock['list']>['type'] =
      levelType === 'Number' ? 'number' : levelType === 'Bullet' ? 'bullet' : 'unknown'
    return {
      heading: paragraph.outlineLevel >= 1 && paragraph.outlineLevel <= 9 ? paragraph.outlineLevel : 0,
      style: paragraph.styleBuiltIn,
      leftIndent: paragraph.leftIndent,
      firstLineIndent: paragraph.firstLineIndent,
      list: item.isNullObject ? null : { level: item.level, label: item.listString, type },
    } as const
  }
}

/** Read whole stories in document order. Filters only affect the targets returned to the caller. */
export async function readBlocks(
  host: Word.Document,
  request: AgentRead,
  sync: Sync,
  pagesAvailable: boolean,
  nextId: () => string,
): Promise<{ snapshot: StructuralSnapshot; targets: Map<string, WordTarget> }> {
  const scope = storyScope(request)
  if (request.page && !pagesAvailable) throw new ContextFailure('pages_unavailable')
  const ranges = await storyRanges(host, request, sync)
  const rows = ranges.map(row => {
    row.range.load('text')
    row.table?.load('values,styleBuiltIn')
    const info = row.table ? undefined : paragraphInfo(row.range)
    const pictures = row.table ? undefined : row.range.inlinePictures.load('width')
    return { ...row, info, pictures }
  })
  if (rows.length) await sync()
  const segments = rows.map(row =>
    row.pictures?.items.length ? pictureSegments(row.range, row.pictures.items) : undefined,
  )
  if (segments.some(Boolean)) await sync()
  const pages = pagesAvailable
    ? await readPageIndices(
        rows.map(row => row.range),
        sync,
        !!request.page,
      )
    : []
  const blocks: ContextBlock[] = []
  const targets = new Map<string, WordTarget>()
  let path: { level: number; title: string }[] = []
  const keyword = request.keyword?.toLowerCase()
  const headingFilter = request.heading?.toLowerCase()
  for (const [i, { range, ordinal, type, table, info }] of rows.entries()) {
    const details = info?.() ?? { heading: 0, list: null, style: table?.styleBuiltIn }
    const { heading } = details
    if (heading) path = [...path.filter(p => p.level < heading), { level: heading, title: range.text }]
    if (headingFilter && !path.some(p => p.title.toLowerCase().includes(headingFilter))) continue
    if (request.headingLevel && heading !== request.headingLevel) continue
    if (request.page && !pages[i]?.includes(request.page)) continue
    if (keyword && !range.text.toLowerCase().includes(keyword)) continue
    const targetId = nextId()
    const textSpans = segments[i]?.().map(({ start, end, text }) => ({ start, end, text }))
    blocks.push({
      targetId,
      type,
      ordinal,
      text: range.text,
      ...details,
      path: path.map(p => p.title),
      ...(table ? { cells: table.values } : {}),
      ...(pages[i] ? { pages: pages[i] } : {}),
      ...(textSpans ? { textSpans } : {}),
    })
    targets.set(targetId, { range, ordinal, type })
  }
  return { snapshot: { scope, blocks }, targets }
}
