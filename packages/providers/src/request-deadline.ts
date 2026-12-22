import { ProviderFailure } from './shared.ts'

/** Bound both time to the first byte and idle gaps. Cancellation also settles an SDK iterator that ignores abort. */
export class RequestDeadline {
  readonly controller = new AbortController()
  timedOut = false
  private idleTimer?: ReturnType<typeof setTimeout>
  private hardTimer: ReturnType<typeof setTimeout>
  private readonly abort = () => this.controller.abort()
  private readonly expire = () => {
    if (this.controller.signal.aborted) return
    this.timedOut = true
    this.abort()
  }
  private readonly idleMs: number
  private readonly caller: AbortSignal | undefined
  constructor(idleMs: number, caller?: AbortSignal) {
    this.idleMs = idleMs
    this.caller = caller
    this.hardTimer = setTimeout(this.expire, 600_000)
    if (caller?.aborted) this.abort()
    else caller?.addEventListener('abort', this.abort, { once: true })
    this.activity()
  }
  readonly activity = () => {
    clearTimeout(this.idleTimer)
    if (!this.controller.signal.aborted) this.idleTimer = setTimeout(this.expire, this.idleMs)
  }
  dispose(): void {
    clearTimeout(this.idleTimer)
    clearTimeout(this.hardTimer)
    this.caller?.removeEventListener('abort', this.abort)
    this.abort()
  }
  wait<T>(promise: Promise<T>): Promise<T> {
    const { signal } = this.controller
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(new ProviderFailure('timeout'))
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }
  async *read<T>(source: AsyncGenerator<T>): AsyncGenerator<T> {
    const { signal } = this.controller
    let ended = false
    try {
      while (!signal.aborted) {
        // Remove the listener for every resolved chunk instead of retaining a promise chain until the deadline.
        const next = await this.wait(source.next())
        if (next.done) {
          ended = true
          return
        }
        yield next.value
      }
      throw new ProviderFailure('timeout')
    } finally {
      if (!ended) {
        // A blocked SDK must not hold the task pane open on Stop.
        void source.return(undefined).catch(() => undefined)
      }
    }
  }
}
