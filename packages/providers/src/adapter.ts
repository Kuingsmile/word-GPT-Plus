import {
  type ContinuityPolicy,
  EndpointProfileSchema,
  GenerationConfigSchema,
  inputUsage,
  limits,
  matchesModelJson,
  parseContract,
  ProviderCallIdSchema,
  ProviderInvocationSchema,
  type RunEvent,
} from '@word-gpt-plus/core'

import { ProviderContinuity } from './continuity.ts'
import { protocol } from './protocols.ts'
import { RequestDeadline } from './request-deadline.ts'
import { guardProviderResponse } from './response-guard.ts'
import { isResponses, normalizedParts, ProviderFailure, record, rememberCall, validateTranscript } from './shared.ts'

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
}
/** One endpoint/credential-owner session. Its private bounded state must be cleared on logout/reload. */
export class ProductionProvider {
  readonly adapterKind = 'production' as const
  #profile: ReturnType<typeof EndpointProfileSchema.parse>
  #config: ReturnType<typeof GenerationConfigSchema.parse>
  #fetcher: typeof fetch
  #clock: () => number
  #timeoutMs: number
  #states: ProviderContinuity
  #active = new Set<AbortController>()
  constructor(options: ProviderOptions) {
    this.#profile = parseContract(EndpointProfileSchema, options.profile)
    this.#config = parseContract(GenerationConfigSchema, options.generation)
    this.#fetcher = options.fetcher
    this.#clock = options.clock ?? Date.now
    this.#states = new ProviderContinuity(this.#clock)
    this.#timeoutMs = options.timeoutMs ?? 90_000
    if (!Number.isFinite(this.#timeoutMs) || this.#timeoutMs < 100 || this.#timeoutMs > 300_000)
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
      if ((invocation.tools.length && !caps.tools) || (invocation.responseSchema && !caps.structuredOutput))
        throw new ProviderFailure('unsupported')
      if (
        Object.keys(invocation.parameters).some(p => !caps.parameters.includes(p as (typeof caps.parameters)[number]))
      )
        throw new ProviderFailure('unsupported')
      if (caps.parameters.includes('max_output_tokens')) invocation.parameters.max_output_tokens ??= caps.outputTokens
      const maxOutput = invocation.parameters.max_output_tokens ?? caps.outputTokens
      if (maxOutput > caps.outputTokens) throw new ProviderFailure('invalid_request')
      const { history, nativeCalls } = this.#states.prepare(this.#profile, invocation)
      const body = JSON.stringify({
        history,
        tools: invocation.tools,
        instructions: invocation.conversation.instructions,
        ...(invocation.responseSchema ? { responseSchema: invocation.responseSchema } : {}),
      })
      if (inputUsage(body, { contextTokens: caps.contextTokens, outputTokens: maxOutput }).remainingTokens < 0)
        throw new ProviderFailure('context_limit')
      let dispatched = false
      const fetcher: typeof fetch = async (url, init) => {
        if (dispatched || cancel.signal.aborted)
          throw new ProviderFailure(cancel.signal.aborted ? 'timeout' : 'protocol')
        dispatched = true
        try {
          return await guardProviderResponse(
            await deadline.wait(this.#fetcher(url, { ...init, signal: cancel.signal })),
            this.#profile.adapter === 'ollama',
            activity,
            cancel.signal,
          )
        } catch (error) {
          transportError = error instanceof ProviderFailure ? error : new ProviderFailure('network')
          throw error
        }
      }
      const pending = new Map<string, { id: string; name: string; args: string; emitted: number; nativeId?: string }>()
      const ids = new Set(
        invocation.conversation.turns.flatMap(t => t.parts.filter(p => p.type === 'tool_call').map(p => p.callId)),
      )
      let text = '',
        refusal = false,
        finish: 'stop' | 'tool_calls' | 'length' | undefined,
        output: unknown[] = []
      for await (const piece of deadline.read(
        protocol({
          profile: this.#profile,
          config,
          invocation,
          history,
          fetcher,
          signal: cancel.signal,
        }),
      )) {
        if (cancel.signal.aborted) throw new ProviderFailure('timeout')
        if (sequence > limits.events - 8) throw new ProviderFailure('protocol')
        if (piece.type === 'text') {
          if (finish || typeof piece.text !== 'string' || text.length + piece.text.length > limits.text)
            throw new ProviderFailure('protocol')
          text += piece.text
          for (let i = 0; i < piece.text.length; i += 4096)
            yield event({ type: 'text_delta', text: piece.text.slice(i, i + 4096) })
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
          if (
            call.name.length > 64 ||
            call.args.length > limits.toolPayload ||
            (pending.size >= 32 && !pending.has(piece.key))
          )
            throw new ProviderFailure('protocol')
          pending.set(piece.key, call)
          if (call.id)
            while (call.emitted < call.args.length) {
              const delta = call.args.slice(call.emitted, call.emitted + 4096)
              call.emitted += delta.length
              yield event({ type: 'tool_call_delta', callId: call.id, argumentsDelta: delta })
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
          const tool = invocation.tools.find(t => t.name === call.name)
          if (!tool || !matchesModelJson(call.args, tool.inputSchema)) throw new ProviderFailure('protocol')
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
        let code: Extract<RunEvent, { type: 'failed' }>['errorCode']
        if (cause instanceof ProviderFailure) code = cause.code
        else {
          const e = typeof cause === 'object' && cause ? record(cause) : {}
          const status = e.status ?? e.status_code
          code =
            status === 401
              ? 'auth'
              : status === 403
                ? 'forbidden'
                : status === 404
                  ? 'unavailable_model'
                  : status === 429
                    ? 'rate_limited'
                    : status === 400 || status === 422
                      ? 'invalid_request'
                      : typeof status === 'number' && status >= 500
                        ? 'network'
                        : 'protocol'
        }
        yield event({ type: 'failed', errorCode: code })
      }
    } finally {
      deadline.dispose()
      this.#active.delete(cancel)
      if (!completed && newStateId) this.#states.release(newStateId)
    }
  }
}
