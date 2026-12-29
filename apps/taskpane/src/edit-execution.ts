import {
  type Cancellation,
  ContentConversionFailure,
  ContextFailure,
  type DirectReceipt,
  ExecutionFailure,
  organizationEdits,
  type OrganizationRequest,
  type StructuralSnapshot,
  toolResult,
  type WordEdit,
} from '@word-gpt-plus/core'

import type { ConversationController } from './conversation-controller.ts'
import { newId, type PaneWordPort } from './document-pipeline.ts'

type Owner = Pick<ConversationController, 'context' | 'runtime' | 'repository' | 'running' | 'message'>

/** Word owns undo. A local receipt describes the result, never an instruction to replay a write. */
export class EditExecution {
  private cancellation: AbortController | null = null
  private agentWriting = false
  receipt: DirectReceipt | null = null
  outline: StructuralSnapshot | null = null
  constructor(private readonly owner: Owner) {}

  get applying() {
    return this.agentWriting || this.cancellation !== null
  }
  cancel() {
    this.cancellation?.abort()
  }
  clearOutline() {
    if (this.outline) this.owner.context.port?.releaseTargets()
    this.outline = null
  }
  reset() {
    this.cancel()
    this.clearOutline()
    this.receipt = null
  }

  private async local(work: (port: PaneWordPort, signal: Cancellation) => Promise<void>) {
    if (this.applying || this.owner.running) throw new Error('run_active')
    const { port } = this.owner.context
    if (!port) throw new ExecutionFailure('unsupported')
    this.cancellation = new AbortController()
    this.owner.message = ''
    try {
      await work(port, this.cancellation.signal)
    } finally {
      this.cancellation = null
    }
  }
  readOutline() {
    return this.local(async (port, signal) => {
      this.clearOutline()
      this.outline = await port.read({ scope: 'document' }, signal)
    })
  }
  navigate(id: string) {
    return this.local((port, signal) => port.navigate(id, signal))
  }
  organize(request: OrganizationRequest) {
    return this.local(async (port, signal) => {
      if ('recipe' in request && !this.outline) this.outline = await port.read({ scope: 'document' }, signal)
      const edits = organizationEdits(this.outline, request)
      if (!edits.length) throw new ExecutionFailure('unchanged')
      await this.write(port, edits, signal)
      if ('moveAfter' in request || 'cellText' in request) this.clearOutline()
    })
  }
  insert(edit: Extract<WordEdit, { kind: 'insert_content' }>) {
    return this.local(async (port, signal) => {
      await this.write(port, [edit], signal)
      this.clearOutline()
    })
  }
  async forAgent(edit: WordEdit, signal: Cancellation) {
    const { port } = this.owner.context
    if (!port) throw new ExecutionFailure('unsupported')
    if (this.applying) throw new ExecutionFailure('busy')
    this.agentWriting = true
    try {
      const { outcome, code, count, officeCode } = await this.write(port, [edit], signal)
      return toolResult(
        { outcome, code, count, ...(officeCode ? { officeCode } : {}) },
        outcome === 'completed' || outcome === 'noop' ? 'ok' : 'failed',
      )
    } finally {
      this.agentWriting = false
    }
  }
  private async write(port: PaneWordPort, edits: WordEdit[], signal: Cancellation) {
    const conversationId = this.owner.runtime?.conversationId
    const receipt: DirectReceipt = {
      schemaVersion: 2,
      kind: 'edit_execution_receipt',
      id: newId('edit'),
      conversationId: conversationId ?? 'local',
      at: new Date().toISOString(),
      action: edits[0]!.kind,
      outcome: 'noop',
      count: 0,
      code: 'unchanged',
    }
    try {
      for (const edit of edits) {
        if (signal.aborted) throw new ExecutionFailure('cancelled')
        receipt.count += await port.apply(edit, signal)
      }
      if (receipt.count) {
        receipt.outcome = 'completed'
        receipt.code = 'ok'
      }
    } catch (error) {
      const failure =
        error instanceof ContentConversionFailure
          ? new ExecutionFailure('invalid_content')
          : error instanceof ExecutionFailure
            ? error
            : new ExecutionFailure(
                error instanceof ContextFailure && error.code === 'cancelled' ? 'cancelled' : 'host_error',
              )
      receipt.code = failure.code
      receipt.outcome = failure.dispatched ? 'unknown' : failure.code === 'cancelled' ? 'cancelled' : 'failed'
      if (failure.officeCode) receipt.officeCode = failure.officeCode
    }
    this.receipt = receipt
    if (conversationId) {
      // Persistence can fail independently of Word. Keep the successful result and let the storage banner report it.
      await this.owner.repository.saveExecutionReceipt(receipt).catch(() => undefined)
    }
    return receipt
  }
}
