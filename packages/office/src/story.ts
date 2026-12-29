import { type AgentRead, ContextFailure, type ContextScope } from '@word-gpt-plus/core'

export function storyScope(request: AgentRead): ContextScope {
  return request.scope ?? (request.section ? 'section' : 'document')
}

export async function readStoryBody(
  host: Word.Document,
  request: AgentRead,
  sync: () => Promise<void>,
): Promise<Word.Body> {
  const scope = storyScope(request)
  if (scope === 'document') return host.body
  if (scope === 'selection') return host.getSelection().parentBody
  if (scope === 'footnote' || scope === 'endnote') {
    const notes = scope === 'footnote' ? host.body.footnotes : host.body.endnotes
    const number = request.note ?? 1
    notes.load({ type: true, $top: number })
    await sync()
    const note = notes.items[number - 1]
    if (!note) throw new ContextFailure('context_empty')
    return note.body
  }
  const sections = host.sections
  const number = request.section ?? 1
  sections.load({ body: { type: true }, $top: number })
  await sync()
  const section = sections.items[number - 1]
  if (!section) throw new ContextFailure('context_empty')
  if (scope === 'section') return section.body
  const type = request.variant === 'first' ? 'FirstPage' : request.variant === 'even' ? 'EvenPages' : 'Primary'
  return scope === 'header' ? section.getHeader(type) : section.getFooter(type)
}
