import { type ContinuityPolicy, generationPath } from '@word-gpt-plus/core'

import { ProductionProvider, type ProviderOptions } from '../adapter.ts'
import { ProviderFailure } from '../shared.ts'

export { ProviderFailure } from '../shared.ts'
export { listOllamaModels, localOllamaOrigin } from './ollama-models.ts'

export interface DirectOptions extends Omit<ProviderOptions, 'fetcher'> {
  credential: string
  fetcher?: typeof fetch
}

export function validProviderCredential(credential: string): boolean {
  return credential.length <= 16384 && /^[\x21-\x7e]+$/.test(credential)
}

export class DirectProvider {
  #credential: string | null
  #engine: ProductionProvider
  constructor(options: DirectOptions) {
    const fetcher = (options.fetcher ?? fetch).bind(globalThis)
    this.#engine = new ProductionProvider({
      ...options,
      fetcher: async (url, init) => {
        if (
          new URL(String(url)).href !== expected ||
          init?.method !== 'POST' ||
          this.#credential === null ||
          typeof init.body !== 'string' ||
          new TextEncoder().encode(init.body).byteLength > 2097152
        )
          throw new ProviderFailure('forbidden')
        const headers = new Headers({
          'Content-Type': 'application/json',
          Accept: profile.adapter === 'ollama' ? 'application/x-ndjson' : 'text/event-stream',
        })
        if (profile.auth === 'bearer') headers.set('Authorization', `Bearer ${this.#credential}`)
        if (profile.adapter === 'anthropic') {
          headers.set('x-api-key', this.#credential)
          headers.set('anthropic-version', '2026-10-21')
          headers.set('anthropic-dangerous-direct-browser-access', 'true')
        } else if (profile.auth === 'api_key')
          headers.set(profile.adapter === 'gemini' ? 'x-goog-api-key' : 'api-key', this.#credential)
        return await fetcher(expected, {
          method: 'POST',
          body: init.body,
          signal: init.signal,
          redirect: 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          headers,
        }).catch(() => {
          throw new ProviderFailure('network_unknown')
        })
      },
    })
    const profile = this.#engine.profile
    if (!this.#engine.directBrowser) throw new ProviderFailure('unsupported')
    if (profile.auth !== 'none' && !validProviderCredential(options.credential)) throw new ProviderFailure('auth')
    this.#credential = options.credential
    const expected = new URL(profile.baseUrl).origin + generationPath(profile)
  }
  stream(input: unknown, signal?: AbortSignal, continuity?: ContinuityPolicy) {
    return this.#engine.stream(input, signal, continuity)
  }
  release(id: string): void {
    this.#engine.release(id)
  }
  canContinue(id: string) {
    return this.#engine.canContinue(id)
  }
  clear(): void {
    this.#credential = null
    this.#engine.clear()
  }
}
