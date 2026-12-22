/** Local composition, no global patch or dependence on newer AbortSignal.any/timeout members. */
export function linkCancellation(...parents: (AbortSignal | undefined)[]): { signal: AbortSignal; close: () => void } {
  const controller = new AbortController()
  const abort = (): void => controller.abort()
  for (const parent of parents)
    if (parent?.aborted) abort()
    else parent?.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    close() {
      for (const parent of parents) parent?.removeEventListener('abort', abort)
    },
  }
}

export function deadline(milliseconds: number, ...parents: (AbortSignal | undefined)[]) {
  const timer = new AbortController()
  const id = setTimeout(() => timer.abort(), milliseconds)
  const linked = linkCancellation(timer.signal, ...parents)
  return {
    signal: linked.signal,
    close() {
      clearTimeout(id)
      linked.close()
    },
  }
}
