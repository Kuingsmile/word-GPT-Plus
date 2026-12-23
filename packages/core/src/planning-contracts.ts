import { z } from 'zod'

import { contextLimits, type ContextScope, StructuralSnapshotSchema } from './document-context.ts'
import { DocumentBindingSchema, SourceReferenceSchema, TargetRefSchema, WordCapabilitySetSchema } from './documents.ts'
import { OrganizationFormatSchema, OrganizationStateSchema, OrganizationStyleSchema } from './organization-contracts.ts'
import type { Cancellation } from './ports.ts'
import { RichContentSchema } from './rich-content.ts'
import { boundedText, FingerprintSchema, IdSchema, limits, TimestampSchema, unique } from './validation.ts'

export const proposalLimits = { changes: 256, text: limits.text, bytes: 131_072, totalText: 131_072 } as const
export const draftPlacements = ['before', 'after', 'start', 'end'] as const
export type DraftPlacement = 'selection' | (typeof draftPlacements)[number]
export type LocalPlanningRequest = 'draft' | 'cell' | (typeof draftPlacements)[number]
export const ProposalStyleSchema = OrganizationStyleSchema.options[0].shape.name
const OffsetSchema = z.number().int().min(0).max(proposalLimits.text)
const ProposalTextSchema = boundedText(proposalLimits.text).refine(wellFormedText)
const suggestionFields = {
  targetId: IdSchema,
  start: OffsetSchema,
  end: OffsetSchema,
  original: ProposalTextSchema,
  rationale: boundedText(512),
  sourceIds: z.array(IdSchema).min(1).max(12).refine(unique),
}
/** The model cannot supply bindings, commands, capabilities, approvals, code, XML or host options. */
export const ModelEditSuggestionSchema = z.discriminatedUnion('operation', [
  z.strictObject({ ...suggestionFields, operation: z.literal('replace_text'), text: ProposalTextSchema }),
  z.strictObject({ ...suggestionFields, operation: z.literal('insert_text'), text: ProposalTextSchema }),
  z.strictObject({ ...suggestionFields, operation: z.literal('delete_text') }),
  z.strictObject({ ...suggestionFields, operation: z.literal('set_style'), style: ProposalStyleSchema }),
])
export const ContentInsertionSchema = z.strictObject({
  ...suggestionFields,
  operation: z.literal('insert_content'),
  text: ProposalTextSchema,
  format: z.enum(['plain', 'markdown']),
  mode: z.enum(['replace', 'append', 'new_line', 'empty_document', ...draftPlacements]),
})
export const OrganizationSuggestionSchema = z.strictObject({
  ...suggestionFields,
  operation: z.literal('organize'),
  format: OrganizationFormatSchema,
})
export const EditSuggestionSchema = z.union([
  ModelEditSuggestionSchema,
  ContentInsertionSchema,
  OrganizationSuggestionSchema,
  z.strictObject({ ...suggestionFields, operation: z.literal('move_paragraph'), destinationId: IdSchema }),
  z.strictObject({ ...suggestionFields, operation: z.literal('replace_cell'), text: ProposalTextSchema }),
])
export const ModelEditOutputSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('edit_suggestions'),
  intent: boundedText(1024),
  changes: z.array(ModelEditSuggestionSchema).max(proposalLimits.changes),
})
export type EditSuggestion = z.infer<typeof EditSuggestionSchema>
export function planningContainer(scope: ContextScope): string {
  return scope.mode === 'selection'
    ? 'captured_selection'
    : scope.mode === 'document'
      ? 'document_body'
      : scope.mode === 'footnote' || scope.mode === 'endnote'
        ? `note_${scope.note}`
        : `section_${scope.section}`
}
export const PlanningTargetSchema = z.strictObject({
  reference: TargetRefSchema,
  source: SourceReferenceSchema,
  ordinal: z
    .number()
    .int()
    .min(0)
    .max(contextLimits.ordinals - 1),
  path: z.array(boundedText(256)).max(9),
  contentSupport: z.enum(['plain_text', 'text_spans', 'unsupported']),
  wholeParagraph: z.boolean(),
  style: ProposalStyleSchema.nullable(),
  organization: OrganizationStateSchema.optional(),
  local: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('draft'), placement: z.enum(['empty_document', ...draftPlacements]) }),
      z
        .strictObject({
          kind: z.literal('cell'),
          row: z.number().int().min(0).max(39),
          column: z.number().int().min(0).max(19),
          rows: z.number().int().min(1).max(40),
          columns: z.number().int().min(1).max(20),
          tableFingerprint: FingerprintSchema,
        })
        .refine(cell => cell.row < cell.rows && cell.column < cell.columns),
    ])
    .optional(),
})
export type PlanningTarget = z.infer<typeof PlanningTargetSchema>
const planningSnapshotFields = {
  schemaVersion: z.literal(1),
  kind: z.literal('planning_snapshot'),
  evidence: StructuralSnapshotSchema,
  targets: z.array(PlanningTargetSchema).max(contextLimits.blocks),
  capabilities: WordCapabilitySetSchema,
  access: z.enum(['read_write', 'read_only', 'protected', 'unknown']),
  protection: z.enum(['none', 'restricted', 'unknown', 'not_checked']),
}
export const SnapshotDataSchema = z.strictObject(planningSnapshotFields).refine(value => {
  const { evidence, targets } = value
  return (
    evidence.scope.strategy !== 'complete' &&
    targets.length === evidence.blocks.length &&
    unique(targets.map(t => t.reference.id)) &&
    unique(targets.map(t => t.reference.blockId)) &&
    unique(targets.map(t => t.source.id)) &&
    targets.every(t => {
      const block = evidence.blocks.find(b => b.id === t.reference.blockId)
      return (
        !!block &&
        same(t.reference.binding, evidence.binding) &&
        same(t.source.binding, evidence.binding) &&
        t.ordinal === block.ordinal &&
        same(t.path, block.path) &&
        t.reference.start === 0 &&
        t.reference.end === block.text.length &&
        t.reference.expectedText === block.text &&
        t.reference.blockFingerprint === block.richFingerprint &&
        t.reference.contentFingerprint === block.textFingerprint &&
        t.reference.before === block.before &&
        t.reference.after === block.after &&
        t.reference.scope.story === evidence.story &&
        t.reference.scope.variant === evidence.scope.variant &&
        t.reference.containerId === planningContainer(evidence.scope) &&
        t.reference.scope.sectionId === t.reference.containerId &&
        t.reference.previousBlockId === (evidence.blocks.find(b => b.ordinal === block.ordinal - 1)?.id ?? null) &&
        t.reference.nextBlockId === (evidence.blocks.find(b => b.ordinal === block.ordinal + 1)?.id ?? null) &&
        t.source.origin === 'document' &&
        t.source.version === evidence.version &&
        t.source.retrievedAt === evidence.capturedAt &&
        t.source.excerpt === block.text &&
        t.source.fingerprint === block.textFingerprint &&
        (t.contentSupport !== 'plain_text' ||
          (block.type !== 'table' && block.objects.length === 0 && block.list === null)) &&
        (t.contentSupport !== 'text_spans' ||
          (evidence.story === 'body' &&
            t.wholeParagraph &&
            !t.organization &&
            block.textSpans?.some(s => s.start < s.end))) &&
        (!t.local ||
          (evidence.scope.mode === 'selection' &&
            evidence.story === 'body' &&
            t.wholeParagraph &&
            t.contentSupport === (t.local.kind === 'cell' ? 'unsupported' : 'plain_text'))) &&
        (!t.wholeParagraph ||
          block.type === 'paragraph' ||
          block.type === 'selection' ||
          (block.type === 'table' && t.organization?.kind === 'table'))
      )
    })
  )
})
export const PlanningSnapshotSchema = SnapshotDataSchema.safeExtend({ fingerprint: FingerprintSchema })
export type PlanningSnapshot = z.infer<typeof PlanningSnapshotSchema>
export type PlanningHash = (value: string) => Promise<string>
/** Acquire fresh planning targets independently of read-only context snapshots. */
export interface ProposalReadPort {
  readForProposal(
    scope: ContextScope,
    query: string,
    signal: Cancellation,
    local?: LocalPlanningRequest,
  ): Promise<PlanningSnapshot>
  assertPlanningFresh(snapshot: PlanningSnapshot, signal: Cancellation): Promise<void>
}
const RequiredCapabilitySchema = z.enum(['plainTextEdits', 'formatting', 'headersFooters', 'richInsert'])
const RequiredPermissionSchema = z.enum(['document_write', 'fresh_target_preflight'])
export const PlannedChangeSchema = z.strictObject({
  id: IdSchema,
  suggestion: EditSuggestionSchema,
  anchor: PlanningTargetSchema,
  destination: PlanningTargetSchema.optional(),
  target: TargetRefSchema,
  textSpan: z.number().int().min(0).max(contextLimits.inlinePictures).optional(),
  original: ProposalTextSchema,
  replacement: ProposalTextSchema,
  sources: z.array(SourceReferenceSchema).min(1).max(12),
  requiredCapabilities: z.array(RequiredCapabilitySchema).min(1).max(3).refine(unique),
  requiredPermissions: z.array(RequiredPermissionSchema).length(2).refine(unique),
  preservation: z.enum([
    'plain_text_only',
    'new_content_only',
    'organization_only',
    'paragraph_order',
    'cell_text_only',
  ]),
  richContent: RichContentSchema.optional(),
})
export type PlannedChange = z.infer<typeof PlannedChangeSchema>
/** Version 2 proposal schema. Legacy version 1 edits and archives are separate formats. */
export const EditProposalV2Schema = z
  .strictObject({
    schemaVersion: z.literal(2),
    kind: z.literal('edit_proposal'),
    id: IdSchema,
    version: z.number().int().min(1).max(1_000_000),
    conversationId: IdSchema,
    runId: IdSchema,
    binding: DocumentBindingSchema,
    snapshotId: IdSchema,
    snapshotFingerprint: FingerprintSchema,
    createdAt: TimestampSchema,
    intent: boundedText(1024),
    tracking: z.enum(['untracked', 'native']).optional(),
    changes: z.array(PlannedChangeSchema).max(proposalLimits.changes),
  })
  .refine(value => unique(value.changes.map(c => c.id)))
export type EditProposalV2 = z.infer<typeof EditProposalV2Schema>
export const EditPlanSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    kind: z.literal('edit_plan'),
    proposal: EditProposalV2Schema,
    contentFingerprint: FingerprintSchema,
    status: z.enum(['ready', 'noop']),
    order: z.array(IdSchema).max(proposalLimits.changes).refine(unique),
    noops: z.array(IdSchema).max(proposalLimits.changes).refine(unique),
    diff: z
      .array(
        z.strictObject({
          changeId: IdSchema,
          original: ProposalTextSchema,
          replacement: ProposalTextSchema,
          oldStyle: ProposalStyleSchema.nullable(),
          newStyle: ProposalStyleSchema.nullable(),
          noop: z.boolean(),
        }),
      )
      .max(proposalLimits.changes),
    limitations: z.array(boundedText(256)).max(16),
  })
  .refine(value => {
    const all = [...value.order, ...value.noops]
    return (
      unique(all) &&
      all.length === value.proposal.changes.length &&
      value.proposal.changes.every(c => all.includes(c.id)) &&
      value.diff.length === value.proposal.changes.length &&
      unique(value.diff.map(d => d.changeId)) &&
      (value.status === 'ready') === value.order.length > 0 &&
      value.diff.every(d => {
        const change = value.proposal.changes.find(c => c.id === d.changeId)
        return (
          !!change &&
          d.original === change.original &&
          d.replacement === change.replacement &&
          d.oldStyle === change.anchor.style &&
          d.newStyle === (change.suggestion.operation === 'set_style' ? change.suggestion.style : null) &&
          d.noop === value.noops.includes(d.changeId)
        )
      })
    )
  })
export type EditPlan = z.infer<typeof EditPlanSchema>
export type PlanningFailureCode =
  | 'proposal_invalid'
  | 'proposal_stale'
  | 'proposal_conflict'
  | 'proposal_ambiguous'
  | 'proposal_protected'
  | 'proposal_unsupported'
  | 'context_limit'
  | 'cancelled'
export class PlanningFailure extends Error {
  readonly code: PlanningFailureCode
  constructor(code: PlanningFailureCode) {
    super(code)
    this.code = code
  }
}
export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
function wellFormedText(text: string): boolean {
  for (const character of text) {
    const point = character.codePointAt(0)!
    if ((point < 32 && ![9, 10, 12, 13].includes(point)) || point === 127) return false
    if (point >= 0xd800 && point <= 0xdfff) return false
  }
  return true
}
