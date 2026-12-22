import { ContextFailure, type ContextScope } from '@word-gpt-plus/core'

type StoryScope = Exclude<ContextScope['mode'], 'selection' | 'document'>

/** Read only collection metadata up to the requested ordinal. Never follow a null proxy or fetch
 * the text of intermediate sections/notes. Check the root again before sharing or reviewing. */
export async function readStoryBody(
  document: Word.Document,
  scope: ContextScope,
  sync: () => Promise<void>,
): Promise<Word.Body> {
  const mode = scope.mode
  if (mode === 'document' || mode === 'selection') throw new ContextFailure('context_unavailable')
  if (mode === 'footnote' || mode === 'endnote') {
    const notes = mode === 'footnote' ? document.body.footnotes : document.body.endnotes
    if (!notes || typeof notes.load !== 'function') throw new ContextFailure('context_unavailable')
    notes.load({ type: true, $top: scope.note + 1 })
    await sync()
    return atOrdinal(notes.items, scope.note).body
  }
  const sections = document.sections
  sections.load({ body: { type: true }, $top: scope.section + 1 })
  await sync()
  const section = atOrdinal(sections.items, scope.section)
  if (mode === 'section') return section.body
  const type = scope.variant === 'first' ? 'FirstPage' : scope.variant === 'even' ? 'EvenPages' : 'Primary'
  return mode === 'header' ? section.getHeader(type) : section.getFooter(type)
}

function atOrdinal<T>(items: T[], ordinal: number): T {
  if (items.length > ordinal + 1) throw new ContextFailure('context_limit')
  const item = items[ordinal]
  if (!item) throw new ContextFailure('context_empty')
  return item
}

export function separateStory(mode: ContextScope['mode']): mode is StoryScope {
  return mode !== 'selection' && mode !== 'document'
}
