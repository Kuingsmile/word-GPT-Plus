import { ContextFailure, type ContextResolver, type StructuralWordPort } from '@word-gpt-plus/core'

import type { SourceSelection } from './source-selection.ts'

async function documentHash(body: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

/** A quick action sends only the selection. Never fetch the full body when sharing is off. */
export function selectionResolver(port: StructuralWordPort | null): ContextResolver {
  return async ({ signal }) => {
    if (!port?.readSelection) throw new ContextFailure('context_unavailable')
    const selected = await port.readSelection(signal)
    if (!selected) throw new ContextFailure('context_empty')
    return { text: 'Current selection\n' + selected, sources: [] }
  }
}

/** Resolve Word at send time. The attachment is part of this request, never a stored user message. */
export function documentResolver(
  port: Pick<StructuralWordPort, 'readContext'> | null,
  selection: SourceSelection,
): ContextResolver | undefined {
  const sources = selection.resolve()
  const images = selection.images
  if (!port && !sources.length && !images.length) return
  return async ({ signal }) => {
    const parts: string[] = []
    let document: { hash: string; body: string } | undefined
    if (port) {
      const { body, selection } = await port.readContext(signal)
      if (signal.aborted) throw new ContextFailure('cancelled')
      document = { hash: await documentHash(body), body }
      if (selection)
        parts.push(
          selection === body ? 'Current selection is the entire Word document.' : 'Current selection\n' + selection,
        )
    }
    for (const { label, source } of sources) parts.push(`[${label}] ${source.title}\n${source.excerpt}`)
    return { document, images, text: parts.join('\n\n'), sources }
  }
}
