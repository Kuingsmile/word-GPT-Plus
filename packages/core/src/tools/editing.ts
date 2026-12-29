import { z } from 'zod'

import { TableFormatSchema } from '../organization-contracts.ts'
import { EditTextSchema, InsertContentSchema, StyleNameSchema } from '../planning-contracts.ts'
import { RichTextSchema } from '../rich-content.ts'
import { defineTool } from '../tool-registry.ts'
import { IdSchema, unique } from '../validation.ts'

export const editText = defineTool({
  name: 'edit_text',
  kind: 'write',
  description:
    'Apply text changes to Word. Each change uses a targetId from read_document or the current selection if omitted. Replace original with text. Use empty text for deletion. For repeated matches supply the zero-based UTF-16 start within the target. For insertion use an empty original and a start.',
  inputSchema: EditTextSchema,
  execute({ changes }, { port, signal }) {
    return port.apply({ kind: 'edit_text', changes }, signal)
  },
})
export const insertContent = defineTool({
  name: 'insert_content',
  kind: 'write',
  description:
    'Insert plain text or Markdown directly into Word. Replace the selection, append inline, insert a paragraph before or after the selection (new_line means after), or use start or end of the document. Markdown supports headings, lists and tables.',
  inputSchema: InsertContentSchema,
  execute(input, { port, signal }) {
    return port.apply({ kind: 'insert_content', ...input }, signal)
  },
})
export const organize = defineTool({
  name: 'organize',
  kind: 'write',
  description:
    'Apply paragraph formatting to targets from read_document. Indents are in points. List levels start at 0. Use tableStyle alone to format tables.',
  inputSchema: z
    .strictObject({
      targetIds: z.array(IdSchema).min(1).refine(unique),
      style: StyleNameSchema.optional(),
      tableStyle: TableFormatSchema.shape.style.optional(),
      list: z.enum(['bullet', 'number', 'existing']).optional(),
      level: z.number().int().min(0).max(8).optional(),
      leftIndent: z.number().min(0).optional(),
      firstLineIndent: z.number().optional(),
      pageBreak: z.boolean().optional(),
    })
    .refine(a => {
      const paragraph =
        !!a.style || !!a.list || a.leftIndent !== undefined || a.firstLineIndent !== undefined || !!a.pageBreak
      return paragraph !== !!a.tableStyle && (a.level === undefined || !!a.list)
    }),
  execute({ targetIds, style, tableStyle, list, level, leftIndent, firstLineIndent, pageBreak }, { port, signal }) {
    return port.apply(
      {
        kind: 'organize',
        targetIds,
        format: tableStyle
          ? { kind: 'table', style: tableStyle }
          : {
              kind: 'paragraph',
              ...(style ? { style: { kind: 'builtin', name: style } } : {}),
              ...(list ? { list: { type: list, level: level ?? 0 } } : {}),
              ...(leftIndent !== undefined ? { leftIndent } : {}),
              ...(firstLineIndent !== undefined ? { firstLineIndent } : {}),
              ...(pageBreak ? { pageBreak } : {}),
            },
      },
      signal,
    )
  },
})
export const moveParagraph = defineTool({
  name: 'move_paragraph',
  kind: 'write',
  description: 'Move a paragraph after another paragraph using target IDs from read_document.',
  inputSchema: z
    .strictObject({ sourceId: IdSchema, destinationId: IdSchema })
    .refine(a => a.sourceId !== a.destinationId),
  execute(input, { port, signal }) {
    return port.apply({ kind: 'move_paragraph', ...input }, signal)
  },
})
export const replaceCell = defineTool({
  name: 'replace_cell',
  kind: 'write',
  description:
    'Replace the text of the selected cell or a targetId from inspect_table. Optional original should match the current cell.',
  inputSchema: z.strictObject({
    targetId: IdSchema.optional(),
    original: z.string().optional(),
    text: RichTextSchema,
  }),
  execute(input, { port, signal }) {
    return port.apply({ kind: 'replace_cell', ...input }, signal)
  },
})
