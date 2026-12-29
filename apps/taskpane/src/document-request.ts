import type { ContextResolver, StructuralWordPort } from '@word-gpt-plus/core'

import type { SourceSelection } from './source-selection.ts'

/** Resolve Word at send time. The attachment is part of this request, never a stored user message. */
export function documentResolver(
  port: Pick<StructuralWordPort, 'readContext'> | null,
  selection: SourceSelection,
): ContextResolver | undefined {
  const sources = selection.resolve()
  if (!port && !sources.length) return
  return async ({ signal }) => {
    const parts: string[] = []
    if (port) {
      const { body, selection } = await port.readContext(signal)
      parts.push('Current Word document\n' + body)
      if (selection) parts.push('Current selection\n' + selection)
    }
    for (const { label, source } of sources) parts.push(`[${label}] ${source.title}\n${source.excerpt}`)
    return { text: parts.join('\n\n'), sources }
  }
}
