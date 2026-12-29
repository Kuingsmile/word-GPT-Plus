import { ExecutionFailure, type TextChange, type WordEdit } from '@word-gpt-plus/core'

import { applyFormat } from './apply-format.ts'
import { literalSearch, prepareText } from './apply-text.ts'
import type { WordTarget } from './context-reader.ts'
import { insertContent } from './insert-content.ts'
import { changeTable, selectedCellRange } from './table.ts'

export function editTargets(edit: WordEdit) {
  switch (edit.kind) {
    case 'edit_table':
    case 'insert_content':
      return []
    case 'edit_text':
      return [...new Set(edit.changes.flatMap(c => (c.targetId ? [c.targetId] : [])))]
    case 'organize':
      return edit.targetIds
    case 'move_paragraph':
      return [edit.sourceId, edit.destinationId]
    case 'create_table':
    case 'add_comment':
    case 'find_replace':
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
    case 'add_comment': {
      const range = edit.targetId ? targets.get(edit.targetId)!.range : host.getSelection()
      if (typeof range.insertComment !== 'function') throw new ExecutionFailure('unsupported')
      dispatch()
      range.insertComment(edit.text)
      return 1
    }
    case 'create_table': {
      const range = edit.targetId ? targets.get(edit.targetId)!.range : host.getSelection()
      if (typeof range.insertTable !== 'function') throw new ExecutionFailure('unsupported')
      dispatch()
      range.insertTable(
        edit.rows.length,
        edit.rows[0]!.length,
        edit.position === 'before' ? 'Before' : 'After',
        edit.rows,
      )
      return 1
    }
    case 'edit_table':
      return changeTable(host, edit, sync, dispatch)
    case 'find_replace': {
      const range = edit.targetId
        ? targets.get(edit.targetId)!.range
        : edit.scope === 'selection'
          ? host.getSelection()
          : host.body.getRange('Content')
      const needle = literalSearch(edit.find.replace(/\r?\n/g, '\r'))
      if (!needle || needle.length > 255) throw new ExecutionFailure('invalid_request')
      const matches = range.search(needle, {
        matchCase: edit.matchCase ?? false,
        matchWholeWord: edit.matchWholeWord ?? false,
        matchWildcards: false,
        ignorePunct: false,
        ignoreSpace: false,
      })
      matches.load('items/text')
      await sync()
      const changes = matches.items.filter(item => item.text !== edit.replace)
      if (changes.length) dispatch()
      for (const item of changes.reverse()) {
        if (edit.replace) item.insertText(edit.replace, 'Replace')
        else item.delete()
      }
      return changes.length
    }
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
