import type {
  ChatCompletionChunk as GroqChunk,
  ChatCompletionCreateParamsStreaming as GroqStreamingParams,
} from 'groq-sdk/resources/chat/completions'
import type OpenAI from 'openai'

import { model, openAIClient } from './openai-client.ts'
import { type Piece, type ProtocolRequest, ProviderFailure, record, sdkKey, toolFunctions } from './shared.ts'

function chatBody(r: ProtocolRequest) {
  const p = r.invocation.parameters
  return {
    model: model(r),
    messages: [
      { role: r.config.chatInstructionRole, content: r.invocation.conversation.instructions },
      ...r.history,
    ] as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    stream: true as const,
    ...(r.invocation.tools.length ? { tools: toolFunctions(r.invocation.tools) } : {}),
    ...(p.temperature === undefined ? {} : { temperature: p.temperature }),
    ...(p.top_p === undefined ? {} : { top_p: p.top_p }),
    ...(p.seed === undefined ? {} : { seed: p.seed }),
    ...(p.max_output_tokens === undefined
      ? {}
      : { [r.profile.adapter === 'groq' ? 'max_completion_tokens' : r.config.chatMaxTokens]: p.max_output_tokens }),
    ...(r.config.chatUsage && r.profile.adapter !== 'groq' ? { stream_options: { include_usage: true } } : {}),
    ...(r.config.chatStorage === 'store_false' ? { store: false } : {}),
    ...(r.invocation.responseSchema
      ? {
          response_format: {
            type: 'json_schema' as const,
            json_schema: { name: 'result', strict: false, schema: { ...r.invocation.responseSchema } },
          },
        }
      : {}),
  }
}
export async function* chatProtocol(r: ProtocolRequest): AsyncGenerator<Piece> {
  let stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk | GroqChunk>
  if (r.profile.adapter === 'groq') {
    const { default: Groq } = await import('groq-sdk')
    stream = await new Groq({
      apiKey: sdkKey,
      baseURL: new URL(r.profile.baseUrl).origin,
      fetch: r.fetcher,
      maxRetries: 0,
      timeout: 300_000,
      dangerouslyAllowBrowser: true,
      logLevel: 'off',
    }).chat.completions.create(chatBody(r) as GroqStreamingParams, { signal: r.signal })
  } else {
    const sdk = await openAIClient(r)
    stream = await sdk.chat.completions.create(chatBody(r), { signal: r.signal })
  }
  let finished = false,
    text = '',
    reasoning = ''
  const calls = new Map<number, { id: string; name: string; arguments: string }>()
  for await (const chunk of stream) {
    const raw = record(chunk)
    if (raw.error) throw new ProviderFailure('protocol')
    const usage = raw.usage ?? (raw.x_groq ? record(raw.x_groq).usage : undefined)
    if (usage) {
      const u = record(usage)
      if (typeof u.prompt_tokens !== 'number' || typeof u.completion_tokens !== 'number')
        throw new ProviderFailure('protocol')
      yield { type: 'usage', input: u.prompt_tokens, output: u.completion_tokens }
    }
    if (chunk.choices.length > 1) throw new ProviderFailure('unsupported')
    const choice = chunk.choices[0]
    if (!choice) continue
    if (choice.index !== 0) throw new ProviderFailure('protocol')
    const delta = choice.delta
    if (finished && (delta.content || delta.tool_calls?.length || choice.finish_reason))
      throw new ProviderFailure('protocol')
    const content: unknown = delta.content
    if (typeof content === 'string') {
      if (content) {
        text += content
        yield { type: 'text', text: content }
      }
    } else if (content !== null && content !== undefined) {
      if (!Array.isArray(content)) throw new ProviderFailure('unsupported')
      for (const part of content) {
        const p = record(part)
        if (p.type !== 'text' || typeof p.text !== 'string') throw new ProviderFailure('unsupported')
        text += p.text
        yield { type: 'text', text: p.text }
      }
    }
    const extra = record(delta)
    if (extra.refusal) yield { type: 'refusal' }
    if (typeof extra.reasoning_content === 'string') reasoning += extra.reasoning_content
    for (const call of delta.tool_calls ?? []) {
      if (call.type && call.type !== 'function') throw new ProviderFailure('unsupported')
      if (!Number.isSafeInteger(call.index) || call.index < 0 || call.index >= 32) throw new ProviderFailure('protocol')
      const previous = calls.get(call.index) ?? { id: '', name: '', arguments: '' }
      if (previous.id && call.id && previous.id !== call.id) throw new ProviderFailure('protocol')
      previous.id ||= call.id ?? ''
      previous.name += call.function?.name ?? ''
      previous.arguments += call.function?.arguments ?? ''
      calls.set(call.index, previous)
      yield {
        type: 'call',
        key: String(call.index),
        ...(call.id ? { id: call.id, nativeId: call.id } : {}),
        name: call.function?.name ?? '',
        args: call.function?.arguments ?? '',
      }
    }
    if (choice.finish_reason) {
      finished = true
      if (choice.finish_reason === 'content_filter') yield { type: 'refusal' }
      else if (!['stop', 'tool_calls', 'length'].includes(choice.finish_reason))
        throw new ProviderFailure('unsupported')
      yield {
        type: 'finish',
        reason:
          choice.finish_reason === 'content_filter'
            ? 'stop'
            : (choice.finish_reason as 'stop' | 'tool_calls' | 'length'),
      }
    }
  }
  if (!finished) throw new ProviderFailure('protocol')
  yield {
    type: 'wire',
    items: [
      {
        role: 'assistant',
        content: text || null,
        ...(reasoning ? { reasoning_content: reasoning } : {}),
        ...(calls.size
          ? {
              tool_calls: [...calls.values()].map(c => ({
                type: 'function',
                id: c.id,
                function: { name: c.name, arguments: c.arguments },
              })),
            }
          : {}),
      },
    ],
  }
}
