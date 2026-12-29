import { ExecutionFailure, type OrganizationFormat } from '@word-gpt-plus/core'

import type { WordTarget } from './context-reader.ts'

/** Only starting a Word list requires a round trip for its native ID. */
export async function applyFormat(
  targets: WordTarget[],
  format: OrganizationFormat,
  sync: () => Promise<void>,
  dispatch: () => void,
) {
  const ordered = targets.sort((a, b) => a.ordinal - b.ordinal)
  if (ordered.some(target => (target.type === 'table') !== (format.kind === 'table')))
    throw new ExecutionFailure('invalid_request')
  const rows = ordered.map(({ range, ordinal }) => {
    const paragraph = range.paragraphs.getFirstOrNullObject()
    const list = format.kind === 'paragraph' && format.list ? paragraph.listOrNullObject.load('id') : null
    return { range, ordinal, paragraph, list }
  })
  if (format.kind === 'paragraph' && format.list) {
    await sync()
    if (format.list.type === 'existing' && rows.some(row => row.list?.isNullObject))
      throw new ExecutionFailure('invalid_request')
  }
  let previous: { id: number; ordinal: number } | undefined
  for (const { paragraph, range, list, ordinal } of rows) {
    dispatch()
    if (format.kind === 'table') {
      paragraph.parentTable.styleBuiltIn = format.style
      continue
    }
    if (format.style?.kind === 'builtin') paragraph.styleBuiltIn = format.style.name
    if (format.style?.kind === 'custom') paragraph.style = format.style.name
    if (format.list && list) {
      const { level, type } = format.list
      if (!list.isNullObject) {
        paragraph.listItem.level = level
        if (type === 'bullet') list.setLevelBullet(level, 'Solid')
        if (type === 'number') list.setLevelNumbering(level, 'Arabic')
        previous = { id: list.id, ordinal }
      } else if (previous && previous.ordinal + 1 === ordinal) {
        paragraph.attachToList(previous.id, level)
        previous.ordinal = ordinal
      } else {
        const created = paragraph.startNewList()
        if (type === 'bullet') created.setLevelBullet(level, 'Solid')
        else created.setLevelNumbering(level, 'Arabic')
        if (level) paragraph.listItem.level = level
        created.load('id')
        await sync()
        previous = { id: created.id, ordinal }
      }
    }
    if (format.leftIndent !== undefined) paragraph.leftIndent = format.leftIndent
    if (format.firstLineIndent !== undefined) paragraph.firstLineIndent = format.firstLineIndent
    if (format.pageBreak) range.getRange('Start').insertBreak('Page', 'Before')
  }
  return rows.length
}
