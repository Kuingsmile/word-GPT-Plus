import { type EndpointProfile, EndpointProfileSchema, parseContract } from '@word-gpt-plus/core'

import { RequestDeadline } from '../request-deadline.ts'
import { checkResponseStatus } from '../response-guard.ts'
import { displayMessage, ProviderFailure } from '../shared.ts'
import { providerHeaders } from './headers.ts'

export function supportsModelDiscovery(adapter: EndpointProfile['adapter']) {
  return ['openai_responses', 'compatible_chat', 'groq', 'anthropic', 'gemini'].includes(adapter)
}

function modelId(row: unknown, gemini: boolean) {
  if (typeof row === 'string') return gemini ? row.replace(/^models\//, '') : row
  if (!row || typeof row !== 'object') return
  if (gemini) {
    const methods = 'supportedGenerationMethods' in row && row.supportedGenerationMethods
    if (Array.isArray(methods) && !methods.includes('generateContent')) return
    if ('name' in row && typeof row.name === 'string') return row.name.replace(/^models\//, '')
  }
  return 'id' in row ? row.id : undefined
}

/** Explicit GET only. Use exactly the validated generation base, with no ambient cookies or redirects. */
export async function listModels(
  profile: EndpointProfile,
  credential: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string[]> {
  const endpoint = parseContract(EndpointProfileSchema, profile)
  if (!supportsModelDiscovery(endpoint.adapter)) throw new ProviderFailure('forbidden')
  const headers = providerHeaders(endpoint, credential, 'application/json')
  const anthropic = endpoint.adapter === 'anthropic'
  const gemini = endpoint.adapter === 'gemini'
  const url = new URL(endpoint.baseUrl.replace(/\/$/, '') + (anthropic ? '/v1/models' : '/models'))
  if (signal.aborted) throw new ProviderFailure('network_unknown')
  const deadline = new RequestDeadline(10000, signal)
  try {
    const names = new Set<string>()
    const seen = new Set<string>()
    while (true) {
      const response = await deadline.wait(
        fetcher(url.href, {
          method: 'GET',
          headers,
          signal: deadline.controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        }),
      )
      await deadline.wait(checkResponseStatus(response, deadline.controller.signal))
      const payload = await deadline.wait(response.json())
      const rows = Array.isArray(payload) ? payload : (payload?.data ?? payload?.models)
      if (!Array.isArray(rows)) throw new ProviderFailure('protocol')
      for (const row of rows) {
        const name = EndpointProfileSchema.shape.model.safeParse(modelId(row, gemini))
        if (name.success) names.add(name.data)
      }
      // Follow only opaque cursors on this validated URL, never a server-supplied destination.
      const cursor = gemini ? payload.nextPageToken : anthropic && payload.has_more ? payload.last_id : undefined
      if (!cursor) break
      if (typeof cursor !== 'string' || seen.has(cursor)) throw new ProviderFailure('protocol')
      seen.add(cursor)
      url.searchParams.set(gemini ? 'pageToken' : 'after_id', cursor)
    }
    return [...names].sort()
  } catch (error) {
    if (error instanceof ProviderFailure)
      throw new ProviderFailure(error.code, error.status, displayMessage(error.detail, credential))
    throw new ProviderFailure(error instanceof SyntaxError ? 'protocol' : 'network_unknown')
  } finally {
    deadline.dispose()
  }
}
