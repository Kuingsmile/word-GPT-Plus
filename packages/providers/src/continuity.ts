import { type ContentPart, type EndpointProfile, type ProviderInvocation, utf8Bytes } from '@word-gpt-plus/core'

import { jsonCopy, type NativeCalls, ProviderFailure, translateTurns } from './shared.ts'

interface State {
  conversationId: string
  instructions: string
  prefix: string
  turns: number
  history: unknown[]
  parts: ContentPart[]
  nativeCalls: NativeCalls
  expires: number
}

/** Native provider fields never enter a saved conversation. A continuation must match the entire prior turn prefix. */
export class ProviderContinuity {
  private readonly entries = new Map<string, State & { bytes: number }>()
  private readonly clock: () => number
  constructor(clock: () => number) {
    this.clock = clock
  }
  clear(): void {
    this.entries.clear()
  }
  release(id: string): void {
    this.entries.delete(id)
  }
  available(id: string): boolean {
    const entry = this.entries.get(id)
    if (entry && entry.expires > this.clock()) return true
    this.release(id)
    return false
  }
  prepare(profile: EndpointProfile, input: ProviderInvocation): { history: unknown[]; nativeCalls: NativeCalls } {
    const { conversation, stateId } = input
    const { turns } = conversation
    if (!stateId) {
      if (turns.some(t => t.parts.some(p => p.type === 'tool_call'))) throw new ProviderFailure('invalid_request')
      const nativeCalls: NativeCalls = {}
      return { history: translateTurns(profile, turns, nativeCalls), nativeCalls }
    }
    const state = this.available(stateId) ? this.entries.get(stateId) : undefined
    if (
      !state ||
      state.conversationId !== conversation.id ||
      state.instructions !== conversation.instructions ||
      state.prefix !== JSON.stringify(turns.slice(0, state.turns)) ||
      turns[state.turns]?.role !== 'assistant' ||
      JSON.stringify(turns[state.turns]?.parts) !== JSON.stringify(state.parts)
    )
      throw new ProviderFailure('invalid_request')
    const nativeCalls = jsonCopy(state.nativeCalls)
    return {
      nativeCalls,
      history: [...state.history, ...translateTurns(profile, turns.slice(state.turns + 1), nativeCalls)],
    }
  }
  remember(
    input: ProviderInvocation,
    history: unknown[],
    output: unknown[],
    parts: ContentPart[],
    nativeCalls: NativeCalls,
  ): string | undefined {
    if (!output.length) throw new ProviderFailure('protocol')
    const { conversation } = input
    const now = this.clock()
    const state: State = {
      conversationId: conversation.id,
      instructions: conversation.instructions,
      turns: conversation.turns.length,
      prefix: JSON.stringify(conversation.turns),
      history: jsonCopy([...history, ...output]),
      parts,
      nativeCalls,
      expires: now + 900_000,
    }
    const bytes = utf8Bytes(JSON.stringify(state))
    if (bytes > 2_097_152) {
      if (parts.some(part => part.type === 'tool_call')) throw new ProviderFailure('context_limit')
      return undefined
    }
    let total = bytes
    for (const [id, prior] of this.entries) {
      if (prior.expires <= now || id === input.stateId) this.release(id)
      else total += prior.bytes
    }
    for (const [id, oldest] of this.entries) {
      if (this.entries.size < 8 && total <= 4_194_304) break
      total -= oldest.bytes
      this.release(id)
    }
    const id = 'state_' + crypto.randomUUID().replaceAll('-', '')
    this.entries.set(id, { ...state, bytes })
    return id
  }
}
