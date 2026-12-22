import {
  CapabilitySetSchema,
  ContentPartSchema,
  ConversationSchema,
  ProviderProfileSchema,
  TurnSchema,
} from './conversations.ts'
import { DocumentSnapshotSchema, SourceReferenceSchema, TargetRefSchema, WordCapabilitySetSchema } from './documents.ts'
import { EditCommandSchema, EditProposalSchema, OperationReceiptSchema, TaskRecipeSchema } from './edits.ts'
import { RunCursorSchema, RunEventSchema, SessionStateSchema } from './runs.ts'

/** Schema registry, never a persisted DTO or an executable transport registry. */
export const contractSchemas = {
  conversation: ConversationSchema,
  turn: TurnSchema,
  contentPart: ContentPartSchema,
  providerProfile: ProviderProfileSchema,
  providerCapabilities: CapabilitySetSchema,
  wordCapabilities: WordCapabilitySetSchema,
  runEvent: RunEventSchema,
  runCursor: RunCursorSchema,
  sessionState: SessionStateSchema,
  documentSnapshot: DocumentSnapshotSchema,
  sourceReference: SourceReferenceSchema,
  targetReference: TargetRefSchema,
  editCommand: EditCommandSchema,
  editProposal: EditProposalSchema,
  operationReceipt: OperationReceiptSchema,
  taskRecipe: TaskRecipeSchema,
} as const
