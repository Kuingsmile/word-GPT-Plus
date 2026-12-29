import { z } from 'zod'

import type { ImagePart } from './conversations.ts'
import type { Cancellation } from './ports.ts'
import type { LabeledReference } from './sources.ts'
import { IdSchema } from './validation.ts'

export const SourcePositionSchema = z.enum(['select', 'start', 'end'])
export type SourcePosition = z.infer<typeof SourcePositionSchema>

/** One-based positions match the numbers in Word and in tool calls. */
export const StoryRequestSchema = z.strictObject({
  scope: z.enum(['document', 'selection', 'section', 'header', 'footer', 'footnote', 'endnote']).optional(),
  section: z.number().int().positive().optional(),
  note: z.number().int().positive().optional(),
  variant: z.enum(['primary', 'first', 'even']).optional(),
})
export const ReadRequestSchema = StoryRequestSchema.extend({
  heading: z.string().trim().min(1).optional(),
  headingLevel: z.number().int().min(1).max(9).optional(),
  page: z.number().int().positive().optional(),
  keyword: z.string().trim().min(1).optional(),
})
export type AgentRead = z.infer<typeof ReadRequestSchema>
export type ContextScope = NonNullable<AgentRead['scope']>

export const TableRequestSchema = z.strictObject({
  table: z.number().int().positive().optional(),
  row: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
})
export type TableRequest = z.infer<typeof TableRequestSchema>

export const ImageReadSchema = z
  .strictObject({
    scope: z.enum(['document', 'selection']).optional(),
    targetId: IdSchema.optional(),
    start: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(4).optional(),
  })
  .refine(input => !(input.targetId && input.scope))
export type ImageRead = z.infer<typeof ImageReadSchema>
export interface PicturePage {
  total: number
  nextStart?: number
  pictures: {
    index: number
    width: number
    height: number
    altTextTitle: string
    altTextDescription: string
    image?: ImagePart
  }[]
}

export interface ContextBlock {
  targetId: string
  ordinal: number
  type: 'paragraph' | 'selection' | 'table'
  text: string
  textSpans?: { start: number; end: number; text: string }[]
  cells?: string[][]
  heading: number
  path: string[]
  pages?: number[]
  style?: string
  leftIndent?: number
  firstLineIndent?: number
  list: { level: number; label: string; type: 'number' | 'bullet' | 'unknown' } | null
}
export interface StructuralSnapshot {
  scope: ContextScope
  blocks: ContextBlock[]
}

export class ContextFailure extends Error {
  readonly code: 'context_unavailable' | 'pages_unavailable' | 'context_stale' | 'context_empty' | 'cancelled'
  constructor(code: ContextFailure['code']) {
    super(code)
    this.code = code
  }
}
export interface CurrentDocument {
  body: string
  selection: string
}
export interface SelectionSummary {
  characters: number
  snippet: string
}
export type ContextResolver = (input: { signal: Cancellation }) => Promise<{
  document?: { hash: string; body: string }
  images?: ImagePart[]
  text: string
  sources: LabeledReference[]
}>
export type DocumentProperties = Record<'title' | 'subject' | 'category' | 'keywords', string>
export interface DocumentComment {
  content: string
  resolved: boolean
}
export interface TableInfo {
  targetId: string
  row: number
  column: number
  rows: number
  columns: number
  text: string
  cells: string[][]
}

/** Automatic chat context is a plain read. Only explicit tools need live, navigable ranges. */
export interface StructuralWordPort {
  readonly adapterKind: 'production' | 'test'
  watchSelection?(listener: (selection: SelectionSummary) => void): () => void
  readSelection?(signal: Cancellation): Promise<string>
  readContext(signal: Cancellation): Promise<CurrentDocument>
  read(request: AgentRead, signal: Cancellation): Promise<StructuralSnapshot>
  readImages(request: ImageRead, signal: Cancellation): Promise<PicturePage>
  inspectTable(request: TableRequest, signal: Cancellation): Promise<TableInfo>
  readProperties(signal: Cancellation): Promise<DocumentProperties>
  readComments(request: AgentRead, signal: Cancellation): Promise<DocumentComment[]>
  navigate(targetId: string, signal: Cancellation, position?: SourcePosition): Promise<void>
  releaseTargets(): void
  dispose(): void
}
