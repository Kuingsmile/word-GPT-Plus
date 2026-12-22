import { OfficeFailure } from './errors.ts'
import { emptyNativeCapabilities, type OfficeAdapter, type OfficeReport } from './types.ts'

/** Explicit development diagnostics; no synthetic successful document read/write. */
export class BrowserDevelopmentOfficeAdapter implements OfficeAdapter {
  readonly adapterKind = 'development' as const
  private disposed = false
  async inspect(signal?: AbortSignal): Promise<OfficeReport> {
    if (this.disposed) throw new OfficeFailure('disposed')
    if (signal?.aborted) throw new OfficeFailure('cancelled')
    return await Promise.resolve({
      schemaVersion: 1,
      kind: 'office_diagnostics',
      source: 'development',
      host: 'none',
      platform: 'web',
      coreReady: false,
      access: 'simulated',
      protection: 'not_checked',
      nativeCapabilities: emptyNativeCapabilities(),
      apiFacts: [],
      enabledDocumentTools: [],
    })
  }
  dispose(): void {
    this.disposed = true
  }
}
