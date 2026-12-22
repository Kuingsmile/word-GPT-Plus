import { platformFrom } from './capabilities.ts'
import { BrowserDevelopmentOfficeAdapter } from './development.ts'
import { OfficeFailure, safeOfficeFailure } from './errors.ts'
import type { BootstrapState, HostPlatform, OfficeAdapter, OfficeEnvironment } from './types.ts'

function untilAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => {
      signal.removeEventListener('abort', aborted)
      reject(new OfficeFailure('cancelled'))
    }
    signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) aborted()
    promise.then(
      value => {
        signal.removeEventListener('abort', aborted)
        resolve(value)
      },
      error => {
        signal.removeEventListener('abort', aborted)
        reject(error)
      },
    )
  })
}

export class OfficeBootstrap {
  private state: BootstrapState = { status: 'idle', phase: 'none', code: null, report: null }
  private listeners = new Set<(state: BootstrapState) => void>()
  private generation = 0
  private abort: AbortController | null = null
  private adapter: OfficeAdapter | null = null
  private adapterPlatform: HostPlatform | null = null
  private disposed = false
  constructor(
    private readonly environment: OfficeEnvironment,
    private readonly mode: 'production' | 'development' | 'invalid' = 'production',
    private readonly timeoutMs = 10_000,
  ) {}
  getSnapshot(): BootstrapState {
    return structuredClone(this.state)
  }
  getDocumentContext() {
    return this.state.status === 'ready' && this.adapter?.adapterKind === 'production'
      ? (this.adapter.documentContext ?? null)
      : null
  }
  subscribe(listener: (state: BootstrapState) => void): () => void {
    if (this.disposed) return () => {}
    this.listeners.add(listener)
    listener(this.getSnapshot())
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(state: BootstrapState): void {
    this.state = state
    for (const listener of this.listeners) listener(this.getSnapshot())
  }
  async start(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.generation
    this.abort?.abort()
    const abort = new AbortController()
    this.abort = abort
    let phase: BootstrapState['phase'] = 'script',
      timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      abort.abort()
    }, this.timeoutMs)
    this.update({ status: 'waiting', phase, code: null, report: null })
    try {
      if (this.mode === 'invalid') throw new OfficeFailure('invalid_configuration')
      if (this.mode === 'development') {
        this.adapter ??= new BrowserDevelopmentOfficeAdapter()
        const report = await this.adapter.inspect(abort.signal)
        if (generation === this.generation && !this.disposed)
          this.update({ status: 'development', phase: 'none', code: 'browser_development', report })
        return
      }
      await untilAbort(this.environment.loadScript(abort.signal), abort.signal)
      if (generation !== this.generation || this.disposed) return
      phase = 'host'
      this.update({ status: 'waiting', phase, code: null, report: null })
      const info = await untilAbort(this.environment.onReady(), abort.signal)
      if (generation !== this.generation || this.disposed) return
      if (info.host !== 'Word') {
        this.update({ status: 'unsupported_host', phase: 'none', code: 'not_in_word', report: null })
        return
      }
      const platform = platformFrom(info.platform)
      if (platform === 'unknown') {
        this.update({ status: 'unsupported_host', phase: 'none', code: 'unsupported_platform', report: null })
        return
      }
      if (this.adapterPlatform !== null && this.adapterPlatform !== platform) throw new OfficeFailure('stale_session')
      this.adapterPlatform = platform
      if (!this.adapter) {
        const loading = Promise.resolve(this.environment.createAdapter(platform)).then(adapter => {
          if (generation !== this.generation || this.disposed || abort.signal.aborted) {
            adapter.dispose()
            throw new OfficeFailure('cancelled')
          }
          return adapter
        })
        const adapter = await untilAbort(loading, abort.signal)
        if (generation !== this.generation || this.disposed) return adapter.dispose()
        this.adapter = adapter
      }
      if (this.adapter.adapterKind !== 'production') throw new OfficeFailure('invalid_configuration')
      phase = 'capabilities'
      this.update({ status: 'waiting', phase, code: null, report: null })
      // Keep the adapter's queue through retry; abort cannot release an actual Office batch early.
      const report = await untilAbort(this.adapter.inspect(abort.signal), abort.signal)
      if (generation !== this.generation || this.disposed) return
      if (report.source !== 'production' || report.host !== 'Word' || report.enabledDocumentTools.length > 0)
        throw new OfficeFailure('invalid_configuration')
      this.update({
        status: report.coreReady ? 'ready' : 'unsupported_capability',
        phase: 'none',
        code: report.coreReady ? 'connected' : 'unsupported_api',
        report,
      })
    } catch (error) {
      if (generation !== this.generation || this.disposed) return
      let code = safeOfficeFailure(error).code
      if (phase === 'host' && code === 'host_error') code = 'ready_failed'
      if (timedOut) code = phase === 'script' ? 'script_missing' : 'timeout'
      this.update({
        status:
          code === 'script_missing' || code === 'script_failed'
            ? 'missing_script'
            : code === 'unsupported_api'
              ? 'unsupported_capability'
              : 'failed',
        phase: 'none',
        code,
        report: null,
      })
    } finally {
      clearTimeout(timer)
    }
  }
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.generation++
    this.abort?.abort()
    this.adapter?.dispose()
    this.environment.dispose()
    this.update({ status: 'disposed', phase: 'none', code: 'disposed', report: null })
    this.listeners.clear()
  }
}

/** Environment configuration only: URL/query/storage can never opt production into simulation. */
export function selectBootstrapMode(
  developmentBuild: boolean,
  configured: unknown,
): 'production' | 'development' | 'invalid' {
  if (configured === undefined || configured === '' || configured === 'production') return 'production'
  return developmentBuild && configured === 'browser' ? 'development' : 'invalid'
}
