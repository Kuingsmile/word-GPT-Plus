import { type ContextBlock, ContextFailure, contextLimits, utf8Bytes } from '@word-gpt-plus/core'

import { contextFingerprint } from './context-markup.ts'
import { inside } from './paragraph-window.ts'

interface Passage {
  ordinal: number
  endOrdinal: number
  text: string
}

function groupWithin(texts: string[], width: number): Passage[] {
  const groups: Passage[] = []
  for (const [ordinal, text] of texts.entries()) {
    const last = groups.at(-1)
    if (last && ordinal - last.ordinal < width && last.text.length + 1 + text.length <= contextLimits.excerpt) {
      last.text += '\n' + text
      last.endOrdinal = ordinal
    } else groups.push({ ordinal, endOrdinal: ordinal, text })
  }
  return groups
}

function paragraphBytes(text: string): number {
  if (text.length > contextLimits.excerpt) throw new ContextFailure('full_text_limit')
  // Two JSON quote bytes also cover the encoded line break between adjacent paragraphs.
  return utf8Bytes(JSON.stringify(text))
}

/** Preserve every paragraph boundary, including blank paragraphs. Prefer shorter ranges for navigation. */
export function groupParagraphs(texts: string[]): Passage[] {
  if (
    texts.length > contextLimits.fullParagraphs ||
    texts.reduce((bytes, text) => bytes + paragraphBytes(text), 0) > contextLimits.fullBytes
  )
    throw new ContextFailure('full_text_limit')
  if (!texts.some(text => text.trim())) throw new ContextFailure('context_empty')
  const width = Math.max(4, Math.ceil(texts.length / contextLimits.blocks))
  let groups = groupWithin(texts, width)
  if (groups.length > contextLimits.blocks) groups = groupWithin(texts, contextLimits.fullParagraphs)
  if (groups.length > contextLimits.blocks) throw new ContextFailure('full_text_limit')
  return groups
}

/** Plain text only. Check story membership before loading any paragraph text, then stop at the first limit. */
export async function readCompleteText(body: Word.Body, root: Word.Range, sync: () => Promise<void>) {
  const paragraphs = body.paragraphs
  paragraphs.load({ outlineLevel: true, $top: contextLimits.fullParagraphs + 1 })
  await sync()
  if (paragraphs.items.length > contextLimits.fullParagraphs) throw new ContextFailure('full_text_limit')
  if (!paragraphs.items.length) throw new ContextFailure('context_empty')
  const ranges = paragraphs.items.map(paragraph => paragraph.getRange('Content'))
  const locations = ranges.map(range => range.compareLocationWith(root))
  await sync()
  if (locations.some(location => !inside(location.value))) throw new ContextFailure('context_stale')
  const texts: string[] = []
  let bytes = 0
  for (let offset = 0; offset < ranges.length; offset += 32) {
    const batch = ranges.slice(offset, offset + 32)
    for (const range of batch) range.load('text')
    await sync()
    for (const range of batch) {
      bytes += paragraphBytes(range.text)
      if (bytes > contextLimits.fullBytes) throw new ContextFailure('full_text_limit')
      texts.push(range.text)
    }
  }
  const passages = await Promise.all(
    groupParagraphs(texts).map(async ({ ordinal, endOrdinal, text }) => {
      const first = ranges[ordinal]!
      const range = ordinal === endOrdinal ? first : first.expandTo(ranges[endOrdinal]!)
      const block: ContextBlock = {
        id: 'block_' + ordinal,
        ordinal,
        endOrdinal,
        type: 'passage',
        text,
        heading: 0,
        path: [ordinal === endOrdinal ? '¶' + (ordinal + 1) : '¶' + (ordinal + 1) + '–' + (endOrdinal + 1)],
        textFingerprint: await contextFingerprint(text),
        richFingerprint: await contextFingerprint(JSON.stringify(texts.slice(ordinal, endOrdinal + 1))),
        before: '',
        after: '',
        list: null,
        cells: [],
        objects: [],
      }
      return { range, block }
    }),
  )
  return { scanned: texts.length, passages }
}
