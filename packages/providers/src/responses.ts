import type OpenAI from 'openai'

import { model, openAIClient } from './openai-client.ts'
import { canonicalJson, jsonCopy, type Piece, type ProtocolRequest, ProviderFailure, streamFailure } from './shared.ts'

export async function* responsesProtocol(r: ProtocolRequest): AsyncGenerator<Piece> {
  const p = r.invocation.parameters
  const sdk = await openAIClient(r)
  const stream = await sdk.responses.create(
    {
      model: model(r),
      input: r.history as OpenAI.Responses.ResponseInput,
      instructions: r.invocation.conversation.instructions,
      stream: true,
      store: false,
      include: ['reasoning.encrypted_content'],
      ...(r.invocation.tools.length
        ? {
            tools: r.invocation.tools.map(t => ({
              type: 'function' as const,
              name: t.name,
              description: t.description,
              parameters: { ...t.inputSchema },
              strict: false,
            })),
          }
        : {}),
      ...(p.max_output_tokens === undefined ? {} : { max_output_tokens: p.max_output_tokens }),
      ...(p.temperature === undefined ? {} : { temperature: p.temperature }),
      ...(p.top_p === undefined ? {} : { top_p: p.top_p }),
      ...(r.invocation.responseSchema
        ? {
            text: {
              format: {
                type: 'json_schema',
                name: 'result',
                schema: { ...r.invocation.responseSchema },
                strict: false,
              },
            },
          }
        : {}),
    },
    { signal: r.signal },
  )
  let finished = false
  const items = new Map<number, unknown>(),
    rawItems = new Map<number, unknown>(),
    addedItems = new Map<number, OpenAI.Responses.ResponseOutputItem>(),
    argumentsByIndex = new Map<number, string>(),
    texts = new Map<string, string>()
  for await (const e of stream) {
    if (finished) throw new ProviderFailure('protocol')
    switch (e.type) {
      case 'response.reasoning_summary_text.delta':
        yield { type: 'reasoning', text: e.delta }
        break
      case 'response.output_text.delta': {
        const key = `${e.output_index}:${e.content_index}`
        texts.set(key, (texts.get(key) ?? '') + e.delta)
        yield { type: 'text', text: e.delta }
        break
      }
      case 'response.output_item.added':
        if (items.has(e.output_index) || !Number.isSafeInteger(e.output_index) || e.output_index < 0)
          throw new ProviderFailure('protocol')
        items.set(e.output_index, null)
        addedItems.set(e.output_index, e.item)
        if (e.item.type === 'function_call') {
          argumentsByIndex.set(e.output_index, e.item.arguments)
          yield {
            type: 'call',
            key: String(e.output_index),
            id: e.item.call_id,
            nativeId: e.item.call_id,
            name: e.item.name,
            args: e.item.arguments,
          }
        } else if (!['message', 'reasoning'].includes(e.item.type)) throw new ProviderFailure('unsupported')
        break
      case 'response.function_call_arguments.delta':
        if (!argumentsByIndex.has(e.output_index)) throw new ProviderFailure('protocol')
        argumentsByIndex.set(e.output_index, argumentsByIndex.get(e.output_index)! + e.delta)
        yield { type: 'call', key: String(e.output_index), args: e.delta }
        break
      case 'response.output_item.done':
        if (!items.has(e.output_index) || items.get(e.output_index) !== null) throw new ProviderFailure('protocol')
        {
          const added = addedItems.get(e.output_index)!
          if (
            added.type !== e.item.type ||
            added.id !== e.item.id ||
            (added.type === 'function_call' &&
              e.item.type === 'function_call' &&
              (added.call_id !== e.item.call_id || added.name !== e.item.name))
          )
            throw new ProviderFailure('protocol')
          rawItems.set(e.output_index, jsonCopy(e.item))
        }
        if (e.item.type === 'function_call') {
          if (argumentsByIndex.get(e.output_index) !== e.item.arguments) throw new ProviderFailure('protocol')
        } else if (e.item.type === 'message') {
          for (const [index, part] of e.item.content.entries()) {
            if (part.type === 'refusal') yield { type: 'refusal' }
            else if (part.type === 'output_text') {
              const prior = texts.get(`${e.output_index}:${index}`)
              if (prior === undefined) yield { type: 'text', text: part.text }
              else if (prior !== part.text) throw new ProviderFailure('protocol')
            } else throw new ProviderFailure('unsupported')
          }
        } else if (e.item.type !== 'reasoning') throw new ProviderFailure('unsupported')
        // Keep only encrypted continuity in the next request. Displayed summaries are transient.
        items.set(
          e.output_index,
          e.item.type === 'reasoning'
            ? {
                type: 'reasoning',
                id: e.item.id,
                summary: [],
                ...(e.item.encrypted_content ? { encrypted_content: e.item.encrypted_content } : {}),
              }
            : jsonCopy(e.item),
        )
        break
      case 'response.refusal.delta':
        yield { type: 'refusal' }
        break
      case 'response.failed':
        throw new ProviderFailure(streamFailure(e.response.error?.code), undefined, e.response.error?.message)
      case 'error':
        throw new ProviderFailure(streamFailure(e.code), undefined, e.message)
      case 'response.completed':
      case 'response.incomplete':
        if ([...items.values()].some(i => i === null)) throw new ProviderFailure('protocol')
        if (
          canonicalJson(e.response.output) !==
          canonicalJson([...rawItems.entries()].sort(([a], [b]) => a - b).map(([, item]) => item))
        )
          throw new ProviderFailure('protocol')
        if (e.response.usage)
          yield { type: 'usage', input: e.response.usage.input_tokens, output: e.response.usage.output_tokens }
        if (e.type === 'response.incomplete' && e.response.incomplete_details?.reason !== 'max_output_tokens')
          yield { type: 'refusal' }
        yield {
          type: 'finish',
          reason: e.type === 'response.incomplete' ? 'length' : argumentsByIndex.size ? 'tool_calls' : 'stop',
        }
        finished = true
        break
      default:
        if (
          ![
            'response.created',
            'response.in_progress',
            'response.content_part.added',
            'response.content_part.done',
            'response.output_text.done',
            'response.output_text.annotation.added',
            'response.function_call_arguments.done',
            'response.refusal.done',
          ].includes(e.type) &&
          !e.type.startsWith('response.reasoning')
        )
          throw new ProviderFailure('unsupported')
    }
  }
  if (!finished) throw new ProviderFailure('protocol')
  yield { type: 'wire', items: [...items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item) }
}
