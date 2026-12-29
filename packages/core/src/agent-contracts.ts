import type { ContentPart, ImagePart } from './conversations.ts'
import type { AgentRead, ImageRead, PicturePage, SourcePosition, TableRequest } from './document-context.ts'
import type { WordEdit } from './planning-contracts.ts'
import type { Cancellation } from './ports.ts'

export type ToolKind = 'read' | 'write' | 'utility'
export type AgentCode = 'agent_invalid_call' | 'cancelled' | 'unsupported' | 'tool_failed' | 'protocol'
export class AgentFailure extends Error {
  readonly code: AgentCode
  constructor(code: AgentCode) {
    super(code)
    this.code = code
  }
}
export type ToolOutcome = Extract<ContentPart, { type: 'tool_result' }>['outcome']
export type ToolData = Record<string, unknown>
export interface AgentToolReply {
  result: ToolData
  outcome: ToolOutcome
  images?: ImagePart[]
}
export interface AgentPort {
  read(request: AgentRead, signal: Cancellation): Promise<ToolData>
  readImages(request: ImageRead, signal: Cancellation): Promise<PicturePage>
  navigate(label: string, signal: Cancellation, position?: SourcePosition): Promise<ToolData>
  inspectTable(request: TableRequest, signal: Cancellation): Promise<ToolData>
  properties(signal: Cancellation): Promise<ToolData>
  comments(request: AgentRead, signal: Cancellation): Promise<ToolData>
  apply(edit: WordEdit, signal: Cancellation): Promise<AgentToolReply>
}
export interface ToolContext {
  port: AgentPort
  signal: Cancellation
  visionSupported: boolean
}
export const toolResult = (result: ToolData, outcome: ToolOutcome = 'ok'): AgentToolReply => ({ result, outcome })
