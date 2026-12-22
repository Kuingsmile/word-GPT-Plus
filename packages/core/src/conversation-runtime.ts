import {
  ConversationDiagnosticCodeSchema,
  type ConversationOutcome,
  ConversationOutcomeSchema,
  conversationTitle,
  readableConversation,
  type StoredConversation,
  StoredConversationV2Schema,
} from './conversation-history.ts'
import type { ContentPart, Conversation, Turn } from './conversations.ts'
import {
  contextBudget,
  ContextFailure,
  type ContextResolver,
  type ResolvedDocumentContext,
} from './document-context.ts'
import { GenerationResult } from './generation-result.ts'
import type { Cancellation } from './ports.ts'
import type { ProviderInvocation, ToolDefinition } from './provider-io.ts'
import type { RunEvent } from './runs.ts'
import { historyCall, historyResult } from './tool-history.ts'
import { cloneJson, IdSchema, limits, parseContract, utf8Bytes } from './validation.ts'

export type ConversationPhase =
  | 'idle'
  | 'preparing_context'
  | 'streaming'
  | 'waiting_tools'
  | 'waiting_review'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'refused'
// Reserve room for the assistant checkpoint and its eventual terminal diagnostic.
const outcomeReserve = 512
type ToolCall = Extract<ContentPart, { type: 'tool_call' }>
export type ContinuityPolicy = 'session' | 'tools' | 'none'
export interface ConversationTransport {
  readonly endpointId: string
  readonly label: string
  /** Only the origin, never paths, request parameters or credentials. */
  readonly providerOrigin?: string
  readonly contextCeiling?: { contextTokens: number; outputTokens: number }
  readonly toolsSupported?: boolean
  canContinue?(stateId: string): boolean
  release?(stateId: string): void
  stream(input: ProviderInvocation, signal: Cancellation, continuity?: ContinuityPolicy): AsyncIterable<RunEvent>
}
/** Live per-attempt policy; never persisted or restored as a retry/permission. */
export interface GenerationGuard {
  beforeModel(input: ProviderInvocation): void
  event(event: RunEvent): void
  beforePublish?(): Promise<void>
}
export interface RuntimeOptions {
  clock: () => string
  id: (prefix: string) => string
  cancellation: () => { signal: Cancellation; abort(): void }
  changed?: (progress?: boolean) => void
  settled?: (timing: { runId: string; stoppedAt: string | null; settledAt: string }) => void
}
interface Attempt {
  runId: string
  assistantId: string
  requestId: string
  invocation: ProviderInvocation
  transport: ConversationTransport
  cancellation: ReturnType<RuntimeOptions['cancellation']>
  stoppedAt: string | null
  resolveContext?: ContextResolver
  proposalOutput?: boolean
  guard?: GenerationGuard
  usage?: { inputTokens: number; outputTokens: number }
}
export class ConversationRuntime {
  #archive: StoredConversation
  #dirty = false
  #transport: ConversationTransport | null = null
  #continuation?: { id: string; prefix: Turn[]; tool?: Turn }
  #active: Attempt | null = null
  #retry: {
    requestId: string
    invocation: ProviderInvocation
    transport: ConversationTransport
    resolveContext?: ContextResolver
  } | null = null
  #contexts = new Map<string, { sources: ResolvedDocumentContext['sources']; missing: string[]; checked: boolean }>()
  #eligible: ToolCall[] = []
  #includeOtherHistory = false
  #phase: ConversationPhase = 'idle'
  #error: { code: string; correlationId: string } | null = null
  #options: RuntimeOptions
  constructor(record: unknown, options: RuntimeOptions) {
    this.#archive = parseContract(StoredConversationV2Schema, record)
    this.#options = options
  }
  get status() {
    return { phase: this.#phase, error: this.#error ? { ...this.#error } : null }
  }
  get turnCount() {
    return this.#archive.conversation.turns.length
  }
  get conversationId(): string {
    return this.#archive.conversation.id
  }
  get activeRunId(): string | null {
    return this.#active?.runId ?? null
  }
  /** A text delta only changes the active assistant and timestamp. Preserve identity of the rest of the UI snapshot. */
  get streamUpdate() {
    const active = this.#active
    const conversation = this.#archive.conversation
    const tail = conversation.turns.at(-1)
    if (!active || this.#phase !== 'streaming' || !tail || tail.id !== active.assistantId) return null
    return {
      runId: active.runId,
      updatedAt: conversation.updatedAt,
      turn: { ...tail, parts: tail.parts.map(part => ({ ...part })) },
    }
  }
  get view() {
    return {
      conversation: {
        ...this.#archive.conversation,
        turns: this.#archive.conversation.turns.map(turn => ({
          ...turn,
          parts: turn.parts.map(part => ({ ...part })),
        })),
      },
      outcomes: this.#archive.outcomes.map(o => ({ ...o, ...(o.usage ? { usage: { ...o.usage } } : {}) })),
      phase: this.#phase,
      error: this.#error ? { ...this.#error } : null,
      activeRunId: this.activeRunId,
      retryAvailable: this.#retry !== null && !this.#active,
      eligibleCalls: this.#eligible.length,
      contexts: [...this.#contexts].map(([assistantTurnId, context]) => ({
        assistantTurnId,
        ...structuredContext(context),
      })),
    }
  }
  get needsCheckpoint(): boolean {
    return this.#dirty
  }
  takeCheckpoint(): StoredConversation | null {
    if (!this.#dirty) return null
    const checkpoint = this.archive()
    this.#dirty = false
    return checkpoint
  }
  archive(): StoredConversation {
    return cloneJson(this.#archive)
  }
  private changed(): void {
    this.#options.changed?.()
  }
  private at(): string {
    return [this.#options.clock(), this.#archive.conversation.updatedAt].sort().at(-1)!
  }
  open(record: unknown): void {
    const next = parseContract(StoredConversationV2Schema, record)
    this.stop()
    this.#archive = next
    this.#includeOtherHistory = false
    this.#dirty = false
    this.releaseContinuity()
    this.#retry = null
    this.#eligible = []
    this.#phase = 'idle'
    this.#error = null
    this.#contexts.clear()
    this.changed()
  }
  private releaseContinuity(): void {
    if (this.#continuation) this.#transport?.release?.(this.#continuation.id)
    this.#continuation = undefined
  }
  setTransport(transport: ConversationTransport | null): void {
    if (transport === this.#transport) return
    this.stop()
    if (transport) {
      parseContract(IdSchema, transport.endpointId)
      if (transport.providerOrigin)
        parseContract(ConversationOutcomeSchema.shape.providerOrigin, transport.providerOrigin)
    }
    this.releaseContinuity()
    this.#transport = transport
    this.#includeOtherHistory = false
    this.#retry = null
    this.#eligible = []
    this.#phase = 'idle'
    this.#error = null
    this.changed()
  }
  setIncludeOtherHistory(include: boolean): void {
    if (include === this.#includeOtherHistory) return
    if (this.#active || this.#eligible.length) throw new Error('run_active')
    this.#includeOtherHistory = include
    this.releaseContinuity()
  }
  private get historyDestination() {
    return this.#includeOtherHistory ? undefined : this.#transport?.providerOrigin
  }
  setInstructions(instructions: string): void {
    if (instructions.length > limits.instructions) throw new Error('history_limit')
    if (this.#active) throw new Error('run_active')
    if (instructions === this.#archive.conversation.instructions) return
    if (this.#eligible.length) this.stop()
    const conversation = { ...this.#archive.conversation, instructions }
    this.assertArchiveSpace(conversation)
    this.#archive.conversation = conversation
    this.#dirty = true
    this.releaseContinuity()
    this.#retry = null
    this.changed()
  }
  rename(title: string): void {
    if (this.#active) throw new Error('run_active')
    const next = conversationTitle(title, 256)
    if (!next) throw new Error('invalid_title')
    const conversation = { ...this.#archive.conversation, title: next }
    this.assertArchiveSpace(conversation)
    this.#archive.conversation = conversation
    this.#dirty = true
    this.changed()
  }
  private assertArchiveSpace(conversation: Conversation, reserve = 0): void {
    if (utf8Bytes(JSON.stringify({ ...this.#archive, conversation })) + reserve > limits.jsonBytes)
      throw new ContextFailure('context_limit')
  }
  private append(role: Turn['role'], parts: ContentPart[], reserve = 0): Turn {
    const conversation = this.#archive.conversation
    const turn: Turn = {
      schemaVersion: 1,
      kind: 'turn',
      id: this.#options.id('turn'),
      conversationId: conversation.id,
      sequence: conversation.turns.length,
      createdAt: this.at(),
      role,
      parts,
    }
    const next = {
      ...conversation,
      updatedAt: turn.createdAt,
      archived: false,
      turns: [...conversation.turns, turn],
    }
    this.assertArchiveSpace(next, reserve)
    this.#archive.conversation = next
    this.#dirty = true
    return turn
  }
  async send(
    text: string,
    tools: ToolDefinition[] = [],
    resolveContext?: ContextResolver,
    guard?: GenerationGuard,
  ): Promise<void> {
    if (!text.trim() || text.length > limits.text) throw new Error('invalid_request')
    if (this.#active || this.#eligible.length) throw new Error('run_active')
    if (!this.#transport) throw new Error('setup_required')
    if (this.#archive.conversation.turns.length > limits.turns - 2) throw new Error('history_limit')
    if (resolveContext || (this.#continuation && this.#transport.canContinue?.(this.#continuation.id) === false)) {
      this.releaseContinuity()
    }
    const request = this.append('user', [{ type: 'text', text }], 2048)
    if (request.sequence === 0) this.#archive.conversation.title = conversationTitle(text)
    const conversation = this.invocationConversation()
    await this.run(
      request.id,
      {
        schemaVersion: 1,
        kind: 'provider_invocation',
        endpointId: this.#transport.endpointId,
        runId: this.#options.id('run'),
        conversation,
        tools,
        parameters: {},
        ...(this.#continuation ? { stateId: this.#continuation.id } : {}),
      },
      resolveContext,
      guard,
    )
  }
  private invocationConversation(): Conversation {
    // A generated title can quote a failed prompt. Keep even user-edited titles local.
    const conversation = { ...this.#archive.conversation, title: '' }
    if (!this.#continuation)
      return readableConversation(
        conversation,
        this.#archive.outcomes,
        conversation.turns.at(-1)?.id,
        this.historyDestination,
      )
    // Append exactly one request to the prefix accepted by the provider. Rebuilding from the archive
    // could reintroduce earlier tool records which were deliberately omitted from that prefix.
    const { prefix, tool } = this.#continuation
    const request = tool ?? conversation.turns.at(-1)
    if (!request || request.id !== conversation.turns.at(-1)?.id || !['user', 'tool'].includes(request.role))
      throw new Error('continuation_unavailable')
    const turns = [...prefix, { ...request, sequence: prefix.length }]
    return { ...conversation, turns, archived: false }
  }
  async retry(): Promise<void> {
    if (this.#active || !this.#retry || this.#retry.transport !== this.#transport) throw new Error('retry_unavailable')
    if (this.#archive.conversation.turns.length >= limits.turns) throw new Error('history_limit')
    const retry = this.#retry
    // Rebuild from the original prefix so sharing can be enabled or revoked between attempts.
    const { turns } = this.#archive.conversation
    const through = turns.findIndex(turn => turn.id === retry.requestId)
    this.releaseContinuity()
    await this.run(
      retry.requestId,
      {
        ...retry.invocation,
        conversation: readableConversation(
          { ...retry.invocation.conversation, turns: turns.slice(0, through + 1) },
          this.#archive.outcomes,
          retry.requestId,
          this.historyDestination,
        ),
        runId: this.#options.id('run'),
        stateId: undefined,
      },
      retry.resolveContext,
    )
  }
  private async run(
    requestId: string,
    input: ProviderInvocation,
    resolveContext?: ContextResolver,
    guard?: GenerationGuard,
  ): Promise<void> {
    // Omit absent fields: undefined is intentionally rejected by the strict JSON contract.
    const { stateId, ...rest } = input
    let invocation: ProviderInvocation = { ...rest, ...(stateId ? { stateId } : {}) }
    const assistant = this.append('assistant', [{ type: 'text', text: '' }], 1024)
    const attempt: Attempt = {
      runId: invocation.runId,
      assistantId: assistant.id,
      requestId,
      invocation,
      transport: this.#transport!,
      cancellation: this.#options.cancellation(),
      stoppedAt: null,
      ...(resolveContext ? { resolveContext } : {}),
      ...(guard ? { guard } : {}),
    }
    this.#active = attempt
    const current = () => this.#active === attempt && !attempt.cancellation.signal.aborted
    this.#retry = null
    this.#error = null
    this.#eligible = []
    this.#phase = 'preparing_context'
    this.updateOutcome(attempt, 'interrupted', '')
    this.changed()
    let context: ResolvedDocumentContext | undefined
    let offeredState: string | undefined
    try {
      await Promise.resolve()
      if (!current()) return
      if (resolveContext) {
        this.releaseContinuity()
        if (!attempt.transport.contextCeiling) throw new ContextFailure('context_unavailable')
        context = await resolveContext({
          conversation: invocation.conversation,
          signal: attempt.cancellation.signal,
          ...contextBudget(invocation.conversation, attempt.transport.contextCeiling),
        })
        if (!current()) return
        attempt.proposalOutput = !!context.proposalOutput
        await context.assertFresh()
        if (!current()) return
        invocation = {
          ...rest,
          conversation: {
            ...invocation.conversation,
            turns: invocation.conversation.turns.map(t =>
              t.id === requestId ? { ...t, parts: [...t.parts, ...contextParts(context!.text)] } : t,
            ),
          },
        }
        if (!context.proposalOutput)
          this.#contexts.set(attempt.assistantId, {
            sources: context.sources,
            missing: context.missing,
            checked: false,
          })
      }
      guard?.beforeModel(invocation)
      const result = new GenerationResult(invocation)
      const streamText = !guard && !context
      // The active assistant is the last turn. Only its empty text and the fixed-width update timestamp change here.
      let textBudget = streamText ? limits.jsonBytes - utf8Bytes(JSON.stringify(this.#archive)) - outcomeReserve : 0
      this.#phase = 'streaming'
      this.changed()
      const continuity: ContinuityPolicy = context ? 'none' : guard ? 'tools' : 'session'
      for await (const event of attempt.transport.stream(invocation, attempt.cancellation.signal, continuity)) {
        if (event.type === 'provider_state') offeredState = event.stateId
        if (!current()) return
        guard?.event(event)
        result.accept(event)
        if (result.usage) attempt.usage = result.usage
        if (streamText && event.type === 'text_delta') {
          // Count each escaped delta once. A split surrogate pair is conservatively charged as two escapes.
          textBudget -= utf8Bytes(JSON.stringify(event.text)) - 2
          if (textBudget < 0) throw new ContextFailure('context_limit')
          const conversation = this.#archive.conversation
          conversation.updatedAt = this.at()
          conversation.turns.at(-1)!.parts = [{ type: 'text', text: result.text }]
          this.#dirty = true
          this.#options.changed?.(true)
        }
      }
      if (!current()) return
      const final = result.finish()
      if (guard?.beforePublish && final.terminal.type === 'completed' && final.terminal.finishReason === 'stop') {
        await guard.beforePublish()
        if (!current()) return
      }
      let projected: { text: string; publish(): void } | undefined
      if (context && final.terminal.type === 'completed' && final.terminal.finishReason === 'stop') {
        const markdown = context.proposalOutput ? undefined : await import('./markdown.ts')
        if (context.proposalOutput) {
          projected = await context.proposalOutput.prepare(result.text, {
            runId: attempt.runId,
            assistantTurnId: attempt.assistantId,
          })
        }
        if (!current()) return
        await context.assertFresh()
        if (!current()) return
        if (markdown) {
          if (!markdown.verifyGroundedMarkdown(result.text, context.sources))
            throw new ContextFailure('grounding_failed')
          this.#contexts.get(attempt.assistantId)!.checked = true
        }
      }
      this.releaseContinuity()
      if (final.terminal.type === 'completed' && final.terminal.finishReason !== 'length') {
        this.replaceParts(
          assistant.id,
          projected
            ? [{ type: 'text', text: projected.text }]
            : final.parts.some(p => p.type === 'tool_call')
              ? final.parts.filter(p => p.type === 'tool_call').map((part, i) => historyCall(part, assistant.id, i))
              : final.parts,
        )
        if (final.stateId && !context && (!guard || final.terminal.finishReason === 'tool_calls')) {
          const turns = invocation.conversation.turns
          this.#continuation = {
            id: final.stateId,
            prefix: [...turns, { ...assistant, sequence: turns.length, parts: final.parts }],
          }
        }
        this.#eligible = final.parts.filter(p => p.type === 'tool_call')
        this.updateOutcome(attempt, this.#eligible.length ? 'tool_requests' : 'completed', '')
        this.#phase = this.#eligible.length ? 'waiting_tools' : 'completed'
        projected?.publish()
      } else {
        const outcome = final.terminal.type === 'completed' ? 'length' : final.terminal.type
        this.finishFailure(attempt, outcome, final.terminal.type === 'failed' ? final.terminal.errorCode : outcome)
      }
    } catch (error) {
      if (this.#active === attempt) {
        const code = safeRuntimeCode(error)
        this.finishFailure(attempt, code === 'cancelled' ? 'cancelled' : 'failed', code)
      }
    } finally {
      if (offeredState && this.#continuation?.id !== offeredState) attempt.transport.release?.(offeredState)
      if (this.#active === attempt) {
        this.#active = null
        this.changed()
      }
      this.#options.settled?.({ runId: attempt.runId, stoppedAt: attempt.stoppedAt, settledAt: this.#options.clock() })
    }
  }
  private replaceParts(id: string, parts: ContentPart[]): void {
    const conversation = this.#archive.conversation
    const next = {
      ...conversation,
      updatedAt: this.at(),
      turns: conversation.turns.map(t => (t.id === id ? { ...t, parts } : t)),
    }
    this.assertArchiveSpace(next, outcomeReserve)
    this.#archive.conversation = next
    this.#dirty = true
  }
  private updateOutcome(attempt: Attempt, outcome: ConversationOutcome['outcome'], code: string): void {
    this.#dirty = true
    this.#archive.outcomes = [
      ...this.#archive.outcomes.filter(o => o.assistantTurnId !== attempt.assistantId),
      {
        assistantTurnId: attempt.assistantId,
        requestTurnId: attempt.requestId,
        correlationId: attempt.runId,
        ...(attempt.transport.providerOrigin
          ? {
              profileId: attempt.transport.endpointId,
              providerOrigin: attempt.transport.providerOrigin,
            }
          : {}),
        ...(attempt.proposalOutput ? { proposal: true } : {}),
        outcome,
        code: code as ConversationOutcome['code'],
        ...(attempt.usage ? { usage: attempt.usage } : {}),
      },
    ]
  }
  private finishFailure(attempt: Attempt, outcome: 'cancelled' | 'failed' | 'refused' | 'length', code: string): void {
    this.releaseContinuity()
    this.#eligible = []
    if (attempt.proposalOutput)
      this.replaceParts(attempt.assistantId, [
        { type: 'text', text: 'Proposal generation did not complete. No document edit was executed.' },
      ])
    this.updateOutcome(attempt, outcome, code)
    const stale = code === 'context_stale' || code === 'proposal_stale'
    if (stale) this.#contexts.delete(attempt.assistantId)
    this.#retry =
      attempt.guard || stale
        ? null
        : {
            requestId: attempt.requestId,
            invocation: attempt.invocation,
            transport: attempt.transport,
            ...(attempt.resolveContext ? { resolveContext: attempt.resolveContext } : {}),
          }
    this.#error = { code, correlationId: attempt.runId }
    this.#phase = outcome === 'length' ? 'failed' : outcome
  }
  stop(): void {
    const attempt = this.#active
    if (attempt) {
      attempt.stoppedAt = this.#options.clock()
      this.#active = null
      attempt.cancellation.abort()
      this.finishFailure(attempt, 'cancelled', 'cancelled')
    } else if (this.#eligible.length || ['waiting_tools', 'waiting_review'].includes(this.#phase)) {
      this.#phase = 'cancelled'
      this.#eligible = []
    } else return
    this.releaseContinuity()
    this.changed()
  }
  /** Host/session/scope invalidation cannot leave a retry or live provider continuity behind. */
  invalidateDocumentContext(): void {
    if (this.#active?.resolveContext) this.stop()
    this.releaseContinuity()
    if (this.#retry?.resolveContext) this.#retry = null
    this.#eligible = []
    this.#contexts.clear()
    this.changed()
  }
  /** Returns data for a separate application policy. No executor or persisted approval exists here. */
  completedCalls(): ToolCall[] {
    return this.#eligible.map(p => ({ ...p }))
  }
  waitForReview(): void {
    this.#phase = 'waiting_review'
    this.changed()
  }
  recordToolResults(parts: Extract<ContentPart, { type: 'tool_result' }>[]): void {
    const ids = this.#eligible.map(p => p.callId)
    if (
      !['waiting_tools', 'waiting_review'].includes(this.#phase) ||
      !ids.length ||
      parts.length !== ids.length ||
      !parts.every(p => ids.includes(p.callId)) ||
      new Set(parts.map(p => p.callId)).size !== ids.length
    )
      throw new Error('invalid_tool_results')
    // Provider call IDs are scoped to a live run. Another task may reuse them.
    const assistantId = this.#archive.conversation.turns.at(-1)!.id
    const summaries = parts.map(part => historyResult(part, assistantId, ids.indexOf(part.callId)))
    const turn = this.append('tool', summaries)
    if (this.#continuation) this.#continuation.tool = { ...turn, parts }
    this.#eligible = []
    this.changed()
  }
  async continueAfterTools(tools: ToolDefinition[], guard?: GenerationGuard): Promise<void> {
    if (
      this.#active ||
      this.#eligible.length ||
      !this.#continuation ||
      !this.#transport ||
      !['waiting_tools', 'waiting_review'].includes(this.#phase) ||
      this.#archive.conversation.turns.at(-1)?.role !== 'tool'
    )
      throw new Error('continuation_unavailable')
    const previous = this.#archive.outcomes.at(-1)!
    await this.run(
      previous.requestTurnId,
      {
        schemaVersion: 1,
        kind: 'provider_invocation',
        endpointId: this.#transport.endpointId,
        runId: this.#options.id('run'),
        conversation: this.invocationConversation(),
        tools,
        parameters: {},
        stateId: this.#continuation.id,
      },
      undefined,
      guard,
    )
  }
}

function contextParts(text: string): ContentPart[] {
  const parts: ContentPart[] = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + limits.text)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
    parts.push({ type: 'text', text: text.slice(start, end) })
    start = end
  }
  return parts
}

function structuredContext(context: {
  sources: ResolvedDocumentContext['sources']
  missing: string[]
  checked: boolean
}) {
  return {
    sources: cloneJson(context.sources),
    missing: [...context.missing],
    checked: context.checked,
  }
}

/** Diagnostics accept fixed codes only; raw messages, URLs, payloads and credentials never escape. */
export function safeRuntimeCode(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
  if (code === 'invalid_contract') return 'invalid_request'
  const parsed = ConversationDiagnosticCodeSchema.safeParse(code)
  return parsed.success && parsed.data ? parsed.data : 'protocol'
}
