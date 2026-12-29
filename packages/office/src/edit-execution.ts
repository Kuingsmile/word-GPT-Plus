import { ExecutionFailure, type TextChange, type WordEdit } from '@word-gpt-plus/core'

import { applyFormat } from './apply-format.ts'
import { prepareText } from './apply-text.ts'
import type { WordTarget } from './context-reader.ts'
import { insertContent } from './insert-content.ts'
import { selectedCellRange } from './table.ts'

export function editTargets(edit: WordEdit) {
  switch (edit.kind) {
    case 'insert_content':
      return []
    case 'edit_text':
      return [...new Set(edit.changes.flatMap(c => (c.targetId ? [c.targetId] : [])))]
    case 'organize':
      return edit.targetIds
    case 'move_paragraph':
      return [edit.sourceId, edit.destinationId]
    case 'replace_cell':
      return edit.targetId ? [edit.targetId] : []
  }
}

export async function applyEdit(
  host: Word.Document,
  edit: WordEdit,
  targets: Map<string, WordTarget>,
  xml: string | undefined,
  sync: () => Promise<void>,
  dispatch: () => void,
): Promise<number> {
  switch (edit.kind) {
    case 'insert_content':
      dispatch()
      insertContent(host, edit, xml)
      return 1
    case 'edit_text': {
      const groups = new Map<Word.Range, TextChange[]>()
      let selection: Word.Range | undefined
      for (const change of edit.changes) {
        const target = change.targetId ? targets.get(change.targetId)! : undefined
        if (target?.type === 'table') throw new ExecutionFailure('invalid_request')
        const range = target?.range ?? (selection ??= host.getSelection())
        const group = groups.get(range) ?? []
        group.push(change)
        groups.set(range, group)
      }
      const writes = await prepareText(groups, sync)
      if (writes.length) dispatch()
      for (const { target, text, original } of writes) {
        if (!text) target.delete()
        else target.insertText(text, original ? 'Replace' : 'Start')
      }
      return writes.length
    }
    case 'organize':
      return applyFormat([...targets.values()], edit.format, sync, dispatch)
    case 'move_paragraph': {
      const source = targets.get(edit.sourceId)!
      const destination = targets.get(edit.destinationId)!
      if (source === destination || source.type !== 'paragraph' || destination.type !== 'paragraph')
        throw new ExecutionFailure('invalid_request')
      const paragraph = source.range.paragraphs.getFirstOrNullObject()
      const original = source.range.getOoxml()
      await sync()
      dispatch()
      destination.range.insertParagraph('', 'After').getRange('Content').insertOoxml(original.value, 'Replace')
      paragraph.delete()
      return 1
    }
    case 'replace_cell': {
      const target = edit.targetId ? targets.get(edit.targetId)! : null
      if (target && target.type !== 'cell') throw new ExecutionFailure('invalid_request')
      const range = target?.range ?? (await selectedCellRange(host, sync))
      range.load('text')
      await sync()
      if (edit.original !== undefined && range.text !== edit.original) throw new ExecutionFailure('stale_target')
      if (range.text === edit.text) return 0
      dispatch()
      range.insertText(edit.text, 'Replace')
      return 1
    }
  }
}
