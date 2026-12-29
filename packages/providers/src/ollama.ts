import type { ChatRequest, Message } from 'ollama/browser'

import { guardOllamaResponse } from './ollama-stream.ts'
import { jsonCopy, type Piece, type ProtocolRequest, ProviderFailure, toolFunctions } from './shared.ts'

export async function* ollamaProtocol(r: ProtocolRequest): AsyncGenerator<Piece> {
  const { Ollama } = await import('ollama/browser')
  const p = r.invocation.parameters
  const sdk = new Ollama({
    host: new URL(r.profile.baseUrl).origin,
    fetch: async (url, init) => guardOllamaResponse(await r.fetcher(url, init)),
    proxy: false,
  })
  const onAbort = () => sdk.abort()
  r.signal.addEventListener('abort', onAbort, { once: true })
  try {
    const stream = await sdk.chat({
      model: r.profile.model,
      messages: [{ role: 'system', content: r.invocation.conversation.instructions }, ...r.history] as Message[],
      stream: true,
      ...(r.invocation.tools.length ? { tools: toolFunctions(r.invocation.tools) as ChatRequest['tools'] } : {}),
      ...(r.invocation.responseSchema ? { format: r.invocation.responseSchema } : {}),
      options: {
        num_ctx: r.config.capabilities.contextTokens,
        ...(p.max_output_tokens === undefined ? {} : { num_predict: p.max_output_tokens }),
        ...(p.temperature === undefined ? {} : { temperature: p.temperature }),
        ...(p.top_p === undefined ? {} : { top_p: p.top_p }),
        ...(p.seed === undefined ? {} : { seed: p.seed }),
      },
    })
    let finished = false,
      text = '',
      thinking = '',
      callCount = 0
    const calls: unknown[] = []
    for await (const chunk of stream) {
      if (finished) throw new ProviderFailure('protocol')
      if (chunk.message?.content) {
        text += chunk.message.content
        yield { type: 'text', text: chunk.message.content }
      }
      if (chunk.message?.thinking) {
        thinking += chunk.message.thinking
        yield { type: 'reasoning', text: chunk.message.thinking }
      }
      for (const call of chunk.message?.tool_calls ?? []) {
        const key = String(callCount++)
        calls.push(jsonCopy(call))
        yield {
          type: 'call',
          key,
          id: `call_${r.invocation.runId}_${key}`,
          name: call.function.name,
          args: JSON.stringify(call.function.arguments),
        }
      }
      if (chunk.done) {
        finished = true
        if (chunk.prompt_eval_count !== undefined && chunk.eval_count !== undefined)
          yield { type: 'usage', input: chunk.prompt_eval_count, output: chunk.eval_count }
        if (chunk.done_reason === 'content_filter') yield { type: 'refusal' }
        yield {
          type: 'finish',
          reason: chunk.done_reason === 'length' ? 'length' : calls.length ? 'tool_calls' : 'stop',
        }
      }
    }
    if (!finished) throw new ProviderFailure('protocol')
    yield {
      type: 'wire',
      items: [
        {
          role: 'assistant',
          content: text,
          ...(thinking ? { thinking } : {}),
          ...(calls.length ? { tool_calls: calls } : {}),
        },
      ],
    }
  } finally {
    r.signal.removeEventListener('abort', onAbort)
    sdk.abort()
  }
}
