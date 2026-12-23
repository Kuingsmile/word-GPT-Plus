import type { ContextBlock, Settings } from '@word-gpt-plus/core'

import { uiText } from './ui.ts'

export function rangeDetails(language: Settings['language'], block: ContextBlock): string {
  const { pages, list, leftIndent, firstLineIndent } = block
  const parts: string[] = []
  if (pages) parts.push(uiText(language, pages.length === 1 ? 'Page {0}' : 'Pages {0}', pages.join(', ')))
  if (list) {
    const kind = list.type === 'number' ? 'Numbered list' : list.type === 'bullet' ? 'Bulleted list' : 'List'
    parts.push(uiText(language, '{0} · {1} · Level {2}', list.label, uiText(language, kind), list.level))
  }
  if (leftIndent !== undefined && firstLineIndent !== undefined && (list || leftIndent || firstLineIndent))
    parts.push(uiText(language, 'Left {0} pt · First line {1} pt', leftIndent, firstLineIndent))
  return parts.join(' · ')
}
