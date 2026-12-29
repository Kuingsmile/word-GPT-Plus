import { ExecutionFailure } from './edit-execution.ts'
import type { TextChange } from './planning-contracts.ts'

export * from './planning-contracts.ts'

function atBoundary(text: string, offset: number): boolean {
  return (
    offset >= 0 &&
    offset <= text.length &&
    !(offset && /[\uD800-\uDBFF]/.test(text.charAt(offset - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(offset)))
  )
}

/** Locate each change once in the actual Word text. Work backwards to preserve remaining offsets. */
export function textEdits(text: string, changes: TextChange[]) {
  const edits = changes
    .map(change => {
      const { original } = change
      const start = change.start ?? text.indexOf(original)
      const end = start + original.length
      if (!atBoundary(text, start) || !atBoundary(text, end) || text.slice(start, end) !== original)
        throw new ExecutionFailure('stale_target')
      if (change.start === undefined && (!original || text.indexOf(original, start + 1) !== -1))
        throw new ExecutionFailure('ambiguous_target')
      return { start, end, original, text: change.text }
    })
    .filter(edit => edit.original !== edit.text)
    .sort((a, b) => b.start - a.start || b.end - a.end)
  for (let i = 1; i < edits.length; i++) {
    if (edits[i]!.end > edits[i - 1]!.start) throw new ExecutionFailure('overlapping_edits')
  }
  return edits
}
