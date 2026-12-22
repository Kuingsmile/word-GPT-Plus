import { z } from 'zod'

import { toolResult } from '../agent-contracts.ts'
import { contextLimits, ContextScopeSchema } from '../document-context.ts'
import { defineTool } from '../tool-registry.ts'

export const readDocument = defineTool({
  name: 'read_document',
  risk: 'read',
  description:
    'Read the chosen range. Document body may narrow to section or selection. Filter by heading or keyword. One-based section, window and chunk. Repeat filters for nextChunk, then reset chunk for nextWindow. Use smaller chunkSize for long paragraphs.',
  inputSchema: z
    .strictObject({
      scope: ContextScopeSchema.shape.mode.optional(),
      section: z.number().int().min(1).max(128).optional(),
      heading: z.string().trim().min(1).max(256).optional(),
      keyword: z.string().trim().min(1).max(256).optional(),
      window: z.number().int().min(1).max(contextLimits.windows).optional(),
      chunk: z.number().int().min(1).max(contextLimits.scan).optional(),
      chunkSize: z.number().int().min(1).max(contextLimits.blocks).optional(),
    })
    .refine(a => ((a.chunk ?? 1) - 1) * (a.chunkSize ?? contextLimits.blocks) < contextLimits.scan),
  async execute(request, { port, signal, byteBudget, tokenBudget }) {
    return toolResult(await port.read(request, signal, byteBudget, tokenBudget))
  },
})
export const navigateSource = defineTool({
  name: 'navigate_source',
  risk: 'read',
  requires: ['read_document'],
  description: 'Select a source label from the latest read in Word.',
  inputSchema: z.strictObject({ label: z.string().regex(/^S[1-9][0-9]?$/) }),
  async execute({ label }, { port, signal }) {
    return toolResult(await port.navigate(label, signal))
  },
})
export const inspectTable = defineTool({
  name: 'inspect_table',
  risk: 'read',
  capability: 'cell',
  description:
    'Read simple table dimensions and the selected cell’s one-based position and current text before a cell edit.',
  inputSchema: z.strictObject({}),
  async execute(_args, { port, signal, byteBudget }) {
    return toolResult(await port.inspectTable(signal, byteBudget))
  },
})
export const readProperties = defineTool({
  name: 'read_properties',
  risk: 'read',
  capability: 'properties',
  description: 'Read document title, subject, category and keywords.',
  inputSchema: z.strictObject({}),
  async execute(_args, { port, signal }) {
    return toolResult(await port.properties(signal))
  },
})
export const readComments = defineTool({
  name: 'read_comments',
  risk: 'read',
  capability: 'comments',
  description: 'Read bounded comment text and resolution status in the selected scope.',
  inputSchema: z.strictObject({}),
  async execute(_args, { port, signal, byteBudget }) {
    return toolResult(await port.comments(signal, byteBudget))
  },
})
