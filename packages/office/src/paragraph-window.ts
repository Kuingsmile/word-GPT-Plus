import { ContextFailure, contextLimits, type ContextScope, type StructuralSnapshot } from '@word-gpt-plus/core'

export interface HeadingGuard {
  range: Word.Range
  text: string
  level: number
  ordinal: number
}
interface OutlineEntry {
  paragraph: Word.Paragraph
  ordinal: number
  heading: number
  path: string[]
}
export const inside = (relation: string) => ['Inside', 'InsideStart', 'InsideEnd', 'Equal'].includes(relation)
const headingLevel = (paragraph: Word.Paragraph) =>
  paragraph.outlineLevel >= 1 && paragraph.outlineLevel <= 9 ? paragraph.outlineLevel : 0

/** Only outline levels are needed to reconstruct the ancestor chain before a later window.
 * Fetch heading text only after checking that every range belongs to the requested story.
 */
export async function readParagraphWindow(
  collection: Word.ParagraphCollection,
  root: Word.Range,
  window: number,
  sync: () => Promise<void>,
) {
  const start = window * contextLimits.scan
  const end = start + contextLimits.scan
  collection.load({ outlineLevel: true, $top: end + 1 })
  await sync()
  const items = collection.items
  if (items.length > end + 1) throw new ContextFailure('context_limit')
  if (items.length <= start) throw new ContextFailure('context_empty')
  const ancestors: number[] = []
  for (let ordinal = 0; ordinal < start; ordinal++) {
    const level = headingLevel(items[ordinal]!)
    if (!level) continue
    while (ancestors.length && headingLevel(items[ancestors.at(-1)!]!) >= level) ancestors.pop()
    ancestors.push(ordinal)
  }
  const rows = [...ancestors, ...items.slice(start).map((_, i) => start + i)].map(ordinal => {
    const paragraph = items[ordinal]!
    const range = paragraph.getRange('Content')
    return { ordinal, paragraph, range, heading: headingLevel(paragraph), position: range.compareLocationWith(root) }
  })
  await sync()
  if (rows.some(row => !inside(row.position.value))) throw new ContextFailure('context_stale')
  const headings = rows.filter(row => row.ordinal < end && row.heading)
  for (const { paragraph } of headings) paragraph.load('text')
  if (headings.length) await sync()
  const guards: HeadingGuard[] = []
  const outline: StructuralSnapshot['outline'] = []
  const paragraphs: OutlineEntry[] = []
  let path: HeadingGuard[] = []
  for (const { paragraph, ordinal, range, heading } of rows) {
    if (ordinal >= end) break
    if (heading) {
      if (paragraph.text.length > contextLimits.excerpt) throw new ContextFailure('context_limit')
      const guard = { range, text: paragraph.text, level: heading, ordinal }
      guards.push(guard)
      path = [...path.filter(parent => parent.level < heading), guard]
      if (ordinal >= start) outline.push({ ordinal, level: heading, title: guard.text.slice(0, 256) })
    }
    if (ordinal >= start)
      paragraphs.push({ paragraph, ordinal, heading, path: path.map(parent => parent.text.slice(0, 256)) })
  }
  return { paragraphs, guards, outline, hasMore: items.length > end }
}

// Use heading text only. Bigrams let a Chinese question match its heading without uploading body text for ranking.
function headingTerms(query: string): string[] {
  const terms = new Set<string>()
  for (const match of query.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = match[0]
    if (word.length > 2) terms.add(word)
    for (const pair of word.matchAll(/(?=([\p{Script=Han}]{2}))/gu)) {
      terms.add(pair[1]!)
      if (terms.size >= 64) break
    }
    if (terms.size >= 64) break
  }
  return [...terms]
}

/** Choose paragraph indices before loading their content, always preserving document order. */
export function selectParagraphs(
  paragraphs: Pick<OutlineEntry, 'path'>[],
  query: string,
  chunk: ContextScope['chunk'],
  strategy: ContextScope['strategy'] = chunk ? 'sequential' : 'relevant',
  size: number = contextLimits.blocks,
): number[] {
  if (strategy === 'sequential') {
    const start = chunk * size
    return paragraphs.slice(start, start + size).map((_, i) => start + i)
  }
  if (paragraphs.length <= size) return paragraphs.map((_, index) => index)
  if (strategy === 'overview') {
    // Include both ends of the window. An overview is a labeled sample, never an assertion of full coverage.
    const step = size === 1 ? 0 : (paragraphs.length - 1) / (size - 1)
    return Array.from({ length: size }, (_, index) => Math.round(index * step))
  }
  const words = headingTerms(query)
  return paragraphs
    .map((p, index) => {
      const path = p.path.join(' ').toLowerCase()
      return { index, score: words.filter(w => path.includes(w)).length }
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, size)
    .map(p => p.index)
    .sort((a, b) => a - b)
}

/** Validate exact tracked ranges against current ordinals. No text or replacement targets are loaded. */
export async function verifyParagraphPositions(
  collection: Word.ParagraphCollection,
  targets: ReadonlyArray<{ ordinal: number; range: Word.Range }>,
  sync: () => Promise<void>,
): Promise<void> {
  if (!targets.length) return
  const first = Math.min(...targets.map(t => t.ordinal))
  const count = Math.max(...targets.map(t => t.ordinal)) - first + 1
  if (first < 0 || count > contextLimits.scan) throw new ContextFailure('context_stale')
  collection.load({ outlineLevel: true, $skip: first, $top: count })
  await sync()
  if (collection.items.length !== count) throw new ContextFailure('context_stale')
  const positions = targets.map(({ ordinal, range }) =>
    collection.items[ordinal - first]!.getRange('Content').compareLocationWith(range),
  )
  await sync()
  if (positions.some(position => position.value !== 'Equal')) throw new ContextFailure('context_stale')
}
