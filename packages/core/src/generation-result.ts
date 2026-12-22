import type { ContentPart } from './conversations.ts'
import { matchesModelJson, type ProviderInvocation } from './provider-io.ts'
import { type RunEvent, RunSequence } from './runs.ts'
import { limits } from './validation.ts'

type TerminalEvent = Extract<RunEvent, { type: 'completed' | 'failed' | 'cancelled' | 'refused' }>
/** Application-side validation also protects injected transports and detects truncated replies. */
export class GenerationResult {
  private cursor
  private calls = new Map<string, { name: string; args: string }>()
  private stateId: string | undefined
  private structured: string | undefined
  private terminal: TerminalEvent | undefined
  private input: ProviderInvocation
  text = ''
  usage: { inputTokens: number; outputTokens: number } | null = null
  constructor(input: ProviderInvocation) {
    this.input = input
    this.cursor = new RunSequence(input.runId, input.conversation.id)
  }
  accept(incoming: RunEvent): void {
    const event = this.cursor.accept(incoming)
    if (event.type === 'text_delta') {
      if (this.text.length + event.text.length > limits.text) throw new Error('protocol')
      this.text += event.text
    } else if (event.type === 'tool_call_delta') {
      const previous = this.calls.get(event.callId) ?? { name: '', args: '' }
      if (event.name && previous.name && event.name !== previous.name) throw new Error('protocol')
      previous.name = event.name ?? previous.name
      previous.args += event.argumentsDelta
      if (previous.args.length > limits.toolPayload || (!this.calls.has(event.callId) && this.calls.size >= 32))
        throw new Error('protocol')
      this.calls.set(event.callId, previous)
    } else if (event.type === 'provider_state') {
      if (this.stateId) throw new Error('protocol')
      this.stateId = event.stateId
    } else if (event.type === 'structured_output') {
      if (this.structured || !this.input.responseSchema) throw new Error('protocol')
      this.structured = event.json
    } else if (event.type === 'usage') {
      this.usage = { inputTokens: event.inputTokens, outputTokens: event.outputTokens }
    } else if (['completed', 'failed', 'cancelled', 'refused'].includes(event.type)) {
      this.terminal = event as typeof this.terminal
    }
  }
  finish(): { terminal: TerminalEvent; parts: ContentPart[]; stateId?: string } {
    const terminal = this.terminal
    if (!terminal) throw new Error('protocol')
    const parts: ContentPart[] = this.text ? [{ type: 'text', text: this.text }] : []
    if (terminal.type !== 'completed' || terminal.finishReason === 'length') return { terminal, parts }
    if (!this.text && !this.calls.size) throw new Error('protocol')
    if (this.calls.size > 0 !== (terminal.finishReason === 'tool_calls')) throw new Error('protocol')
    const oldIds = new Set(
      this.input.conversation.turns.flatMap(t => t.parts.flatMap(p => (p.type === 'tool_call' ? [p.callId] : []))),
    )
    for (const [callId, call] of this.calls) {
      const tool = this.input.tools.find(t => t.name === call.name)
      if (!tool || oldIds.has(callId) || !matchesModelJson(call.args, tool.inputSchema)) throw new Error('protocol')
      parts.push({ type: 'tool_call', callId, name: call.name, argumentsJson: call.args })
    }
    if (
      this.input.responseSchema &&
      (this.structured !== this.text || !matchesModelJson(this.text, this.input.responseSchema))
    )
      throw new Error('protocol')
    return { terminal, parts, ...(this.stateId ? { stateId: this.stateId } : {}) }
  }
}
