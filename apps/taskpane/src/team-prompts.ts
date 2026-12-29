import { decodeRecipePack, type RecipePack } from '@word-gpt-plus/core'

import { deadline } from './deadline.ts'

export function supportsTeamPrompts(site: Pick<Location, 'hostname' | 'protocol'>): boolean {
  if (site.protocol === 'https:') return site.hostname !== 'word.msq.pub'
  return site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
}

/** The self-hosted site controls access. Never follow a login redirect or accept an external pack URL. */
export async function loadTeamPrompts(signal: AbortSignal): Promise<RecipePack | null> {
  if (!supportsTeamPrompts(location)) return null
  const request = deadline(5000, signal)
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
    if (response.status === 404 || response.status === 204) return null
    if (
      response.status !== 200 ||
      response.redirected ||
      !response.body ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
    )
      throw new Error('team_prompts_unavailable')

    return decodeRecipePack(await response.text())
  } finally {
    request.close()
  }
}
