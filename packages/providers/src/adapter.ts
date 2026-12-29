import {
  type ContinuityPolicy,
  EndpointProfileSchema,
  GenerationConfigSchema,
  JsonObjectTextSchema,
  matchesModelJson,
  parseContract,
  ProviderCallIdSchema,
  ProviderInvocationSchema,
  type RunEvent,
} from '@word-gpt-plus/core'

import { ProviderContinuity } from './continuity.ts'
import { protocol } from './protocols.ts'
import { separateThinking } from './reasoning.ts'
import { RequestDeadline } from './request-deadline.ts'
import { guardProviderResponse } from './response-guard.ts'
import {
  displayMessage,
  isResponses,
  normalizedParts,
  ProviderFailure,
  record,
  rememberCall,
  streamFailure,
  validateTranscript,
} from './shared.ts'

type EventData = RunEvent extends infer E
  ? E extends RunEvent
    ? Omit<E, 'schemaVersion' | 'kind' | 'id' | 'runId' | 'conversationId' | 'sequence' | 'at'>
    : never
  : never
export interface ProviderOptions {
  profile: unknown
  generation: unknown
  fetcher: typeof fetch
  timeoutMs?: number
  clock?: () => number
  sanitize?: (message: string) => string | undefined
}
/** One endpoint/credential-owner session. Its private state must be cleared on logout/reload. */
export class ProductionProvider {
  readonly adapterKind = 'production' as const
  #profile: ReturnType<typeof EndpointProfileSchema.parse>
  #config: ReturnType<typeof GenerationConfigSchema.parse>
  #fetcher: typeof fetch
  #clock: () => number
  #timeoutMs?: number
  #states: ProviderContinuity
  #sanitize: (message: string) => string | undefined
  #active = new Set<AbortController>()
  constructor(options: ProviderOptions) {
    this.#profile = parseContract(EndpointProfileSchema, options.profile)
    this.#config = parseContract(GenerationConfigSchema, options.generation)
    this.#fetcher = options.fetcher
    this.#clock = options.clock ?? Date.now
    this.#states = new ProviderContinuity()
    this.#sanitize = options.sanitize ?? displayMessage
    this.#timeoutMs = options.timeoutMs
    if (this.#timeoutMs !== undefined && (!Number.isFinite(this.#timeoutMs) || this.#timeoutMs <= 0))
      throw new ProviderFailure('invalid_request')
    const c = this.#config.capabilities
    if (isResponses(this.#profile) && c.parameters.includes('seed')) throw new ProviderFailure('unsupported')
    if (this.#profile.adapter === 'anthropic' && c.parameters.some(p => p !== 'max_output_tokens'))
      throw new ProviderFailure('unsupported')
    if (this.#profile.adapter === 'groq' && this.#config.chatInstructionRole !== 'system')
      throw new ProviderFailure('unsupported')
  }
  get profile() {
    return { ...this.#profile }
  }
  get directBrowser() {
    return this.#config.capabilities.directBrowser
  }
  clear(): void {
    for (const active of this.#active) active.abort()
    this.#states.clear()
  }
  canContinue(id: string): boolean {
    return this.#states.available(id)
  }
  release(id: string): void {
    this.#states.release(id)
  }
  async *stream(
    input: unknown,
    signal?: AbortSignal,
    continuity: ContinuityPolicy = 'session',
  ): AsyncGenerator<RunEvent> {
    // Unknown versions/fields fail before dispatch; callers must not turn validation into empty success.
    const invocation = parseContract(ProviderInvocationSchema, input)
    let sequence = 0
    let lastTimestamp = 0
    const event = (data: EventData): RunEvent =>
      ({
        schemaVersion: 1,
        kind: 'run_event',
        id: `event_${sequence}`,
        runId: invocation.runId,
        conversationId: invocation.conversation.id,
        sequence: sequence++,
        at: new Date((lastTimestamp = Math.max(lastTimestamp, this.#clock()))).toISOString(),
        ...data,
      }) as RunEvent
    yield event({ type: 'started' })
    const deadline = new RequestDeadline(this.#timeoutMs, signal)
    const { controller: cancel, activity } = deadline
    this.#active.add(cancel)
    let transportError: unknown
    let newStateId: string | undefined,
      completed = false
    try {
      if (cancel.signal.aborted) {
        yield event({ type: 'cancelled' })
        return
      }
      if (invocation.endpointId !== this.#profile.id) throw new ProviderFailure('forbidden')
      validateTranscript(invocation.conversation)
      const config = this.#config,
        caps = config.capabilities
      if (
        (invocation.tools.length && !caps.tools) ||
        (invocation.responseSchema && !caps.structuredOutput) ||
        (!caps.vision &&
          invocation.conversation.turns.some(turn =>
            turn.parts.some(p => p.type === 'image' || (p.type === 'tool_result' && p.images?.length)),
          ))
      )
        throw new ProviderFailure('unsupported')
      if (
        Object.keys(invocation.parameters).some(p => !caps.parameters.includes(p as (typeof caps.parameters)[number]))
      )
        throw new ProviderFailure('unsupported')
      if (caps.parameters.includes('max_output_tokens')) invocation.parameters.max_output_tokens ??= caps.outputTokens
      const maxOutput = invocation.parameters.max_output_tokens ?? caps.outputTokens
      if (maxOutput > caps.outputTokens) throw new ProviderFailure('invalid_request')
      const { history, nativeCalls } = this.#states.prepare(this.#profile, invocation)
      let dispatched = false
      const fetcher: typeof fetch = async (url, init) => {
        if (dispatched || cancel.signal.aborted)
          throw new ProviderFailure(cancel.signal.aborted ? 'timeout' : 'protocol')
        dispatched = true
        // Retry only while opening the response. Never restart a stream after bytes
        // have reached the SDK or replay a Word action.
        for (let attempt = 0; ; attempt++) {
          try {
            if (cancel.signal.aborted) throw new ProviderFailure('timeout')
            return await guardProviderResponse(
              await deadline.wait(this.#fetcher(url, { ...init, signal: cancel.signal })),
              this.#profile.protocol,
              activity,
              cancel.signal,
            )
          } catch (error) {
            const failure = error instanceof ProviderFailure ? error : new ProviderFailure('network')
            const transient = failure.status
              ? [429, 502, 503, 504].includes(failure.status) && failure.code !== 'quota'
              : failure.code === 'network' || failure.code === 'network_unknown'
            if (!transient || attempt === 2 || cancel.signal.aborted) {
              transportError = failure
              throw failure
            }
            await deadline.backoff(300 * 2 ** attempt)
          }
        }
      }
      const pending = new Map<string, { id: string; name: string; args: string; emitted: number; nativeId?: string }>()
      const ids = new Set<string>()
      let text = '',
        refusal = false,
        finish: 'stop' | 'tool_calls' | 'length' | undefined,
        output: unknown[] = []
      for await (const piece of deadline.read(
        separateThinking(
          protocol({
            profile: this.#profile,
            config,
            invocation,
            history,
            fetcher,
            signal: cancel.signal,
          }),
        ),
      )) {
        if (cancel.signal.aborted) throw new ProviderFailure('timeout')
        if (piece.type === 'text') {
          if (finish || typeof piece.text !== 'string') throw new ProviderFailure('protocol')
          text += piece.text
          if (piece.text) yield event({ type: 'text_delta', text: piece.text })
        } else if (piece.type === 'reasoning') {
          if (piece.text) yield event({ type: 'reasoning_delta', text: piece.text })
        } else if (piece.type === 'call') {
          if (!caps.tools || !invocation.tools.length || finish) throw new ProviderFailure('unsupported')
          const call = pending.get(piece.key) ?? { id: '', name: '', args: '', emitted: 0 }
          if (piece.id) {
            parseContract(ProviderCallIdSchema, piece.id)
            if ((call.id && call.id !== piece.id) || (!call.id && ids.has(piece.id)))
              throw new ProviderFailure('protocol')
            call.id = piece.id
            ids.add(piece.id)
          }
          if (piece.nativeId) call.nativeId = piece.nativeId
          call.name += piece.name ?? ''
          call.args += piece.args ?? ''
          pending.set(piece.key, call)
          if (call.id && call.emitted < call.args.length) {
            yield event({ type: 'tool_call_delta', callId: call.id, argumentsDelta: call.args.slice(call.emitted) })
            call.emitted = call.args.length
          }
        } else if (piece.type === 'usage') {
          if (caps.usage) yield event({ type: 'usage', inputTokens: piece.input, outputTokens: piece.output })
        } else if (piece.type === 'refusal') refusal = true
        else if (piece.type === 'wire') output = piece.items
        else {
          if (finish) throw new ProviderFailure('protocol')
          finish = piece.reason
        }
      }
      if (refusal) {
        yield event({ type: 'refused', reason: 'safety' })
        return
      }
      if (!finish) throw new ProviderFailure('protocol')
      if (finish !== 'length') {
        const hasCalls = pending.size > 0
        if ((!text && !hasCalls) || hasCalls !== (finish === 'tool_calls')) throw new ProviderFailure('protocol')
        const calls: { id: string; name: string; args: string }[] = []
        for (const call of pending.values()) {
          if (!call.id) throw new ProviderFailure('protocol')
          // Leave field validation to the tool so a bad argument doesn't discard the rest of the batch.
          if (!invocation.tools.some(t => t.name === call.name) || !JsonObjectTextSchema.safeParse(call.args).success)
            throw new ProviderFailure('protocol')
          rememberCall(nativeCalls, call.id, { name: call.name, ...(call.nativeId ? { nativeId: call.nativeId } : {}) })
          calls.push({ id: call.id, name: call.name, args: call.args })
          yield event({
            type: 'tool_call_delta',
            callId: call.id,
            name: call.name,
            argumentsDelta: call.args.slice(call.emitted),
          })
        }
        if (invocation.responseSchema) {
          if (!matchesModelJson(text, invocation.responseSchema)) throw new ProviderFailure('protocol')
          yield event({ type: 'structured_output', json: text })
        }
        if (continuity === 'session' || (continuity === 'tools' && hasCalls)) {
          newStateId = this.#states.remember(invocation, history, output, normalizedParts(text, calls), nativeCalls)
          if (newStateId) yield event({ type: 'provider_state', stateId: newStateId })
        }
      }
      if (cancel.signal.aborted) throw new ProviderFailure('timeout')
      completed = true
      yield event({ type: 'completed', finishReason: finish })
    } catch (error) {
      if (cancel.signal.aborted)
        yield event(!deadline.timedOut ? { type: 'cancelled' } : { type: 'failed', errorCode: 'timeout' })
      else {
        const cause = transportError ?? error
        let failure: ProviderFailure
        if (cause instanceof ProviderFailure) failure = cause
        else {
          const e = typeof cause === 'object' && cause ? record(cause) : {}
          const status = e.status ?? e.status_code
          const upstream = e.error && typeof e.error === 'object' && !Array.isArray(e.error) ? record(e.error) : {}
          failure = new ProviderFailure(
            streamFailure(upstream.code ?? e.code),
            typeof status === 'number' && status >= 100 && status <= 599 ? status : undefined,
            upstream.message,
          )
        }
        const message = failure.detail && this.#sanitize(failure.detail)
        yield event({
          type: 'failed',
          errorCode: failure.code,
          ...(failure.status ? { status: failure.status } : {}),
          ...(message ? { message } : {}),
        })
      }
    } finally {
      deadline.dispose()
      this.#active.delete(cancel)
      if (!completed && newStateId) this.#states.release(newStateId)
    }
  }
}
