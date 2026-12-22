import { agentCeilings, AgentFailure, toolResultCost } from './agent-contracts.ts'
import { inputUsage, type ModelCeiling } from './context-budget.ts'
import type { ProviderInvocation } from './provider-io.ts'
import type { RunEvent } from './runs.ts'
import { utf8Bytes } from './validation.ts'

/** Admit each provider request and keep the next tool response within its remaining budget. */
export class AgentBudget {
  readonly maxSteps: number
  private readonly ceiling: ModelCeiling
  private inputBytes = 0
  private remainingBytes = 0
  private remainingTokens = 0
  modelCalls = 0
  toolCalls = 0
  outputBytes = 0
  constructor(maxSteps: number, ceiling: ModelCeiling) {
    this.maxSteps = Number.isSafeInteger(maxSteps) ? Math.min(agentCeilings.steps, maxSteps) : 0
    this.ceiling = ceiling
  }
  get steps() {
    return this.modelCalls + this.toolCalls
  }
  get view() {
    const { steps, maxSteps, modelCalls, toolCalls, outputBytes } = this
    return { steps, maxSteps, modelCalls, toolCalls, outputBytes }
  }
  private step() {
    if (this.steps >= this.maxSteps) throw new AgentFailure('agent_steps')
  }
  admit({ conversation, tools }: ProviderInvocation) {
    this.step()
    const { bytes, remainingTokens } = inputUsage(JSON.stringify({ conversation, tools }), this.ceiling)
    this.inputBytes += bytes
    if (remainingTokens < 0 || bytes > agentCeilings.contextBytes || this.inputBytes > agentCeilings.totalContextBytes)
      throw new AgentFailure('agent_context')
    this.modelCalls++
    // The next request repeats this prefix and adds a call, a result and turn metadata.
    this.remainingBytes =
      Math.min(agentCeilings.contextBytes, agentCeilings.totalContextBytes - this.inputBytes) - bytes - 768
    this.remainingTokens = remainingTokens - 256
  }
  output(event: RunEvent) {
    const text = event.type === 'text_delta' ? event.text : event.type === 'tool_call_delta' ? event.argumentsDelta : ''
    const bytes = utf8Bytes(text)
    this.outputBytes += bytes
    if (text) {
      const cost = toolResultCost(text)
      this.remainingBytes -= cost.bytes - 2
      this.remainingTokens -= cost.estimatedTokens
    }
    if (this.outputBytes > agentCeilings.outputBytes) throw new AgentFailure('agent_output')
  }
  tool() {
    this.step()
    const budget = Math.min(agentCeilings.toolBytes, this.remainingBytes, this.remainingTokens * 3)
    if (budget <= 0) throw new AgentFailure('agent_context')
    this.toolCalls++
    return { byteBudget: budget, tokenBudget: this.remainingTokens }
  }
  result(json: string) {
    const { bytes, estimatedTokens } = toolResultCost(json)
    this.remainingBytes -= bytes
    this.remainingTokens -= estimatedTokens
    if (bytes > agentCeilings.toolBytes || this.remainingBytes < 0 || this.remainingTokens < 0)
      throw new AgentFailure('agent_context')
  }
}
