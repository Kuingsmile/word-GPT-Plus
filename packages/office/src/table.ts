import { ExecutionFailure, type TableInfo, type TableRequest } from '@word-gpt-plus/core'

type Sync = () => Promise<void>

async function selectedCell(host: Word.Document, sync: Sync) {
  const paragraph = host.getSelection().paragraphs.getFirstOrNullObject()
  paragraph.load('tableNestingLevel')
  await sync()
  if (paragraph.isNullObject || !paragraph.tableNestingLevel) throw new ExecutionFailure('invalid_request')
  return { table: paragraph.parentTable, cell: paragraph.parentTableCell }
}

export async function selectedCellRange(host: Word.Document, sync: Sync) {
  const { cell } = await selectedCell(host, sync)
  return cell.body.getRange('Content')
}

export async function inspectTable(host: Word.Document, request: TableRequest, targetId: string, sync: Sync) {
  let table: Word.Table
  let selected: Word.TableCell | undefined
  if (request.table) {
    const tables = host.body.tables
    tables.load({ rowCount: true, $top: request.table })
    await sync()
    const item = tables.items[request.table - 1]
    if (!item) throw new ExecutionFailure('invalid_request')
    table = item
  } else {
    const current = await selectedCell(host, sync)
    table = current.table
    selected = current.cell
    selected.load('rowIndex,cellIndex')
  }
  table.load('values')
  await sync()
  const cells = table.values
  const row = request.row ?? (selected ? selected.rowIndex + 1 : 1)
  const column = request.column ?? (selected ? selected.cellIndex + 1 : 1)
  if (cells[row - 1]?.[column - 1] === undefined) throw new ExecutionFailure('invalid_request')
  const cell = selected && !request.row && !request.column ? selected : table.getCell(row - 1, column - 1)
  const range = cell.body.getRange('Content')
  range.load('text')
  await sync()
  const info: TableInfo = {
    targetId,
    row,
    column,
    rows: cells.length,
    columns: cells[row - 1]!.length,
    text: range.text,
    cells,
  }
  return { info, range }
}
