import { contextLimits, ExecutionFailure, type PlanningTarget } from '@word-gpt-plus/core'

import { contextMarkupFingerprint, contextMarkupRoot } from './context-markup.ts'
import { inside as contained } from './paragraph-window.ts'
import { inspectPlainParagraph } from './planning-markup.ts'

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const named = (element: Element | undefined, name: string) => element?.namespaceURI === w && element.localName === name
const children = (element: Element, name: string) => [...element.children].filter(child => named(child, name))

function bodyElements(xml: string) {
  const body = contextMarkupRoot(xml)
  if (!named(body, 'body')) throw new ExecutionFailure('unsupported')
  const blocks = [...body.children]
  if (named(blocks.at(-1), 'sectPr')) blocks.pop()
  return { body, blocks }
}

export function assertDraftBoundary(xml: string, placement: 'empty_document' | 'start' | 'end', text: string): void {
  const { blocks } = bodyElements(xml)
  const anchor = blocks[placement === 'end' ? blocks.length - 1 : 0]
  const proof = inspectPlainParagraph(anchor ?? null, text)
  if (
    proof.contentSupport !== 'plain_text' ||
    (placement === 'empty_document' && (blocks.length !== 1 || text !== '' || (proof.style ?? 'Normal') !== 'Normal'))
  )
    throw new ExecutionFailure('unsupported')
}

export function queueCellProof(paragraph: Word.Paragraph, range: Word.Range) {
  paragraph.load('tableNestingLevel')
  const cell = paragraph.parentTableCell
  cell.load('rowIndex,cellIndex')
  const table = paragraph.parentTable.getRange()
  const cellParagraph = cell.body.paragraphs.getFirstOrNullObject().getRange('Content')
  return {
    paragraph,
    cell,
    table: table.getOoxml(),
    membership: range.compareLocationWith(table),
    exact: range.compareLocationWith(cellParagraph),
  }
}

type CellAnchor = Extract<NonNullable<PlanningTarget['local']>, { kind: 'cell' }>

/** Only the chosen cell's simple paragraph runs may change. The rest of the native package is compared. */
export async function cellProof(read: ReturnType<typeof queueCellProof>, text: string) {
  const { rowIndex: row, cellIndex: column } = read.cell
  if (
    read.paragraph.tableNestingLevel !== 1 ||
    !Number.isInteger(row) ||
    !Number.isInteger(column) ||
    row < 0 ||
    column < 0 ||
    !contained(read.membership.value) ||
    read.exact.value !== 'Equal'
  )
    throw new ExecutionFailure('unsupported')
  const xml = read.table.value
  const root = contextMarkupRoot(xml)
  const elements = [...root.children]
  if (named(root, 'body') && named(elements.at(-1), 'sectPr')) elements.pop()
  const table = named(root, 'tbl') ? root : elements.length === 1 ? elements[0] : undefined
  if (!table || !named(table, 'tbl') || table.getElementsByTagNameNS(w, 'tbl').length)
    throw new ExecutionFailure('unsupported')
  const grids = children(table, 'tblGrid')
  const width = grids.length === 1 ? children(grids[0]!, 'gridCol').length : 0
  const rows = children(table, 'tr')
  if (
    width < 1 ||
    width > 20 ||
    rows.length < 1 ||
    rows.length > 40 ||
    [...table.children].some(element => !['tblPr', 'tblGrid', 'tr'].some(name => named(element, name))) ||
    rows.some(
      r =>
        children(r, 'tc').length !== width ||
        [...r.children].some(element => !['trPr', 'tblPrEx', 'tc'].some(name => named(element, name))),
    ) ||
    ['gridSpan', 'hMerge', 'vMerge', 'gridBefore', 'gridAfter', 'cellIns', 'cellDel', 'cellMerge'].some(
      name => table.getElementsByTagNameNS(w, name).length,
    )
  )
    throw new ExecutionFailure('unsupported')
  const target = rows[row] && children(rows[row], 'tc')[column]
  const paragraphs = target ? [...target.children].filter(element => !named(element, 'tcPr')) : []
  const selected = paragraphs.length === 1 ? paragraphs[0]! : null
  if (!selected || inspectPlainParagraph(selected, text).contentSupport !== 'plain_text')
    throw new ExecutionFailure('unsupported')
  const anchor: CellAnchor = {
    kind: 'cell',
    row,
    column,
    rows: rows.length,
    columns: width,
    tableFingerprint: await contextMarkupFingerprint(xml),
  }
  for (const run of children(selected, 'r')) run.remove()
  const structure = await contextMarkupFingerprint(new XMLSerializer().serializeToString(root.ownerDocument))
  return { anchor, structure }
}

interface ParagraphText {
  text: string
  style: string
}

function matchesParagraph(element: Element | undefined, target: ParagraphText): boolean {
  const result = inspectPlainParagraph(element ?? null, target.text)
  return result.contentSupport === 'plain_text' && (result.style ?? 'Normal') === target.style
}

/** A move's proof covers the entire bounded body package, including existing assets and section properties. */
export async function paragraphMoveProof(xml: string, source: ParagraphText, destination: ParagraphText) {
  const { blocks } = bodyElements(xml)
  const sources = blocks.filter(block => matchesParagraph(block, source))
  const destinations = blocks.filter(block => matchesParagraph(block, destination))
  const original = sources[0]
  const from = original ? blocks.indexOf(original) : -1
  const to = destinations[0] ? blocks.indexOf(destinations[0]) : -1
  if (
    !original ||
    sources.length !== 1 ||
    destinations.length !== 1 ||
    from === to ||
    from === to + 1 ||
    blocks.length > contextLimits.scan ||
    blocks
      .slice(Math.min(from, to), Math.max(from, to) + 1)
      .some(block => block.getElementsByTagNameNS(w, 'sectPr').length)
  )
    throw new ExecutionFailure('unsupported')
  const before = await contextMarkupFingerprint(xml)
  const preserved = async (current: string, copied: boolean) => {
    const { body, blocks: actual } = bodyElements(current)
    const inserted = actual[copied || to < from ? to + 1 : to]
    if (!inserted || actual.length !== blocks.length + Number(copied) || !matchesParagraph(inserted, source))
      return false
    inserted.remove()
    if (!copied) {
      const reference = body.children[from] ?? null
      body.insertBefore(body.ownerDocument.importNode(original, true), reference)
    }
    return (await contextMarkupFingerprint(new XMLSerializer().serializeToString(body.ownerDocument))) === before
  }
  return { before, preserved }
}
