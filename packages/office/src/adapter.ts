import type { RequirementProbe } from './capabilities.ts'
import { createOfficeReport } from './capabilities.ts'
import { OfficeFailure, safeOfficeFailure } from './errors.ts'
import { lazyDocument } from './lazy-document.ts'
import type { HostPlatform, OfficeAdapter, OfficeReport } from './types.ts'

/** This narrow driver has no document-content or write command. Proxies remain inside Word.run. */
export interface DiagnosticDriver {
  supports: RequirementProbe
  inspect(): Promise<{
    members: Record<string, boolean>
    mode: 'read_only' | 'read_write' | 'unknown'
    protection: unknown
  }>
}
export class ProductionOfficeAdapter implements OfficeAdapter {
  readonly adapterKind = 'production' as const
  documentContext?: ReturnType<typeof lazyDocument>
  private disposed = false
  private tail: Promise<void> = Promise.resolve()
  constructor(
    private readonly driver: DiagnosticDriver,
    private readonly platform: HostPlatform,
  ) {}
  execute<T>(work: () => Promise<T>, signal?: AbortSignal, cleanup = false): Promise<T> {
    const operation = this.tail.then(async () => {
      if (this.disposed && !cleanup) throw new OfficeFailure('disposed')
      if (signal?.aborted) throw new OfficeFailure('cancelled')
      const result = await work()
      if (this.disposed && !cleanup) throw new OfficeFailure('disposed')
      if (signal?.aborted) throw new OfficeFailure('cancelled')
      return result
    })
    // A caller abort/timeout never releases an in-flight Office batch early.
    this.tail = operation.then(
      () => undefined,
      () => undefined,
    )
    return operation
  }
  inspect(signal?: AbortSignal): Promise<OfficeReport> {
    return this.execute(async () => {
      try {
        const result = await this.driver.inspect()
        const report = createOfficeReport(
          this.platform,
          this.driver.supports,
          result.members,
          result.mode,
          result.protection,
        )
        if (this.disposed || signal?.aborted) throw new OfficeFailure('cancelled')
        this.documentContext?.dispose()
        const capabilities = structuredClone(report)
        this.documentContext = lazyDocument(capabilities, async () => {
          const { ProductionStructuralWordPort } = await import('./document-context.ts')
          const port = new ProductionStructuralWordPort(
            (work, signal) => this.execute(work, signal),
            work => this.execute(work, undefined, true),
          )
          port.configureScopes(capabilities)
          return port
        })
        return report
      } catch (error) {
        throw safeOfficeFailure(error)
      }
    }, signal)
  }
  dispose(): void {
    this.documentContext?.dispose()
    this.disposed = true
  }
}
