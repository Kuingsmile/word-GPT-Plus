import { type ContextBlock, ContextFailure, contextLimits } from '@word-gpt-plus/core'

import { inside } from './paragraph-window.ts'

/** Read physical indices only. Never acquire page text outside a granted range. */
export function queuePageIndices(range: Word.Range) {
  const pages = range.pages.load({ index: true, $top: contextLimits.pagesPerBlock + 1 })
  return () => {
    const indices = pages.items.map(item => item.index)
    if (indices.length > contextLimits.pagesPerBlock) throw new ContextFailure('context_limit')
    if (!indices.length || indices.some((n, i) => !Number.isSafeInteger(n) || n < 1 || (i && indices[i - 1]! >= n)))
      throw new ContextFailure('pages_unavailable')
    return indices
  }
}

export async function readPageIndices(ranges: Word.Range[], sync: () => Promise<void>, required: boolean) {
  if (!ranges.length) return []
  try {
    const reads = ranges.map(queuePageIndices)
    await sync()
    return reads.map(read => {
      try {
        return read()
      } catch (error) {
        if (required) throw error
        return undefined
      }
    })
  } catch (error) {
    // Some views cannot paginate. Optional metadata must not disable ordinary reads.
    if (error instanceof ContextFailure) throw error
    if (required) throw new ContextFailure('pages_unavailable')
    return []
  }
}

type ParagraphInfo = Pick<ContextBlock, 'heading' | 'list' | 'leftIndent' | 'firstLineIndent'>

/** A partial selection may use the containing paragraph's formatting, never its unselected text. */
export function queueParagraphInfo(range: Word.Range, type: ContextBlock['type']) {
  if (type === 'table') return
  const paragraph = range.paragraphs.getFirstOrNullObject()
  paragraph.load('outlineLevel,leftIndent,firstLineIndent')
  const membership = type === 'selection' ? range.compareLocationWith(paragraph.getRange('Content')) : null
  const item = paragraph.listItemOrNullObject.load('level,listString')
  const list = paragraph.listOrNullObject.load('levelTypes')
  return (): ParagraphInfo | undefined => {
    if (paragraph.isNullObject || (membership && !inside(membership.value))) return
    const levelType = item.isNullObject || list.isNullObject ? undefined : list.levelTypes[item.level]
    return {
      heading: paragraph.outlineLevel >= 1 && paragraph.outlineLevel <= 9 ? paragraph.outlineLevel : 0,
      list: item.isNullObject
        ? null
        : {
            level: item.level,
            label: item.listString.slice(0, 256),
            type: levelType === 'Number' ? 'number' : levelType === 'Bullet' ? 'bullet' : 'unknown',
          },
      leftIndent: paragraph.leftIndent,
      firstLineIndent: paragraph.firstLineIndent,
    }
  }
}
