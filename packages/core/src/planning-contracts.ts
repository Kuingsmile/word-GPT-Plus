import { z } from 'zod'

import { type OrganizationFormat, OrganizationStyleSchema } from './organization-contracts.ts'
import { RichTextSchema } from './rich-content.ts'
import { IdSchema } from './validation.ts'

export const InsertionModeSchema = z.enum(['replace', 'append', 'new_line', 'before', 'after', 'start', 'end'])
export type InsertionMode = z.infer<typeof InsertionModeSchema>
export const InsertContentSchema = z.strictObject({
  text: RichTextSchema.refine(text => text.length > 0),
  format: z.enum(['plain', 'markdown']).optional(),
  mode: InsertionModeSchema,
})
export const TextChangeSchema = z.strictObject({
  targetId: IdSchema.optional(),
  original: z.string(),
  text: RichTextSchema,
  start: z.number().int().nonnegative().optional(),
})
export type TextChange = z.infer<typeof TextChangeSchema>
export const EditTextSchema = z.strictObject({ changes: z.array(TextChangeSchema).min(1) })
export const StyleNameSchema = OrganizationStyleSchema.options[0].shape.name

export type WordEdit =
  | ({ kind: 'insert_content' } & z.infer<typeof InsertContentSchema>)
  | ({ kind: 'edit_text' } & z.infer<typeof EditTextSchema>)
  | { kind: 'organize'; targetIds: string[]; format: OrganizationFormat }
  | { kind: 'move_paragraph'; sourceId: string; destinationId: string }
  | { kind: 'replace_cell'; targetId?: string; original?: string; text: string }
