export interface InsertedSpan {
  start: number
  end: number
}

/** Keep the exact UTF-16 ranges written by this live session. An edit may
 * shift, split, shorten or erase earlier spans. Never infer ownership by
 * searching for repeated words or emoji. No positions survive a new plan.
 */
export function afterInsertion(
  previous: readonly InsertedSpan[] | undefined,
  start: number,
  removed: string,
  added: string,
): InsertedSpan[] {
  const end = start + removed.length
  const delta = added.length - removed.length
  const spans: InsertedSpan[] = []
  for (const span of previous ?? []) {
    if (span.start < start) spans.push({ start: span.start, end: Math.min(start, span.end) })
    if (span.end > end) spans.push({ start: Math.max(span.start, end) + delta, end: span.end + delta })
  }
  if (added.length) spans.push({ start, end: start + added.length })
  const result: InsertedSpan[] = []
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = result.at(-1)
    if (last && span.start === last.end) last.end = span.end
    else result.push(span)
  }
  return result
}
