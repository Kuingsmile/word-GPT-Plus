import {
  type ContentPart,
  type Conversation,
  type EndpointProfile,
  type GenerationConfig,
  type ProviderInvocation,
  type RunEvent,
  type ToolDefinition,
  type Turn,
} from '@word-gpt-plus/core'

/** SDKs only receive a sentinel key. The injected transport owns real auth and dispatch authority. */
export const sdkKey = 'transport-owned-credential'

export function validProviderCredential(credential: string): boolean {
  return credential.length <= 16384 && /^[\x21-\x7e]+$/.test(credential)
}

export type ProviderErrorCode = Extract<RunEvent, { type: 'failed' }>['errorCode']
export class ProviderFailure extends Error {
  readonly code: ProviderErrorCode
  readonly status?: number
  readonly detail?: string
  constructor(code: ProviderErrorCode, status?: number, detail?: unknown) {
    super(code)
    this.code = code
    this.status = status
    if (typeof detail === 'string') this.detail = detail
  }
}

// Only a bounded, plain-text upstream message is eligible for display. Never return
// a raw SDK error, a stack, request headers, a complete response body or the user's key.
export function displayMessage(detail: string | undefined, credential?: string) {
  if (!detail) return
  return (credential ? detail.replaceAll(credential, '[redacted]') : detail)
    .replace(/\b(?:Bearer\s+|sk-|AIza)[\w.+/=-]+/gi, '[redacted]')
    .replace(/([?&](?:api[_-]?key|key|token)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1024)
}
export function streamFailure(code: unknown): ProviderErrorCode {
  return ['insufficient_quota', 'billing_hard_limit_reached'].includes(String(code))
    ? 'quota'
    : code === 'rate_limit_exceeded'
      ? 'rate_limited'
      : code === 'context_length_exceeded'
        ? 'context_limit'
        : code === 'unsupported_parameter'
          ? 'unsupported'
          : 'protocol'
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderFailure('protocol')
  return value as Record<string, unknown>
}
export const jsonCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
export function canonicalJson(value: unknown): string {
  const sort = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(sort)
      : input && typeof input === 'object'
        ? Object.fromEntries(
            Object.entries(input)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, v]) => [key, sort(v)]),
          )
        : input
  return JSON.stringify(sort(value))
}
export interface NativeCall {
  name: string
  nativeId?: string
}
export type NativeCalls = Record<string, NativeCall>
export const nativeCall = (calls: NativeCalls, id: string): NativeCall | undefined =>
  Object.hasOwn(calls, id) ? calls[id] : undefined
export function rememberCall(calls: NativeCalls, id: string, call: NativeCall): void {
  // Opaque protocol IDs may coincide with Object.prototype names; never use inherited values or a prototype setter.
  Object.defineProperty(calls, id, { value: call, enumerable: true, writable: true, configurable: true })
}
export type Piece =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'call'; key: string; id?: string; name?: string; args?: string; nativeId?: string }
  | { type: 'usage'; input: number; output: number }
  | { type: 'finish'; reason: 'stop' | 'tool_calls' | 'length' }
  | { type: 'refusal' }
  | { type: 'wire'; items: unknown[] }
export interface ProtocolRequest {
  profile: EndpointProfile
  config: GenerationConfig
  invocation: ProviderInvocation
  history: unknown[]
  fetcher: typeof fetch
  signal: AbortSignal
}
export const isResponses = (p: EndpointProfile) => ['responses', 'azure_v1_responses'].includes(p.protocol)

/** Exactly one transcript translation; there is no graph, checkpoint or parallel SDK history. */
export function translateTurns(profile: EndpointProfile, turns: Turn[], calls: NativeCalls = {}): unknown[] {
  const result: unknown[] = []
  const ordered: Turn[] = []
  for (const turn of turns) {
    const previous = ordered.at(-1)
    if (
      (profile.adapter === 'ollama' || profile.adapter === 'anthropic') &&
      previous?.role === 'tool' &&
      turn.role === 'tool'
    )
      previous.parts.push(...turn.parts)
    else ordered.push({ ...turn, parts: [...turn.parts] })
  }
  for (const turn of ordered) {
    const text = turn.parts
      .filter(p => p.type === 'text')
      .map(p => p.text)
      .join('\n\n')
    if (turn.parts.some(p => p.type === 'image_ref' || p.type === 'source_ref'))
      throw new ProviderFailure('unsupported')
    const toolCalls = turn.parts.filter(p => p.type === 'tool_call')
    const toolResults = turn.parts.filter(p => p.type === 'tool_result')
    const images = turn.parts.filter(p => p.type === 'image')
    const urls = images.map(p => 'data:' + p.mediaType + ';base64,' + p.data)
    for (const c of toolCalls)
      if (!nativeCall(calls, c.callId)) rememberCall(calls, c.callId, { name: c.name, nativeId: c.callId })
    if (isResponses(profile)) {
      if (images.length)
        result.push({
          role: turn.role,
          content: [
            ...(text ? [{ type: 'input_text', text }] : []),
            ...urls.map(image_url => ({ type: 'input_image', image_url, detail: 'auto' })),
          ],
        })
      else if (text) result.push({ role: turn.role, content: text })
      for (const c of toolCalls)
        result.push({ type: 'function_call', call_id: c.callId, name: c.name, arguments: c.argumentsJson })
      for (const r of toolResults)
        result.push({
          type: 'function_call_output',
          call_id: r.callId,
          output: JSON.stringify({ outcome: r.outcome, result: JSON.parse(r.resultJson) as unknown }),
        })
    } else if (profile.adapter === 'anthropic') {
      result.push({
        role: turn.role === 'tool' ? 'user' : turn.role,
        content: turn.parts.map(part => {
          switch (part.type) {
            case 'image':
              return { type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.data } }
            case 'text':
              return { type: 'text', text: part.text }
            case 'tool_call':
              return {
                type: 'tool_use',
                id: part.callId,
                name: part.name,
                input: JSON.parse(part.argumentsJson) as unknown,
              }
            case 'tool_result':
              return {
                type: 'tool_result',
                tool_use_id: part.callId,
                content: JSON.stringify({ outcome: part.outcome, result: JSON.parse(part.resultJson) as unknown }),
                is_error: part.outcome !== 'ok',
              }
            default:
              throw new ProviderFailure('unsupported')
          }
        }),
      })
    } else if (profile.adapter === 'gemini') {
      const parts: unknown[] = []
      if (text) parts.push({ text })
      for (const image of images) parts.push({ inlineData: { mimeType: image.mediaType, data: image.data } })
      for (const c of toolCalls)
        parts.push({ functionCall: { id: c.callId, name: c.name, args: JSON.parse(c.argumentsJson) as unknown } })
      for (const r of toolResults) {
        const call = nativeCall(calls, r.callId)
        if (!call) throw new ProviderFailure('invalid_request')
        parts.push({
          functionResponse: {
            ...(call.nativeId ? { id: call.nativeId } : {}),
            name: call.name,
            response: { outcome: r.outcome, result: JSON.parse(r.resultJson) as unknown },
          },
        })
      }
      result.push({ role: turn.role === 'assistant' ? 'model' : 'user', parts })
    } else if (profile.adapter === 'ollama') {
      if (turn.role !== 'tool')
        result.push({
          role: turn.role,
          content: text,
          ...(images.length ? { images: images.map(image => image.data) } : {}),
          ...(toolCalls.length
            ? {
                tool_calls: toolCalls.map((c, index) => ({
                  type: 'function',
                  function: { index, name: c.name, arguments: JSON.parse(c.argumentsJson) as unknown },
                })),
              }
            : {}),
        })
      const order = Object.keys(calls)
      for (const r of [...toolResults].sort((a, b) => order.indexOf(a.callId) - order.indexOf(b.callId))) {
        const call = nativeCall(calls, r.callId)
        if (!call) throw new ProviderFailure('invalid_request')
        result.push({
          role: 'tool',
          tool_name: call.name,
          content: JSON.stringify({ outcome: r.outcome, result: JSON.parse(r.resultJson) as unknown }),
        })
      }
    } else {
      if (turn.role !== 'tool')
        result.push({
          role: turn.role,
          content: images.length
            ? [
                ...(text ? [{ type: 'text', text }] : []),
                ...urls.map(url => ({ type: 'image_url', image_url: { url } })),
              ]
            : text || null,
          ...(toolCalls.length
            ? {
                tool_calls: toolCalls.map(c => ({
                  type: 'function',
                  id: c.callId,
                  function: { name: c.name, arguments: c.argumentsJson },
                })),
              }
            : {}),
        })
      for (const r of toolResults)
        result.push({
          role: 'tool',
          tool_call_id: r.callId,
          content: JSON.stringify({ outcome: r.outcome, result: JSON.parse(r.resultJson) as unknown }),
        })
    }
  }
  return result
}
export const toolFunctions = (tools: ToolDefinition[]) =>
  tools.map(t => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: { ...t.inputSchema } },
  }))
export function normalizedParts(text: string, calls: { id: string; name: string; args: string }[]): ContentPart[] {
  return [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...calls.map(c => ({ type: 'tool_call' as const, callId: c.id, name: c.name, argumentsJson: c.args })),
  ]
}
export function validateTranscript(conversation: Conversation): void {
  const pending = new Set<string>()
  if (conversation.archived || !conversation.turns.length || conversation.turns.at(-1)?.role === 'assistant')
    throw new ProviderFailure('invalid_request')
  for (const turn of conversation.turns) {
    if (pending.size && turn.role !== 'tool') throw new ProviderFailure('invalid_request')
    for (const p of turn.parts) {
      if (p.type === 'tool_call') pending.add(p.callId)
      if (p.type === 'tool_result' && !pending.delete(p.callId)) throw new ProviderFailure('invalid_request')
    }
  }
  if (pending.size) throw new ProviderFailure('invalid_request')
}
