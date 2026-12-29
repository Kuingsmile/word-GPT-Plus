import type { EndpointProfile } from '@word-gpt-plus/core'

import { ProviderFailure, validProviderCredential } from '../shared.ts'

/** Discovery and inference use the same credential scope and browser opt-in. */
export function providerHeaders(profile: EndpointProfile, credential: string, accept: string) {
  const headers = new Headers({ Accept: accept })
  if (profile.auth === 'none') return headers
  if (!validProviderCredential(credential)) throw new ProviderFailure('auth')
  if (profile.auth === 'bearer') headers.set('Authorization', 'Bearer ' + credential)
  else if (profile.adapter === 'anthropic') {
    headers.set('x-api-key', credential)
    headers.set('anthropic-version', '2026-10-21')
    headers.set('anthropic-dangerous-direct-browser-access', 'true')
  } else headers.set(profile.adapter === 'gemini' ? 'x-goog-api-key' : 'api-key', credential)
  return headers
}
