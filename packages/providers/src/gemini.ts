import type { Content } from '@google/genai/web'

import { jsonCopy, type Piece, type ProtocolRequest, ProviderFailure, sdkKey } from './shared.ts'

export async function* geminiProtocol(r: ProtocolRequest): AsyncGenerator<Piece> {
  const { GoogleGenAI } = await import('@google/genai/web')
  const p = r.invocation.parameters
  const sdk = new GoogleGenAI({
    apiKey: sdkKey,
    vertexai: false,
    // The configured base already includes the API version used by the gateway.
    apiVersion: '',
    httpOptions: { baseUrl: r.profile.baseUrl, fetch: r.fetcher, retryOptions: { attempts: 1 } },
  })
  const stream = await sdk.models.generateContentStream({
    model: r.profile.model.replace(/^models\//, ''),
    contents: r.history as Content[],
    config: {
      systemInstruction: r.invocation.conversation.instructions,
      store: false,
      automaticContinuation: false,
      abortSignal: r.signal,
      ...(r.invocation.tools.length
        ? {
            tools: [
              {
                functionDeclarations: r.invocation.tools.map(t => ({
                  name: t.name,
                  description: t.description,
                  parametersJsonSchema: t.inputSchema,
                })),
              },
            ],
          }
        : {}),
      ...(p.max_output_tokens === undefined ? {} : { maxOutputTokens: p.max_output_tokens }),
      ...(p.temperature === undefined ? {} : { temperature: p.temperature }),
      ...(p.top_p === undefined ? {} : { topP: p.top_p }),
      ...(p.seed === undefined ? {} : { seed: p.seed }),
      ...(r.invocation.responseSchema
        ? { responseMimeType: 'application/json', responseJsonSchema: r.invocation.responseSchema }
        : {}),
      automaticFunctionCalling: { disable: true },
    },
  })
  let finished = false,
    callCount = 0
  const parts: unknown[] = []
  for await (const chunk of stream) {
    if (chunk.promptFeedback?.blockReason) yield { type: 'refusal' }
    if (chunk.usageMetadata?.promptTokenCount !== undefined && chunk.usageMetadata.candidatesTokenCount !== undefined)
      yield {
        type: 'usage',
        input: chunk.usageMetadata.promptTokenCount,
        output: chunk.usageMetadata.candidatesTokenCount + (chunk.usageMetadata.thoughtsTokenCount ?? 0),
      }
    if ((chunk.candidates?.length ?? 0) > 1) throw new ProviderFailure('unsupported')
    const candidate = chunk.candidates?.[0]
    if (!candidate) continue
    if (candidate.index !== undefined && candidate.index !== 0) throw new ProviderFailure('protocol')
    if (finished && !candidate.content?.parts?.length) continue
    if (finished) throw new ProviderFailure('protocol')
    for (const part of candidate.content?.parts ?? []) {
      parts.push(jsonCopy(part))
      if (part.thought) {
        if (part.text) yield { type: 'reasoning', text: part.text }
        continue
      }
      if (typeof part.text === 'string') yield { type: 'text', text: part.text }
      else if (part.functionCall) {
        const c = part.functionCall
        if (c.partialArgs || c.willContinue || !c.args || !c.name) throw new ProviderFailure('unsupported')
        const key = String(callCount++)
        yield {
          type: 'call',
          key,
          id: c.id ?? `call_${r.invocation.runId}_${key}`,
          ...(c.id ? { nativeId: c.id } : {}),
          name: c.name,
          args: JSON.stringify(c.args),
        }
      } else if (!part.thoughtSignature) throw new ProviderFailure('unsupported')
    }
    if (candidate.finishReason) {
      finished = true
      if (
        ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(
          candidate.finishReason,
        )
      )
        yield { type: 'refusal' }
      else if (!['STOP', 'MAX_TOKENS'].includes(candidate.finishReason))
        throw new ProviderFailure(candidate.finishReason === 'MALFORMED_FUNCTION_CALL' ? 'protocol' : 'unsupported')
      yield {
        type: 'finish',
        reason: candidate.finishReason === 'MAX_TOKENS' ? 'length' : callCount ? 'tool_calls' : 'stop',
      }
    }
  }
  if (!finished) throw new ProviderFailure('protocol')
  yield { type: 'wire', items: [{ role: 'model', parts }] }
}
