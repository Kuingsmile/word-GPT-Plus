import type { Conversation, ProviderProfile } from './conversations.ts'
import type { DocumentSnapshot, WordCapabilitySet } from './documents.ts'
import type { ApplicationPolicy, EditProposal, OperationReceipt } from './edits.ts'
import type { RunEvent } from './runs.ts'

/** Structurally accepts AbortSignal without importing DOM or Node into core. */
export interface Cancellation {
  readonly aborted: boolean
}
export interface SnapshotRequest {
  maxBlocks: number
  policy: ApplicationPolicy
  signal?: Cancellation
}
export interface ApplyRequest {
  proposal: EditProposal
  decision: 'accept' | 'reject' | 'cancel' | 'noop'
  policy: ApplicationPolicy
  signal?: Cancellation
}
export interface WordPort {
  readonly adapterKind: 'production' | 'development' | 'test'
  readonly capabilities: WordCapabilitySet
  read(request: SnapshotRequest): Promise<DocumentSnapshot>
  apply(request: ApplyRequest): Promise<OperationReceipt[]>
}
export interface ProviderRequest {
  runId: string
  conversation: Conversation
  profile: ProviderProfile
  signal?: Cancellation
}
export interface StreamingProvider {
  readonly adapterKind: 'production' | 'development' | 'test'
  stream(request: ProviderRequest): AsyncIterable<RunEvent>
}
