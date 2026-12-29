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

export const AddCommentSchema = z.strictObject({
  targetId: IdSchema.optional(),
  text: RichTextSchema.refine(value => !!value.trim()),
})
export const FindReplaceSchema = z
  .strictObject({
    scope: z.enum(['document', 'selection']).optional(),
    targetId: IdSchema.optional(),
    find: RichTextSchema.refine(value => value.length > 0),
    replace: RichTextSchema,
    matchCase: z.boolean().optional(),
    matchWholeWord: z.boolean().optional(),
  })
  .refine(input => !(input.targetId && input.scope))

export const CreateTableSchema = z
  .strictObject({
    targetId: IdSchema.optional(),
    position: z.enum(['before', 'after']).optional(),
    rows: z.array(z.array(RichTextSchema).min(1).max(63)).min(1),
  })
  .refine(input => input.rows.every(row => row.length === input.rows[0]!.length))

const coordinate = z.number().int().positive()
export const EditTableSchema = z
  .strictObject({
    table: coordinate.optional(),
    action: z.enum(['add_rows', 'add_columns', 'remove_rows', 'remove_columns', 'update_cells']),
    position: z.enum(['start', 'end']).optional(),
    index: coordinate.optional(),
    count: coordinate.optional(),
    cells: z
      .array(
        z.strictObject({ row: coordinate, column: coordinate, original: z.string().optional(), text: RichTextSchema }),
      )
      .min(1)
      .optional(),
  })
  .refine(({ action, index, position, count, cells }) => {
    if (action === 'update_cells')
      return (
        !index &&
        !position &&
        !count &&
        !!cells &&
        new Set(cells.map(cell => cell.row + ':' + cell.column)).size === cells.length
      )
    if (cells) return false
    return action.startsWith('add_') ? !index : !!index && !position
  })

export type WordEdit =
  | ({ kind: 'add_comment' } & z.infer<typeof AddCommentSchema>)
  | ({ kind: 'find_replace' } & z.infer<typeof FindReplaceSchema>)
  | ({ kind: 'create_table' } & z.infer<typeof CreateTableSchema>)
  | ({ kind: 'edit_table' } & z.infer<typeof EditTableSchema>)
  | ({ kind: 'insert_content' } & z.infer<typeof InsertContentSchema>)
  | ({ kind: 'edit_text' } & z.infer<typeof EditTextSchema>)
  | { kind: 'organize'; targetIds: string[]; format: OrganizationFormat }
  | { kind: 'move_paragraph'; sourceId: string; destinationId: string }
  | { kind: 'replace_cell'; targetId?: string; original?: string; text: string }
