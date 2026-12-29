import { ContextFailure } from '@word-gpt-plus/core'

/** Physical page indices are optional on hosts without a paginated view. */
export function queuePageIndices(range: Word.Range) {
  const pages = range.pages.load({ index: true })
  return () => {
    const indices = pages.items.map(item => item.index)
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
