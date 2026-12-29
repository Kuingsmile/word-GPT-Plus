import { ExecutionFailure, type TableInfo, type TableRequest, type WordEdit } from '@word-gpt-plus/core'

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

async function resolveTable(host: Word.Document, index: number | undefined, sync: Sync) {
  if (!index) return selectedCell(host, sync)
  const tables = host.body.tables
  tables.load({ rowCount: true, $top: index })
  await sync()
  const table = tables.items[index - 1]
  if (!table) throw new ExecutionFailure('invalid_request')
  return { table, cell: undefined }
}

export async function inspectTable(host: Word.Document, request: TableRequest, targetId: string, sync: Sync) {
  const { table, cell: selected } = await resolveTable(host, request.table, sync)
  selected?.load('rowIndex,cellIndex')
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

export async function changeTable(
  host: Word.Document,
  edit: Extract<WordEdit, { kind: 'edit_table' }>,
  sync: Sync,
  dispatch: () => void,
) {
  const { table } = await resolveTable(host, edit.table, sync)
  table.load('values')
  await sync()
  const { values } = table
  if (edit.action === 'update_cells') {
    if (!edit.cells?.length) throw new ExecutionFailure('invalid_request')
    // Validate the entire batch before queuing the first write. Avoid table.values =
    // so formatting and formulas in unrelated cells remain untouched.
    const changes = edit.cells.flatMap(({ row, column, original, text }) => {
      const current = values[row - 1]?.[column - 1]
      if (current === undefined) throw new ExecutionFailure('invalid_request')
      if (original !== undefined && original !== current) throw new ExecutionFailure('stale_target')
      return current === text ? [] : [{ range: table.getCell(row - 1, column - 1).body.getRange('Content'), text }]
    })
    if (changes.length) dispatch()
    for (const { range, text } of changes) range.insertText(text, 'Replace')
    return changes.length
  }
  const rows = values.length
  const columns = values[0]?.length ?? 0
  if (!columns || values.some(row => row.length !== columns)) throw new ExecutionFailure('unsupported')
  const count = edit.count ?? 1
  const isRow = edit.action.endsWith('_rows')
  const size = isRow ? rows : columns
  if (edit.action.startsWith('add_')) {
    if (size + count > (isRow ? 32767 : 63)) throw new ExecutionFailure('invalid_request')
    const position = edit.position === 'start' ? 'Start' : 'End'
    dispatch()
    if (isRow) table.addRows(position, count)
    else table.addColumns(position, count)
  } else {
    const index = (edit.index ?? 0) - 1
    if (index < 0 || count >= size || index + count > size) throw new ExecutionFailure('invalid_request')
    dispatch()
    if (isRow) table.deleteRows(index, count)
    else table.deleteColumns(index, count)
  }
  return count
}
