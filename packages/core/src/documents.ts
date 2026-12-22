import { z } from 'zod'

import {
  boundedText,
  CountSchema,
  FingerprintSchema,
  HttpsReferenceSchema,
  IdSchema,
  limits,
  TextSchema,
  TimestampSchema,
  unique,
  VersionSchema,
} from './validation.ts'

export const DocumentBindingSchema = z.strictObject({
  documentId: IdSchema,
  sessionId: IdSchema,
  revision: CountSchema,
})
export type DocumentBinding = z.infer<typeof DocumentBindingSchema>
export const ScopeSchema = z.strictObject({
  story: z.enum(['body', 'header', 'footer', 'footnote', 'endnote']),
  sectionId: IdSchema,
  variant: z.enum(['primary', 'first', 'even']),
})
export const WordCapabilitySetSchema = z.strictObject({
  schemaVersion: VersionSchema,
  kind: z.literal('word_capabilities'),
  read: z.boolean(),
  plainTextEdits: z.boolean(),
  richInsert: z.boolean(),
  formatting: z.boolean(),
  trackingMode: z.boolean(),
  revisions: z.boolean(),
  headersFooters: z.boolean(),
  protectionInspection: z.boolean(),
})
export type WordCapabilitySet = z.infer<typeof WordCapabilitySetSchema>
export const MarkSchema = z.enum(['bold', 'italic', 'underline', 'code', 'strike'])
export const InlineRunSchema = z.strictObject({
  text: TextSchema,
  marks: z.array(MarkSchema).max(5).refine(unique),
  hyperlink: HttpsReferenceSchema.optional(),
})
export const ProtectedObjectSchema = z
  .strictObject({
    id: IdSchema,
    type: z.enum([
      'field',
      'hyperlink',
      'bookmark',
      'content_control',
      'comment',
      'revision',
      'drawing',
      'note',
      'page_field',
    ]),
    start: CountSchema,
    end: CountSchema,
    locked: z.boolean(),
    fingerprint: FingerprintSchema,
    description: boundedText(1024).optional(),
  })
  .refine(value => value.start <= value.end)
const blockFields = {
  id: IdSchema,
  containerId: IdSchema,
  scope: ScopeSchema,
  fingerprint: FingerprintSchema,
  locked: z.boolean(),
}
export const ParagraphSchema = z
  .strictObject({
    ...blockFields,
    type: z.literal('paragraph'),
    text: TextSchema,
    runs: z.array(InlineRunSchema).max(256),
    objects: z.array(ProtectedObjectSchema).max(128),
    headingLevel: z.number().int().min(0).max(6),
    list: z
      .strictObject({ id: IdSchema, type: z.enum(['bullet', 'number']), level: z.number().int().min(0).max(8) })
      .nullable(),
  })
  .refine(
    value =>
      value.runs.map(run => run.text).join('') === value.text &&
      value.objects.every(object => object.end <= value.text.length) &&
      unique(value.objects.map(object => object.id)),
  )
export const TableCellSchema = z.strictObject({
  row: z.number().int().min(0).max(39),
  column: z.number().int().min(0).max(19),
  rowSpan: z.number().int().min(1).max(40),
  columnSpan: z.number().int().min(1).max(20),
  text: TextSchema,
})
export function validTableGeometry(value: {
  rows: number
  columns: number
  cells: z.infer<typeof TableCellSchema>[]
}): boolean {
  const occupied = new Set<string>()
  for (const cell of value.cells) {
    if (cell.row + cell.rowSpan > value.rows || cell.column + cell.columnSpan > value.columns) return false
    for (let row = cell.row; row < cell.row + cell.rowSpan; row++)
      for (let column = cell.column; column < cell.column + cell.columnSpan; column++) {
        const key = `${row}:${column}`
        if (occupied.has(key)) return false
        occupied.add(key)
      }
  }
  return occupied.size === value.rows * value.columns
}
export const TableSchema = z
  .strictObject({
    ...blockFields,
    type: z.literal('table'),
    rows: z.number().int().min(1).max(40),
    columns: z.number().int().min(1).max(20),
    cells: z.array(TableCellSchema).min(1).max(800),
  })
  .refine(validTableGeometry)
export const ImageSchema = z.strictObject({
  ...blockFields,
  type: z.literal('image'),
  assetId: IdSchema,
  alt: boundedText(1024),
  width: z.number().int().min(1).max(4096),
  height: z.number().int().min(1).max(4096),
  relationshipId: IdSchema,
})
export const OpaqueBlockSchema = z.strictObject({
  ...blockFields,
  type: z.literal('opaque'),
  objectType: z.enum(['drawing', 'field', 'note', 'revision']),
  description: boundedText(1024),
})
export const BlockSchema = z.discriminatedUnion('type', [ParagraphSchema, TableSchema, ImageSchema, OpaqueBlockSchema])
export type DocumentBlock = z.infer<typeof BlockSchema>
export type Paragraph = z.infer<typeof ParagraphSchema>
export const DocumentSnapshotSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('document_snapshot'),
    id: IdSchema,
    binding: DocumentBindingSchema,
    capturedAt: TimestampSchema,
    scope: ScopeSchema,
    protection: z.enum(['editable', 'read_only', 'restricted', 'unknown']),
    complete: z.boolean(),
    excludedStories: z.array(ScopeSchema.shape.story).max(5).refine(unique),
    blocks: z.array(BlockSchema).max(limits.blocks),
  })
  .refine(value => unique(value.blocks.map(block => block.id)))
export type DocumentSnapshot = z.infer<typeof DocumentSnapshotSchema>
export const SourceReferenceSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('source'),
    id: IdSchema,
    title: boundedText(256),
    origin: z.enum(['document', 'pasted', 'file', 'web', 'microsoft365']),
    scope: z.enum(['selection', 'section', 'document', 'excerpt']),
    version: boundedText(128),
    retrievedAt: TimestampSchema,
    excerpt: boundedText(limits.documentExcerpt),
    fingerprint: FingerprintSchema,
    binding: DocumentBindingSchema.optional(),
    publicUri: HttpsReferenceSchema.optional(),
  })
  .refine(value => value.origin !== 'document' || value.binding !== undefined)
export type SourceReference = z.infer<typeof SourceReferenceSchema>
export const TargetRefSchema = z
  .strictObject({
    schemaVersion: VersionSchema,
    kind: z.literal('target'),
    id: IdSchema,
    binding: DocumentBindingSchema,
    blockId: IdSchema,
    containerId: IdSchema,
    scope: ScopeSchema,
    start: CountSchema,
    end: CountSchema,
    expectedText: TextSchema,
    contentFingerprint: FingerprintSchema,
    blockFingerprint: FingerprintSchema,
    before: boundedText(128),
    after: boundedText(128),
    previousBlockId: IdSchema.nullable(),
    nextBlockId: IdSchema.nullable(),
  })
  .refine(value => value.start <= value.end && value.end - value.start === value.expectedText.length)
export type TargetRef = z.infer<typeof TargetRefSchema>
