import { z } from 'zod'

import { inputCost } from './context-budget.ts'
import type { ContentPart } from './conversations.ts'
import type { ContextScope, SourcePosition } from './document-context.ts'
import type { EditPlan, PlanningHash, PlanningSnapshot, ProposalIdentity } from './edit-planning.ts'
import type { Cancellation } from './ports.ts'
import { FingerprintSchema, IdSchema } from './validation.ts'

export const AgentProposalRefSchema = z.strictObject({
  proposalId: IdSchema,
  version: z.number().int().min(1).max(1_000_000),
  fingerprint: FingerprintSchema,
})
export type AgentProposalRef = z.infer<typeof AgentProposalRefSchema>

export type AgentExecutionMode = 'confirm' | 'auto'
export type ToolRisk = 'read' | 'write_preview' | 'write_direct' | 'utility'
export interface AgentPermissions {
  tools: readonly string[]
  documentRead: boolean
  writeProposal: boolean
  reviewedExecution: boolean
  /** Host-specific availability, e.g. comments or a selected table cell. */
  capabilities?: readonly string[]
}
export interface AgentRead {
  scope?: ContextScope['mode']
  section?: number
  page?: number
  headingLevel?: number
  chunkSize?: number
  heading?: string
  keyword?: string
  window?: number
  chunk?: number
}
export type AgentCode =
  | 'permission_denied'
  | 'agent_steps'
  | 'agent_timeout'
  | 'agent_context'
  | 'agent_output'
  | 'agent_loop'
  | 'agent_invalid_call'
  | 'agent_stale'
  | 'cancelled'
  | 'unsupported'
  | 'tool_failed'
  | 'protocol'
export class AgentFailure extends Error {
  readonly code: AgentCode
  constructor(code: AgentCode) {
    super(code)
    this.code = code
  }
}
export type ToolOutcome = Extract<ContentPart, { type: 'tool_result' }>['outcome']
export type AgentToolReply =
  { kind: 'result'; result: ToolData; outcome?: ToolOutcome } | { kind: 'review'; reference: AgentProposalRef }

export type ToolData = Record<string, unknown>
export interface AgentPort {
  read(request: AgentRead, signal: Cancellation, byteBudget: number, tokenBudget: number): Promise<ToolData>
  navigate(label: string, signal: Cancellation, position?: SourcePosition): Promise<ToolData>
  inspectTable(signal: Cancellation, byteBudget: number): Promise<ToolData>
  properties(signal: Cancellation): Promise<ToolData>
  comments(signal: Cancellation, byteBudget: number): Promise<ToolData>
  plan(signal: Cancellation): Promise<PlanningSnapshot>
  fromModel(output: string, signal: Cancellation): Promise<EditPlan>
  identity(): ProposalIdentity
  hash: PlanningHash
  preview(plan: EditPlan, snapshot: PlanningSnapshot, signal: Cancellation): Promise<ToolData>
  execute(reference: AgentProposalRef, signal: Cancellation): Promise<AgentToolReply>
}
export interface ToolContext {
  port: AgentPort
  signal: Cancellation
  byteBudget: number
  tokenBudget: number
}
export const toolResult = (result: ToolData, outcome: ToolOutcome = 'ok'): AgentToolReply => ({
  kind: 'result',
  result,
  outcome,
})
// The protocol stores a result as a JSON string inside a conversation turn.
export const toolResultCost = (json: string) => inputCost(JSON.stringify(json))
export const agentCeilings = {
  steps: 64,
  timeMs: 600_000,
  contextBytes: 524_288,
  totalContextBytes: 12_582_912,
  outputBytes: 262_144,
  toolBytes: 65_536,
} as const
