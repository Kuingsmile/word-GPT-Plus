import type Anthropic from '@anthropic-ai/sdk'

import { type Piece, type ProtocolRequest, ProviderFailure, record, sdkKey } from './shared.ts'

const deltaBlockTypes = {
  text_delta: 'text',
  citations_delta: 'text',
  input_json_delta: 'tool_use',
  thinking_delta: 'thinking',
  signature_delta: 'thinking',
} as const

function finish(reason: Anthropic.StopReason | null): Piece {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return { type: 'finish', reason: 'stop' }
    case 'tool_use':
      return { type: 'finish', reason: 'tool_calls' }
    case 'max_tokens':
      return { type: 'finish', reason: 'length' }
    case 'refusal':
      return { type: 'refusal' }
    case 'model_context_window_exceeded':
      throw new ProviderFailure('context_limit')
    default:
      throw new ProviderFailure(reason ? 'unsupported' : 'protocol')
  }
}

export async function* anthropicProtocol(r: ProtocolRequest): AsyncGenerator<Piece> {
  const { default: Claude } = await import('@anthropic-ai/sdk')
  // The SDK appends /v1/messages, even when the configured base already includes /v1.
  const base = new URL(r.profile.baseUrl)
  base.pathname = base.pathname.replace(/\/v1\/?$/, '')
  const client = new Claude({
    apiKey: sdkKey,
    baseURL: base.href,
    fetch: r.fetcher,
    maxRetries: 0,
    dangerouslyAllowBrowser: true,
    logLevel: 'off',
  })
  const { conversation, parameters, responseSchema, tools } = r.invocation
  const stream = client.messages.stream(
    {
      model: r.profile.model,
      messages: r.history as Anthropic.MessageParam[],
      max_tokens: parameters.max_output_tokens ?? r.config.capabilities.outputTokens,
      ...(conversation.instructions
        ? { system: [{ type: 'text', text: conversation.instructions, cache_control: { type: 'ephemeral' } }] }
        : {}),
      ...(tools.length
        ? {
            tools: tools.map(t => ({
              name: t.name,
              description: t.description,
              input_schema: { ...t.inputSchema, type: 'object' as const },
            })),
          }
        : {}),
      ...(responseSchema ? { output_config: { format: { type: 'json_schema', schema: { ...responseSchema } } } } : {}),
    },
    { signal: r.signal },
  )
  let phase: 'start' | 'content' | 'ending' | 'done' = 'start'
  let index = 0
  let block: Anthropic.ContentBlock | undefined
  let hasInputDelta = false
  try {
    for await (const event of stream) {
      if (
        phase === 'done' ||
        (phase === 'start' && event.type !== 'message_start') ||
        ('index' in event && (phase !== 'content' || event.index !== index))
      )
        throw new ProviderFailure('protocol')
      switch (event.type) {
        case 'message_start':
          if (phase !== 'start' || event.message.role !== 'assistant') throw new ProviderFailure('protocol')
          phase = 'content'
          break
        case 'content_block_start':
          if (block) throw new ProviderFailure('protocol')
          block = event.content_block
          if (block.type === 'text') {
            if (block.text) yield { type: 'text', text: block.text }
          } else if (block.type === 'tool_use') {
            record(block.input)
            hasInputDelta = false
            yield { type: 'call', key: String(index), id: block.id, name: block.name }
          } else if (block.type === 'thinking') {
            if (block.thinking) yield { type: 'reasoning', text: block.thinking }
          } else if (block.type !== 'redacted_thinking') throw new ProviderFailure('unsupported')
          break
        case 'content_block_delta': {
          const delta = event.delta
          if (!block || deltaBlockTypes[delta.type] !== block.type) throw new ProviderFailure('protocol')
          if (delta.type === 'text_delta') yield { type: 'text', text: delta.text }
          if (delta.type === 'thinking_delta') yield { type: 'reasoning', text: delta.thinking }
          if (delta.type === 'input_json_delta' && delta.partial_json) {
            hasInputDelta = true
            yield { type: 'call', key: String(index), args: delta.partial_json }
          }
          break
        }
        case 'content_block_stop':
          if (!block) throw new ProviderFailure('protocol')
          // Claude can finish a no-argument call without sending any JSON deltas.
          if (block.type === 'tool_use' && !hasInputDelta)
            yield { type: 'call', key: String(index), args: JSON.stringify(block.input) }
          block = undefined
          index++
          break
        case 'message_delta':
          if (block) throw new ProviderFailure('protocol')
          phase = 'ending'
          break
        case 'message_stop':
          if (phase !== 'ending') throw new ProviderFailure('protocol')
          phase = 'done'
          break
        default:
          throw new ProviderFailure('unsupported')
      }
    }
    const message = await stream.finalMessage()
    if (phase !== 'done' || message.content.length !== index) throw new ProviderFailure('protocol')
    const usage = message.usage
    yield {
      type: 'usage',
      input: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      output: usage.output_tokens,
    }
    yield finish(message.stop_reason)
    // Replay the SDK's ordered native blocks, including any signed thinking, only inside provider continuity.
    yield { type: 'wire', items: [{ role: 'assistant', content: message.content }] }
  } catch (error) {
    if (error instanceof Claude.APIError) {
      const code =
        error.type === 'rate_limit_error'
          ? 'rate_limited'
          : error.type === 'billing_error'
            ? 'quota'
            : error.type === 'overloaded_error' || error.type === 'api_error'
              ? 'network'
              : 'protocol'
      throw new ProviderFailure(code, error.status, error.error?.error.message)
    }
    throw error
  }
}
