import { type ContinuityPolicy, generationPath } from '@word-gpt-plus/core'

import { ProductionProvider, type ProviderOptions } from '../adapter.ts'
import { displayMessage, ProviderFailure, validProviderCredential } from '../shared.ts'
import { providerHeaders } from './headers.ts'

export { ProviderFailure, validProviderCredential } from '../shared.ts'
export { listModels, supportsModelDiscovery } from './models.ts'
export { listOllamaModels, localOllamaOrigin } from './ollama-models.ts'

export interface DirectOptions extends Omit<ProviderOptions, 'fetcher'> {
  credential: string
  fetcher?: typeof fetch
}

export class DirectProvider {
  #credential: string | null
  #engine: ProductionProvider
  constructor(options: DirectOptions) {
    const fetcher = (options.fetcher ?? fetch).bind(globalThis)
    this.#engine = new ProductionProvider({
      ...options,
      sanitize: detail => displayMessage(detail, this.#credential ?? undefined),
      fetcher: async (url, init) => {
        if (
          new URL(String(url)).href !== expected ||
          init?.method !== 'POST' ||
          this.#credential === null ||
          typeof init.body !== 'string'
        )
          throw new ProviderFailure('forbidden')
        const headers = providerHeaders(
          profile,
          this.#credential,
          profile.adapter === 'ollama' ? 'application/x-ndjson' : 'text/event-stream',
        )
        headers.set('Content-Type', 'application/json')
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
