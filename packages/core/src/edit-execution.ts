import { z } from 'zod'

import type { WordEdit } from './planning-contracts.ts'
import type { Cancellation } from './ports.ts'
import { FingerprintSchema, IdSchema, TimestampSchema, unique } from './validation.ts'

export const ExecutionCodeSchema = z.enum([
  'ok',
  'unchanged',
  'cancelled',
  'permission_denied',
  'stale_target',
  'ambiguous_target',
  'overlapping_edits',
  'protected_content',
  'unsupported',
  'sync_failed',
  'host_error',
  'busy',
  'invalid_request',
  'invalid_content',
])
export type ExecutionCode = z.infer<typeof ExecutionCodeSchema>
export class ExecutionFailure extends Error {
  readonly code: ExecutionCode
  readonly dispatched: boolean
  readonly officeCode?: string
  constructor(code: ExecutionCode, dispatched = false, officeCode?: string) {
    super(code)
    this.code = code
    this.dispatched = dispatched
    this.officeCode = officeCode
  }
}

export type TrackingNotice = 'unsupported' | 'restore_failed' | 'external_change'
export interface EditOptions {
  trackChanges: boolean
  notice(status: TrackingNotice): void
}

export interface EditExecutionPort {
  /** Resolve after Word syncs. Return the number of changes made. */
  apply(edit: WordEdit, signal: Cancellation, options?: EditOptions): Promise<number>
}

export const DirectReceiptSchema = z.strictObject({
  schemaVersion: z.literal(2),
  kind: z.literal('edit_execution_receipt'),
  id: IdSchema,
  conversationId: IdSchema,
  at: TimestampSchema,
  action: z.enum([
    'edit_text',
    'insert_content',
    'organize',
    'move_paragraph',
    'replace_cell',
    'add_comment',
    'find_replace',
    'create_table',
    'edit_table',
  ]),
  outcome: z.enum(['completed', 'noop', 'cancelled', 'failed', 'unknown']),
  count: z.number().int().nonnegative(),
  code: ExecutionCodeSchema,
  officeCode: z.string().optional(),
})
export type DirectReceipt = z.infer<typeof DirectReceiptSchema>

// Old receipts remain readable in IndexedDB and exported workspaces.
const LegacyCodeSchema = z.enum([
  'ok',
  'unchanged',
  'pending',
  'dispatched',
  'cancelled',
  'permission_denied',
  'approval_required',
  'stale_target',
  'protected_content',
  'unsupported',
  'sync_failed',
  'postcondition_failed',
  'receipt_failed',
  'duplicate_invocation',
  'recovery_unavailable',
  'tracking_conflict',
  'tracking_cleanup_failed',
])

const TrackingReportSchema = z.strictObject({
  original: z.enum(['Off', 'TrackAll', 'TrackMineOnly']),
  cleanup: z.enum(['pending', 'unchanged', 'restored', 'external_change', 'failed']),
})

const LegacyReceiptSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('edit_execution_receipt'),
  id: IdSchema,
  conversationId: IdSchema,
  runId: IdSchema,
  proposalId: IdSchema,
  proposalVersion: z.number().int().min(1),
  contentFingerprint: FingerprintSchema,
  direction: z.enum(['apply', 'inverse', 'accept_revisions', 'reject_revisions']),
  tracking: TrackingReportSchema.optional(),
  parentReceiptId: IdSchema.nullable(),
  at: TimestampSchema,
  outcome: z.enum(['planned', 'completed', 'noop', 'failed', 'partial', 'cancelled', 'unknown']),
  code: LegacyCodeSchema,
  recovery: z.literal('native_undo_or_saved_copy'),
  operations: z
    .array(
      z.strictObject({
        changeId: IdSchema,
        status: z.enum(['planned', 'applied', 'failed', 'unknown']),
        code: LegacyCodeSchema,
        dispatched: z.boolean(),
        syncFailed: z.boolean(),
        before: FingerprintSchema.nullable(),
        after: FingerprintSchema.nullable(),
      }),
    )
    .refine(v => unique(v.map(o => o.changeId))),
})

export const ExecutionReceiptSchema = z.discriminatedUnion('schemaVersion', [LegacyReceiptSchema, DirectReceiptSchema])
export type ExecutionReceipt = z.infer<typeof ExecutionReceiptSchema>
