import { z } from 'zod'

import type { ScopeSchema } from './documents.ts'
import {
  DocumentBindingSchema,
  InlineRunSchema,
  TableCellSchema,
  TargetRefSchema,
  validTableGeometry,
} from './documents.ts'
import {
  boundedText,
  CountSchema,
  FingerprintSchema,
  IdSchema,
  limits,
  TextSchema,
  TimestampSchema,
  unique,
  VersionSchema,
} from './validation.ts'

export const CommandTypeSchema = z.enum(['replace_text', 'insert_text', 'set_style', 'insert_break', 'insert_content'])
export type CommandType = z.infer<typeof CommandTypeSchema>
export const NewContentSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.strictObject({
        type: z.literal('paragraph'),
        runs: z.array(InlineRunSchema).min(1).max(256),
        headingLevel: z.number().int().min(0).max(6),
        list: z.enum(['none', 'bullet', 'number']),
        level: z.number().int().min(0).max(8),
      }),
      z
        .strictObject({
          type: z.literal('table'),
          rows: z.number().int().min(1).max(40),
          columns: z.number().int().min(1).max(20),
          cells: z.array(TableCellSchema).min(1).max(800),
        })
        .refine(validTableGeometry),
      z.strictObject({ type: z.literal('image'), sourceId: IdSchema, alt: boundedText(1024) }),
      z.strictObject({ type: z.literal('code'), text: TextSchema, language: boundedText(32) }),
    ]),
  )
  .min(1)
  .max(100)
const commandFields = {
  schemaVersion: VersionSchema,
  kind: z.literal('edit_command'),
  id: IdSchema,
  target: TargetRefSchema,
}
export const EditCommandSchema = z.discriminatedUnion('type', [
  z
    .strictObject({ ...commandFields, type: z.literal('replace_text'), text: TextSchema })
    .refine(value => value.target.start < value.target.end),
  z.strictObject({
    ...commandFields,
    type: z.literal('insert_text'),
    text: TextSchema,
    position: z.enum(['before', 'after']),
  }),
  z.strictObject({
    ...commandFields,
    type: z.literal('set_style'),
    style: z.enum(['Normal', 'Title', 'Subtitle', 'Heading1', 'Heading2', 'Heading3']),
  }),
  z.strictObject({ ...commandFields, type: z.literal('insert_break'), breakType: z.enum(['page', 'line']) }),
  z.strictObject({
    ...commandFields,
    type: z.literal('insert_content'),
    content: NewContentSchema,
    position: z.enum(['before', 'after']),
  }),
])
export type EditCommand = z.infer<typeof EditCommandSchema>
export function commandsOverlap(left: EditCommand, right: EditCommand): boolean {
  if (left.target.blockId !== right.target.blockId) return false
  if (!['replace_text', 'insert_text'].includes(left.type) || !['replace_text', 'insert_text'].includes(right.type))
    return true
  const span = (command: EditCommand): [number, number] => {
    if (command.type !== 'insert_text') return [command.target.start, command.target.end]
    const point = command.position === 'before' ? command.target.start : command.target.end
    return [point, point]
  }
  const [a, b] = span(left),
    [c, d] = span(right)
  // Treat boundary insertions as conflicts when validating legacy edits.
  return a === b || c === d ? a <= d && c <= b : a < d && c < b
}
export const EditProposalSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('edit_proposal'),
    id: IdSchema,
    conversationId: IdSchema,
    runId: IdSchema,
    binding: DocumentBindingSchema,
    createdAt: TimestampSchema,
    intent: boundedText(1024),
    commands: z.array(EditCommandSchema).min(1).max(limits.commands),
    requiredCapabilities: z
      .array(z.enum(['plainTextEdits', 'richInsert', 'formatting', 'trackingMode', 'revisions', 'headersFooters']))
      .max(6)
      .refine(unique),
    preserveObjectIds: z.array(IdSchema).max(1024).refine(unique),
  })
  .refine(value => {
    if (!unique(value.commands.map(command => command.id))) return false
    for (const [index, command] of value.commands.entries()) {
      const binding = command.target.binding
      if (
        binding.documentId !== value.binding.documentId ||
        binding.sessionId !== value.binding.sessionId ||
        binding.revision !== value.binding.revision
      )
        return false
      if (value.commands.slice(index + 1).some(other => commandsOverlap(command, other))) return false
    }
    return true
  })
export type EditProposal = z.infer<typeof EditProposalSchema>
export const ApplicationPolicySchema = z.strictObject({
  allowDocumentRead: z.boolean(),
  allowDocumentWrites: z.boolean(),
  allowedCommands: z.array(CommandTypeSchema).max(5).refine(unique),
})
export type ApplicationPolicy = z.infer<typeof ApplicationPolicySchema>
export const OperationReceiptSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('operation_receipt'),
    id: IdSchema,
    proposalId: IdSchema,
    commandId: IdSchema,
    before: DocumentBindingSchema,
    after: DocumentBindingSchema,
    at: TimestampSchema,
    status: z.enum([
      'applied',
      'noop',
      'rejected',
      'cancelled',
      'conflict',
      'unsupported',
      'failed',
      'unknown',
      'blocked',
    ]),
    mutation: z.enum(['none', 'verified', 'unknown']),
    reason: z.enum([
      'ok',
      'unchanged',
      'user_rejected',
      'aborted',
      'permission_denied',
      'stale_target',
      'protected_content',
      'missing_capability',
      'injected_failure',
      'uncertain_write',
    ]),
    postcondition: FingerprintSchema.nullable(),
  })
  .refine(value => {
    if (
      value.before.documentId !== value.after.documentId ||
      value.before.sessionId !== value.after.sessionId ||
      value.after.revision < value.before.revision
    )
      return false
    if (value.status === 'applied')
      return (
        value.mutation === 'verified' && value.postcondition !== null && value.after.revision > value.before.revision
      )
    if (value.status === 'unknown') return value.mutation === 'unknown'
    return value.mutation === 'none' && value.after.revision === value.before.revision
  })
export type OperationReceipt = z.infer<typeof OperationReceiptSchema>
export const TaskRecipeSchema = z.strictObject({
  schemaVersion: VersionSchema,
  kind: z.literal('task_recipe'),
  id: IdSchema,
  revision: CountSchema.refine(value => value > 0),
  name: boundedText(128),
  instructions: boundedText(limits.instructions),
  provenance: z.strictObject({
    origin: z.enum(['builtin', 'user', 'team_pack', 'import']),
    sourceId: IdSchema,
    version: boundedText(64),
  }),
  scope: z.enum(['selection', 'section', 'document']),
  insertionMode: z.enum(['replace', 'append', 'new_line', 'none']),
  requestedCommands: z.array(CommandTypeSchema).max(5).refine(unique),
  createdAt: TimestampSchema,
})
export type TaskRecipe = z.infer<typeof TaskRecipeSchema>
// Re-exported only as type vocabulary; no raw selection/Word/OOXML commands.
export type SemanticScope = z.infer<typeof ScopeSchema>
