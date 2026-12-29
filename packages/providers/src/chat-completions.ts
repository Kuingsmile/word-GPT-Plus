import type {
  ChatCompletionChunk as GroqChunk,
  ChatCompletionCreateParamsStreaming as GroqStreamingParams,
} from 'groq-sdk/resources/chat/completions'
import type OpenAI from 'openai'

import { model, openAIClient } from './openai-client.ts'
import {
  type Piece,
  type ProtocolRequest,
  ProviderFailure,
  record,
  sdkKey,
  streamFailure,
  toolFunctions,
} from './shared.ts'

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
      baseURL: r.profile.baseUrl,
      fetch: r.fetcher,
      maxRetries: 0,
      dangerouslyAllowBrowser: true,
      logLevel: 'off',
    }).chat.completions.create(chatBody(r) as GroqStreamingParams, {
      // Groq's default SDK path includes /openai/v1, already part of the preset base URL.
      path: '/chat/completions',
      signal: r.signal,
    })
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
    if (raw.error) {
      const error = record(raw.error)
      throw new ProviderFailure(streamFailure(error.code), undefined, error.message)
    }
    const usage = raw.usage ?? (raw.x_groq ? record(raw.x_groq).usage : undefined)
    if (usage) {
      const u = record(usage)
      if (
        typeof u.prompt_tokens === 'number' &&
        typeof u.completion_tokens === 'number' &&
        Number.isSafeInteger(u.prompt_tokens) &&
        Number.isSafeInteger(u.completion_tokens) &&
        u.prompt_tokens >= 0 &&
        u.completion_tokens >= 0
      )
        yield { type: 'usage', input: u.prompt_tokens, output: u.completion_tokens }
    }
    if (!chunk.choices?.length) continue
    if (chunk.choices.length > 1) throw new ProviderFailure('unsupported')
    const choice = chunk.choices[0]
    if (!choice) continue
    if (choice.index !== undefined && choice.index !== 0) throw new ProviderFailure('protocol')
    const delta = choice.delta ?? (choice as { message?: typeof choice.delta }).message ?? {}
    if (finished) {
      if (delta.content || delta.tool_calls?.length || record(delta).refusal) throw new ProviderFailure('protocol')
      continue
    }
    const extra = record(delta)
    if (extra.refusal) yield { type: 'refusal' }
    const thinking = extra.reasoning_content ?? extra.reasoning
    if (typeof thinking === 'string' && thinking) {
      reasoning += thinking
      yield { type: 'reasoning', text: thinking }
    }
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
    for (const [position, call] of (delta.tool_calls ?? []).entries()) {
      if (call.type && call.type !== 'function') throw new ProviderFailure('unsupported')
      const index = call.index ?? position
      if (!Number.isSafeInteger(index) || index < 0) throw new ProviderFailure('protocol')
      const previous = calls.get(index) ?? { id: '', name: '', arguments: '' }
      if (previous.id && call.id && previous.id !== call.id) throw new ProviderFailure('protocol')
      previous.id ||= call.id ?? ''
      previous.name += call.function?.name ?? ''
      previous.arguments += call.function?.arguments ?? ''
      calls.set(index, previous)
      yield {
        type: 'call',
        key: String(index),
        ...(call.id ? { id: call.id, nativeId: call.id } : {}),
        name: call.function?.name ?? '',
        args: call.function?.arguments ?? '',
      }
    }
    if (choice.finish_reason) {
      finished = true
      const reason = String(choice.finish_reason).toLowerCase()
      if (['content_filter', 'safety', 'refusal', 'blocked'].includes(reason)) yield { type: 'refusal' }
      if (['error', 'failed', 'cancelled', 'abort'].includes(reason)) throw new ProviderFailure('protocol')
      yield {
        type: 'finish',
        reason: ['length', 'max_tokens', 'max_output_tokens', 'limit'].includes(reason)
          ? 'length'
          : calls.size || reason === 'tool_calls'
            ? 'tool_calls'
            : 'stop',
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
