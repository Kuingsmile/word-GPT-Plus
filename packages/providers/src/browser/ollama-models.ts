import { EndpointProfileSchema, measureJson } from '@word-gpt-plus/core'

import { RequestDeadline } from '../request-deadline.ts'
import { ProviderFailure, record } from '../shared.ts'

/** Listing is an explicit local-only read, independent of generation. Never forward a key, cookies or a document. */
export function localOllamaOrigin(endpoint: string): string | null {
  const match = /^(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?)(?:\/api)?\/?$/.exec(endpoint)
  if (!match) return null
  try {
    return new URL(match[1]!).origin
  } catch {
    return null
  }
}
export async function listOllamaModels(
  endpoint: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string[]> {
  const origin = localOllamaOrigin(endpoint)
  if (!origin) throw new ProviderFailure('forbidden')
  if (signal.aborted) throw new ProviderFailure('network_unknown')
  const deadline = new RequestDeadline(8000, signal)
  try {
    const response = await deadline.wait(
      fetcher(origin + '/api/tags', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: deadline.controller.signal,
      }),
    )
    if (
      !response.ok ||
      response.redirected ||
      !response.body ||
      !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
    ) {
      void response.body?.cancel().catch(() => undefined)
      throw new ProviderFailure('protocol')
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let total = 0,
      text = ''
    try {
      while (true) {
        const chunk = await deadline.wait(reader.read())
        if (chunk.done) break
        total += chunk.value.byteLength
        if (total > 524288) throw new ProviderFailure('protocol')
        text += decoder.decode(chunk.value, { stream: true })
      }
      text += decoder.decode()
    } finally {
      void reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
    const payload: unknown = JSON.parse(text)
    measureJson(payload)
    const models: unknown = record(payload).models
    if (!Array.isArray(models)) throw new ProviderFailure('protocol')
    const names = new Set<string>()
    for (const model of models) {
      const row = record(model)
      const value = EndpointProfileSchema.shape.model.safeParse(row.model ?? row.name)
      if (value.success) names.add(value.data)
      if (names.size >= 128) break
    }
    return [...names].sort()
  } catch (error) {
    if (error instanceof ProviderFailure) throw error
    throw new ProviderFailure('network_unknown')
  } finally {
    deadline.dispose()
  }
}
