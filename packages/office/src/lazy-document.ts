import { type Cancellation, ContextFailure, type EditExecutionPort, type StructuralWordPort } from '@word-gpt-plus/core'

type DocumentPort = StructuralWordPort & EditExecutionPort

/** A first insert or metadata request can open the adapter without a prior document read. */
export function lazyDocument(create: () => Promise<DocumentPort>): DocumentPort {
  let active: DocumentPort | undefined
  let opening: Promise<DocumentPort> | undefined
  let disposed = false
  async function acquire(signal: Cancellation) {
    if (disposed || signal.aborted) throw new ContextFailure('cancelled')
    if (active) return active
    opening ??= create()
      .then(port => {
        if (disposed) {
          port.dispose()
          throw new ContextFailure('cancelled')
        }
        active = port
        return port
      })
      .finally(() => {
        opening = undefined
      })
    const port = await opening
    if (disposed || signal.aborted) throw new ContextFailure('cancelled')
    return port
  }
  return {
    adapterKind: 'production',
    async readContext(signal) {
      return (await acquire(signal)).readContext(signal)
    },
    async read(request, signal) {
      return (await acquire(signal)).read(request, signal)
    },
    async inspectTable(request, signal) {
      return (await acquire(signal)).inspectTable(request, signal)
    },
    async readProperties(signal) {
      return (await acquire(signal)).readProperties(signal)
    },
    async readComments(request, signal) {
      return (await acquire(signal)).readComments(request, signal)
    },
    async navigate(id, signal, position) {
      return (await acquire(signal)).navigate(id, signal, position)
    },
    async apply(edit, signal) {
      return (await acquire(signal)).apply(edit, signal)
    },
    releaseTargets() {
      active?.releaseTargets()
    },
    dispose() {
      disposed = true
      active?.dispose()
      active = undefined
    },
  }
}
