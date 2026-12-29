import { type EndpointProfile, EndpointProfileSchema, parseContract } from '@word-gpt-plus/core'

import { RequestDeadline } from '../request-deadline.ts'
import { checkResponseStatus } from '../response-guard.ts'
import { displayMessage, ProviderFailure, validProviderCredential } from '../shared.ts'

/** Explicit GET only. Use exactly the validated generation base, with no ambient cookies or redirects. */
export async function listModels(
  profile: EndpointProfile,
  credential: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string[]> {
  const endpoint = parseContract(EndpointProfileSchema, profile)
  if (!['openai_responses', 'compatible_chat'].includes(endpoint.adapter)) throw new ProviderFailure('forbidden')
  const headers = new Headers({ Accept: 'application/json' })
  if (endpoint.auth === 'bearer') {
    if (!validProviderCredential(credential)) throw new ProviderFailure('auth')
    headers.set('Authorization', 'Bearer ' + credential)
  }
  if (signal.aborted) throw new ProviderFailure('network_unknown')
  const deadline = new RequestDeadline(10000, signal)
  try {
    const response = await deadline.wait(
      fetcher(endpoint.baseUrl.replace(/\/$/, '') + '/models', {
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
    const names = new Set<string>()
    for (const row of rows) {
      const name = EndpointProfileSchema.shape.model.safeParse(typeof row === 'string' ? row : row?.id)
      if (name.success) names.add(name.data)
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
