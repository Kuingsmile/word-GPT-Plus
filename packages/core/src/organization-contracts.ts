import { z } from 'zod'

import { boundedText } from './validation.ts'

export const OrganizationStyleSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('builtin'),
    name: z.enum([
      'Normal',
      'NoSpacing',
      'Title',
      'Subtitle',
      'Heading1',
      'Heading2',
      'Heading3',
      'Heading4',
      'Heading5',
      'Heading6',
      'Heading7',
      'Heading8',
      'Heading9',
      'Caption',
      'ListParagraph',
      'Header',
      'Footer',
    ]),
  }),
  z.strictObject({
    kind: z.literal('custom'),
    name: boundedText(128).refine(v => !!v.trim() && [...v].every(c => c.codePointAt(0)! >= 32)),
  }),
])
export type OrganizationStyle = z.infer<typeof OrganizationStyleSchema>
export const ParagraphFormatSchema = z
  .strictObject({
    kind: z.literal('paragraph'),
    style: OrganizationStyleSchema.optional(),
    leftIndent: z.number().min(0).max(720).optional(),
    firstLineIndent: z.number().min(-720).max(720).optional(),
    list: z
      .strictObject({ type: z.enum(['existing', 'bullet', 'number']), level: z.number().int().min(0).max(8) })
      .optional(),
    pageBreak: z.literal(true).optional(),
  })
  .refine(v => Object.keys(v).length > 1)
export const TableFormatSchema = z.strictObject({
  kind: z.literal('table'),
  style: z.enum(['TableGrid', 'PlainTable1', 'PlainTable2']),
})
export const OrganizationFormatSchema = z.union([ParagraphFormatSchema, TableFormatSchema])
export type OrganizationFormat = z.infer<typeof OrganizationFormatSchema>
export const OrganizationStateSchema = z.strictObject({
  kind: z.enum(['paragraph', 'table']),
  style: z.union([
    OrganizationStyleSchema,
    z.strictObject({ kind: z.literal('table'), name: TableFormatSchema.shape.style }),
  ]),
  leftIndent: z.number().finite(),
  firstLineIndent: z.number().finite(),
  list: z.strictObject({ type: z.enum(['bullet', 'number']), level: z.number().int().min(0).max(8) }).nullable(),
  pageBreak: z.boolean(),
})
export type OrganizationState = z.infer<typeof OrganizationStateSchema>
export function organizationUnchanged(state: OrganizationState, format: OrganizationFormat): boolean {
  if (state.kind !== format.kind) return false
  if (
    format.style &&
    JSON.stringify(state.style) !==
      JSON.stringify(typeof format.style === 'string' ? { kind: 'table', name: format.style } : format.style)
  )
    return false
  if (format.kind === 'table') return true
  return (
    (format.leftIndent === undefined || format.leftIndent === state.leftIndent) &&
    (format.firstLineIndent === undefined || format.firstLineIndent === state.firstLineIndent) &&
    (!format.pageBreak || state.pageBreak) &&
    (!format.list ||
      (!!state.list &&
        state.list.level === format.list.level &&
        (format.list.type === 'existing' || state.list.type === format.list.type)))
  )
}
