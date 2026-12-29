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
    leftIndent: z.number().min(0).optional(),
    firstLineIndent: z.number().optional(),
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
