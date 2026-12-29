import {
  type AgentRead,
  type Cancellation,
  ContextFailure,
  type EditExecutionPort,
  type EditOptions,
  ExecutionFailure,
  type ImageRead,
  type SourcePosition,
  type StructuralWordPort,
  type TableRequest,
  type WordEdit,
} from '@word-gpt-plus/core'

import { readBlocks, type WordTarget } from './context-reader.ts'
import { readInlinePictures } from './document-images.ts'
import { documentComments, documentProperties } from './document-metadata.ts'
import { applyEdit, editTargets } from './edit-execution.ts'
import { wordFailure } from './errors.ts'
import { readFullText } from './full-text.ts'
import { insertionXml } from './insert-content.ts'
import { inspectTable } from './table.ts'
import { withTracking } from './tracking.ts'

type Enqueue = <T>(work: () => Promise<T>, signal?: AbortSignal) => Promise<T>
type ReadOperation<T> = (host: Word.Document, sync: () => Promise<void>) => Promise<T>

/** The adapter queue serializes Word batches. Only explicit reads retain ranges for later commands. */
export class ProductionStructuralWordPort implements StructuralWordPort, EditExecutionPort {
  readonly adapterKind = 'production' as const
  private targets = new Map<string, WordTarget>()
  private disposed = false
  private sequence = 0
  constructor(
    private readonly enqueue: Enqueue,
    private readonly cleanup: Enqueue = enqueue,
    private readonly pagesAvailable = false,
    private readonly trackingAvailable = true,
    private readonly commentsAvailable = true,
  ) {}
  private check(signal: Cancellation) {
    if (this.disposed || signal.aborted) throw new ContextFailure('cancelled')
  }
  private async query<T>(signal: Cancellation, read: ReadOperation<T>) {
    return this.enqueue(async () => {
      this.check(signal)
      // Reuse one request context so a later edit can address ranges from several stories.
      const anchor = this.targets.values().next().value?.range
      const work = (context: Word.RequestContext) =>
        read(context.document, async () => {
          this.check(signal)
          await context.sync()
          this.check(signal)
        })
      return anchor ? Word.run(anchor, work) : Word.run(work)
    }).catch(error => {
      throw wordFailure(error)
    })
  }
  readContext(signal: Cancellation) {
    return this.query(signal, readFullText)
  }
  readSelection(signal: Cancellation) {
    return this.query(signal, async (host, sync) => {
      const range = host.getSelection()
      range.load('text')
      await sync()
      return range.text
    })
  }
  readProperties(signal: Cancellation) {
    return this.query(signal, documentProperties)
  }
  readImages(request: ImageRead, signal: Cancellation) {
    return this.query(signal, (host, sync) => {
      const range = request.targetId
        ? this.target(request.targetId).range
        : request.scope === 'selection'
          ? host.getSelection()
          : host.body
      return readInlinePictures(range, request, sync, signal)
    })
  }
  readComments(request: AgentRead, signal: Cancellation) {
    return this.query(signal, (host, sync) => documentComments(host, request, sync))
  }
  async read(request: AgentRead, signal: Cancellation) {
    return this.query(signal, async (host, sync) => {
      const { snapshot, targets } = await readBlocks(host, request, sync, this.pagesAvailable, () => this.nextId())
      const ranges = [...targets.values()].map(t => t.range)
      await this.retain(ranges, sync)
      for (const [id, target] of targets) this.targets.set(id, target)
      return snapshot
    })
  }
  inspectTable(request: TableRequest, signal: Cancellation) {
    return this.query(signal, async (host, sync) => {
      const id = this.nextId()
      const { info, range } = await inspectTable(host, request, id, sync)
      await this.retain([range], sync)
      this.targets.set(id, { range, type: 'cell', ordinal: 0 })
      return info
    })
  }
  private nextId() {
    return 'target_' + ++this.sequence
  }
  private target(id: string) {
    const target = this.targets.get(id)
    if (!target) throw new ExecutionFailure('stale_target')
    return target
  }
  async navigate(id: string, signal: Cancellation, position: SourcePosition = 'select') {
    return this.enqueue(async () => {
      this.check(signal)
      const { range } = this.target(id)
      await Word.run(range, async context => {
        this.check(signal)
        range.select(position === 'start' ? 'Start' : position === 'end' ? 'End' : 'Select')
        await context.sync()
      })
    }).catch(error => {
      throw wordFailure(error)
    })
  }
  async apply(edit: WordEdit, signal: Cancellation, options?: EditOptions) {
    this.check(signal)
    const xml = edit.kind === 'insert_content' ? await insertionXml(edit) : undefined
    return this.enqueue(async () => {
      this.check(signal)
      if (Office.context.document.mode === Office.DocumentMode.ReadOnly) throw new ExecutionFailure('permission_denied')
      if (edit.kind === 'add_comment' && !this.commentsAvailable) throw new ExecutionFailure('unsupported')
      const targets = new Map(editTargets(edit).map(id => [id, this.target(id)]))
      const ranges = [...targets.values()].map(t => t.range)
      let dispatched = false
      const work = async (context: Word.RequestContext) => {
        this.check(signal)
        const sync = async () => {
          this.check(signal)
          await context.sync()
          this.check(signal)
        }
        const dispatch = () => {
          this.check(signal)
          dispatched = true
        }
        const count = await applyEdit(context.document, edit, targets, xml, sync, dispatch)
        // A successful final sync settles the write, even if Stop arrived in flight.
        if (dispatched) await context.sync()
        return count
      }
      try {
        return await withTracking(this.trackingAvailable, options, () =>
          ranges.length ? Word.run(ranges, work) : Word.run(work),
        )
      } catch (error) {
        throw wordFailure(error, dispatched)
      }
    })
  }
  private async retain(ranges: Word.Range[], sync: () => Promise<void>) {
    if (!ranges.length) return
    try {
      for (const range of ranges) range.track()
      await sync()
    } catch (error) {
      this.release(ranges)
      throw error
    }
  }
  private release(ranges: Word.Range[]) {
    if (!ranges.length) return
    void this.cleanup(() =>
      Word.run(ranges, async context => {
        for (const range of ranges) range.untrack()
        await context.sync()
      }),
    ).catch(() => {
      /* Word may have closed the document. */
    })
  }
  releaseTargets() {
    this.release([...this.targets.values()].map(t => t.range))
    this.targets.clear()
  }
  dispose() {
    this.disposed = true
    this.releaseTargets()
  }
}
