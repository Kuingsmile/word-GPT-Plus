import { decodeRecipePack, type RecipePack, recipePackByteLimit } from '@word-gpt-plus/core'

import { deadline } from './deadline.ts'

export function supportsTeamPrompts(site: Pick<Location, 'hostname' | 'protocol'>): boolean {
  if (site.protocol === 'https:') return site.hostname !== 'word.msq.pub'
  return site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
}

/** The self-hosted site controls access. Never follow a login redirect or accept an external pack URL. */
export async function loadTeamPrompts(signal: AbortSignal): Promise<RecipePack | null> {
  if (!supportsTeamPrompts(location)) return null
  const request = deadline(5000, signal)
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await fetch('/team-prompts.json', {
      mode: 'same-origin',
      credentials: 'same-origin',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: request.signal,
    })
    reader = response.body?.getReader()
    if (response.status === 404 || response.status === 204) return null
    if (
      response.status !== 200 ||
      response.redirected ||
      !reader ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > recipePackByteLimit
    )
      throw new Error('team_prompts_unavailable')

    // Count decoded response bytes too, including compressed and chunked responses.
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0
    let json = ''
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > recipePackByteLimit) throw new Error('recipe_pack_size')
      json += decoder.decode(chunk.value, { stream: true })
    }
    return decodeRecipePack(json + decoder.decode())
  } finally {
    request.close()
    void reader?.cancel().catch(() => undefined)
  }
}
