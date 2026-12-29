import type { ContentPart, EndpointProfile, ProviderInvocation, Turn } from '@word-gpt-plus/core'

import { type NativeCalls, ProviderFailure, translateTurns } from './shared.ts'

interface State {
  conversationId: string
  instructions: string
  prefix: Pick<Turn, 'role' | 'parts'>[]
  history: unknown[]
  nativeCalls: NativeCalls
}

// Compare inline bytes by value, including nested result images cloned by contract validation.
function sameParts(expected: ContentPart[], actual: ContentPart[]): boolean {
  return (
    expected.length === actual.length &&
    expected.every((part, i) => {
      const other = actual[i]!
      if (part.type === 'tool_result')
        return (
          other.type === 'tool_result' &&
          part.callId === other.callId &&
          part.outcome === other.outcome &&
          part.resultJson === other.resultJson &&
          sameParts(part.images ?? [], other.images ?? [])
        )
      return Object.entries(part).every(([key, value]) => Reflect.get(other, key) === value)
    })
  )
}

/** Retain native SDK history only for the corresponding messages in this session. */
export class ProviderContinuity {
  private readonly entries = new Map<string, State>()
  clear(): void {
    this.entries.clear()
  }
  release(id: string): void {
    this.entries.delete(id)
  }
  available(id: string): boolean {
    return this.entries.has(id)
  }
  prepare(profile: EndpointProfile, input: ProviderInvocation): { history: unknown[]; nativeCalls: NativeCalls } {
    const { conversation, stateId } = input
    const { turns } = conversation
    if (!stateId) {
      if (turns.some(t => t.parts.some(p => p.type === 'tool_call'))) throw new ProviderFailure('invalid_request')
      const nativeCalls: NativeCalls = {}
      return { history: translateTurns(profile, turns, nativeCalls), nativeCalls }
    }
    const state = this.entries.get(stateId)
    if (
      !state ||
      state.conversationId !== conversation.id ||
      state.instructions !== conversation.instructions ||
      !state.prefix.every(({ role, parts }, i) => turns[i]?.role === role && sameParts(parts, turns[i]!.parts))
    )
      throw new ProviderFailure('invalid_request')
    const nativeCalls = { ...state.nativeCalls }
    return {
      nativeCalls,
      history: [...state.history, ...translateTurns(profile, turns.slice(state.prefix.length), nativeCalls)],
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
    const state: State = {
      conversationId: conversation.id,
      instructions: conversation.instructions,
      prefix: [...conversation.turns, { role: 'assistant', parts }],
      history: [...history, ...output],
      nativeCalls,
    }
    if (input.stateId) this.release(input.stateId)
    const id = 'state_' + crypto.randomUUID().replaceAll('-', '')
    this.entries.set(id, state)
    return id
  }
}
