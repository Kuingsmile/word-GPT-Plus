import {
  type ContextBlock,
  ContextFailure,
  contextLimits,
  type ContextScope,
  type StructuralSnapshot,
} from '@word-gpt-plus/core'

import { inspectContextMarkup } from './context-markup.ts'
import { inside, readParagraphWindow, selectParagraphs } from './paragraph-window.ts'
import { queueParagraphInfo, readPageIndices } from './range-metadata.ts'

type Rows = Awaited<ReturnType<typeof readParagraphWindow>>['paragraphs']

/** Match headings without loading body text. Only explicit keyword searches scan the current window. */
export async function matchingParagraphs(rows: Rows, scope: ContextScope, query: string, sync: () => Promise<void>) {
  const heading = scope.heading?.toLowerCase()
  const keyword = scope.keyword?.toLowerCase()
  const size = scope.chunkSize ?? contextLimits.blocks
  const end = (scope.chunk + 1) * size
  if (!heading && !scope.headingLevel && !keyword && !scope.page)
    return {
      selected: selectParagraphs(rows, query, scope.chunk, scope.strategy, size),
      hasMoreChunks: scope.strategy === 'sequential' && end < rows.length,
    }
  let indices = rows.map((_, i) => i)
  if (heading) indices = indices.filter(i => rows[i]!.path.some(title => title.toLowerCase().includes(heading)))
  if (scope.headingLevel) indices = indices.filter(i => rows[i]!.heading === scope.headingLevel)
  if (scope.page) {
    const pages = await readPageIndices(
      indices.map(i => rows[i]!.paragraph.getRange('Content')),
      sync,
      true,
    )
    indices = indices.filter((_, i) => pages[i]!.includes(scope.page!))
  }
  if (keyword) {
    const matches: number[] = []
    for (let offset = 0; offset < indices.length; offset += 32) {
      const batch = indices.slice(offset, offset + 32)
      for (const i of batch) rows[i]!.paragraph.load('text')
      await sync()
      for (const i of batch) {
        if (rows[i]!.paragraph.text.toLowerCase().includes(keyword)) matches.push(i)
      }
      // One match beyond the requested chunk distinguishes another page from an exact fit.
      if (matches.length > end) break
    }
    indices = matches
  }
  return { selected: indices.slice(scope.chunk * size, end), hasMoreChunks: indices.length > end }
}

export function blockQueue() {
  const pendingBlocks: {
    range: Word.Range
    ordinal: number
    heading: number
    path: string[]
    before: Word.Range | null
    after: Word.Range | null
    info: ReturnType<typeof queueParagraphInfo>
    type: ContextBlock['type']
    markup: OfficeExtension.ClientResult<string>
  }[] = []
  const addBlock = (
    range: Word.Range,
    ordinal: number,
    heading: number,
    path: string[],
    before: Word.Range | null,
    after: Word.Range | null,
    type: ContextBlock['type'],
  ) => {
    range.load('text')
    before?.load('text')
    after?.load('text')
    const markup = range.getOoxml()
    pendingBlocks.push({
      range,
      ordinal,
      heading,
      path,
      before,
      after,
      type,
      markup,
      info: queueParagraphInfo(range, type),
    })
  }

  return { pendingBlocks, addBlock }
}

/** Keep whole selected paragraphs separate for formatting. Picture-only paragraphs stay read-only.
 * Don't read a paragraph's text if any of its content lies outside the selection.
 */
export async function splitParagraphSelection(selection: Word.Range, xml: string, sync: () => Promise<void>) {
  if (!/[\r\n]/.test(selection.text) || xml.length > contextLimits.markup) return null
  const { objects } = inspectContextMarkup(xml)
  if (objects.some(kind => kind !== 'drawing' && kind !== 'image')) return null
  const paragraphs = selection.paragraphs
  paragraphs.load({ tableNestingLevel: true, $top: contextLimits.blocks + 1 })
  await sync()
  if (
    !paragraphs.items.length ||
    paragraphs.items.length > contextLimits.blocks ||
    paragraphs.items.some(p => p.tableNestingLevel !== 0)
  )
    return null
  const ranges = paragraphs.items.map(p => p.getRange('Content'))
  const membership = ranges.map(range => range.compareLocationWith(selection))
  await sync()
  if (!membership.every(position => inside(position.value))) return null
  const { pendingBlocks, addBlock } = blockQueue()
  for (const [i, range] of ranges.entries())
    addBlock(range, i, 0, [`Captured selection · ¶${i + 1}`], null, null, 'selection')
  const recheck = ranges.map(range => range.compareLocationWith(selection))
  selection.load('text')
  await sync()
  if (!recheck.every(position => inside(position.value))) throw new ContextFailure('context_stale')
  const text = ranges.map(range => range.text).join('\r')
  if (text !== selection.text && text + '\r' !== selection.text) return null
  return pendingBlocks
}

export async function queueParagraphWindow(
  body: Word.Body,
  root: Word.Range,
  requested: ContextScope,
  query: string,
  coverage: StructuralSnapshot['coverage'],
  addBlock: ReturnType<typeof blockQueue>['addBlock'],
  sync: () => Promise<void>,
) {
  coverage.push('other_stories_excluded')
  const page = await readParagraphWindow(body.paragraphs, root, requested.window, sync)
  const { paragraphs } = page
  const { hasMore } = page
  if (hasMore || requested.window) coverage.push('outline_truncated')
  const { selected, hasMoreChunks } = await matchingParagraphs(paragraphs, requested, query, sync)
  if (paragraphs.length > selected.length) coverage.push('bounded_window')
  for (const index of selected) paragraphs[index]!.paragraph.load('tableNestingLevel')
  await sync()
  const tables: Word.Range[] = []
  const reads = selected.map(index => {
    const item = paragraphs[index]!
    const p = item.paragraph
    const table = p.tableNestingLevel > 0
    const range = table ? p.parentTable.getRange() : p.getRange('Content')
    const membership = table ? range.compareLocationWith(root) : null
    const comparisons = table ? tables.map(previous => range.compareLocationWith(previous)) : []
    if (table) tables.push(range)
    return { item, index, table, range, membership, comparisons }
  })
  if (tables.length) await sync()
  for (const { item, index, table, range, membership, comparisons } of reads) {
    if (membership && !inside(membership.value)) {
      if (!coverage.includes('objects_not_interpreted')) coverage.push('objects_not_interpreted')
      continue
    }
    if (comparisons.some(result => result.value === 'Equal')) continue
    addBlock(
      range,
      item.ordinal,
      item.heading,
      item.path,
      index ? paragraphs[index - 1]!.paragraph.getRange('Content') : null,
      index + 1 < paragraphs.length ? paragraphs[index + 1]!.paragraph.getRange('Content') : null,
      table ? 'table' : 'paragraph',
    )
  }

  return { ...page, hasMoreChunks }
}
