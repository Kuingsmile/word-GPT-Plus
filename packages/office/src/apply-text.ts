import { ExecutionFailure, type TextChange, textEdits } from '@word-gpt-plus/core'

import { pictureSegments } from './picture-paragraph.ts'

type Sync = () => Promise<void>
type Resolve = () => Word.Range

export function literalSearch(needle: string) {
  return needle.replaceAll('^', '^^').replaceAll('\r', '^p').replaceAll('\t', '^t').replaceAll('\v', '^l')
}

/** Word exposes ranges rather than UTF-16 offsets. Queue each distinct search once per text span. */
function rangeLocator(range: Word.Range, text: string) {
  const searches = new Map<string, { matches: Word.RangeCollection; indices: Map<number, number> }>()
  function find(start: number, end: number): Resolve | undefined {
    const needle = text.slice(start, end)
    // The native Word search term is limited, including escaped characters. Longer edits use endpoints.
    if (!needle || needle.length > 120) return
    let search = searches.get(needle)
    if (!search) {
      const indices = new Map<number, number>()
      for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length))
        indices.set(i, indices.size)
      const escaped = literalSearch(needle)
      const matches = range.search(escaped, {
        matchCase: true,
        matchWildcards: false,
        matchWholeWord: false,
        ignorePunct: false,
        ignoreSpace: false,
      })
      matches.load('items/text')
      search = { matches, indices }
      searches.set(needle, search)
    }
    const { matches, indices } = search
    const index = indices.get(start)
    if (index === undefined) return
    return () => {
      const match = matches.items[index]
      if (matches.items.length !== indices.size || match?.text !== needle) throw new ExecutionFailure('stale_target')
      return match
    }
  }
  function point(offset: number): Resolve {
    if (offset === 0) return () => range.getRange('Start')
    if (offset === text.length) return () => range.getRange('End')
    let start = Math.max(0, offset - 120)
    if (/[\uDC00-\uDFFF]/.test(text.charAt(start))) start++
    // Word returns non-overlapping matches. An overlapping suffix can always use its last code point.
    const last = offset - (/[\uDC00-\uDFFF]/.test(text.charAt(offset - 1)) ? 2 : 1)
    const resolve = find(start, offset) ?? find(last, offset)
    if (!resolve) throw new ExecutionFailure('stale_target')
    return () => resolve().getRange('End')
  }
  return (start: number, end: number): Resolve => {
    if (start === 0 && end === text.length) return () => range
    const match = find(start, end)
    if (match) return match
    const from = point(start)
    if (start === end) return from
    const to = point(end)
    return () => from().expandTo(to())
  }
}

/** Queue all lookups before syncing, then check the actual ranges before dispatching any writes. */
export async function prepareText(groups: Map<Word.Range, TextChange[]>, sync: Sync) {
  const rows = [...groups].map(([range, changes]) => {
    range.load('text')
    return { range, changes, pictures: range.inlinePictures.load('width') }
  })
  await sync()
  const segments = rows.map(({ range, pictures }) =>
    pictures.items.length ? pictureSegments(range, pictures.items) : undefined,
  )
  if (segments.some(Boolean)) await sync()
  const pending: { resolve: Resolve; original: string; text: string }[] = []
  for (const [index, { range, changes }] of rows.entries()) {
    const parts = segments[index]?.() ?? [{ range, start: 0, end: range.text.length, text: range.text }]
    const spans = parts.map(span => ({ ...span, locate: rangeLocator(span.range, span.text) }))
    for (const edit of textEdits(range.text, changes)) {
      const valid = spans.filter(span => span.start <= edit.start && span.end >= edit.end)
      if (valid.length !== 1) throw new ExecutionFailure('ambiguous_target')
      const span = valid[0]!
      const resolve = span.locate(edit.start - span.start, edit.end - span.start)
      pending.push({ resolve, original: edit.original, text: edit.text })
    }
  }
  if (!pending.length) return []
  await sync()
  const writes = pending.map(({ resolve, original, text }) => ({ target: resolve().load('text'), original, text }))
  await sync()
  if (writes.some(write => write.target.text !== write.original)) throw new ExecutionFailure('stale_target')
  return writes
}
