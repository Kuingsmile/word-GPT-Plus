import { z } from 'zod'

import { AgentProposalRefSchema, toolResult } from '../agent-contracts.ts'
import { planDraftInsertion } from '../draft-insertion.ts'
import { editSuggestionFormat, PlanningFailure, proposalLimits, ProposalStyleSchema } from '../edit-planning.ts'
import { planOrganization } from '../organization.ts'
import { defineTool } from '../tool-registry.ts'
import { IdSchema } from '../validation.ts'

export const proposeEdits = defineTool({
  name: 'propose_edits',
  instructions: 'Set propose_edits.outputJson to this JSON string\n' + editSuggestionFormat,
  risk: 'write_preview',
  requires: ['read_document'],
  description: 'Plan text edits against the latest targets using edit_suggestions JSON.',
  inputSchema: z.strictObject({ outputJson: z.string().max(proposalLimits.bytes) }),
  async execute({ outputJson }, { port, signal }) {
    const snapshot = await port.plan(signal)
    const plan = await port.fromModel(outputJson, signal)
    return toolResult(await port.preview(plan, snapshot, signal))
  },
})

export const insertContent = defineTool({
  name: 'insert_content',
  risk: 'write_preview',
  requires: ['read_document'],
  capability: 'insertion',
  description:
    'Plan new content at the selected whole plain paragraph. For a new Word list use markdown with one "- item" or "1. item" per line and new_line to insert after the paragraph or replace to replace it. No HTML or remote images.',
  inputSchema: z.strictObject({
    text: z.string().min(1).max(proposalLimits.text),
    format: z.enum(['plain', 'markdown']),
    mode: z.enum(['replace', 'append', 'new_line']),
  }),
  async execute({ text, mode, format }, { port, signal }) {
    const snapshot = await port.plan(signal)
    const plan = await planDraftInsertion(text, mode, snapshot, port.identity(), port.hash, signal, format)
    return toolResult(await port.preview(plan, snapshot, signal))
  },
})

export const organize = defineTool({
  name: 'organize',
  capability: 'organization',
  risk: 'write_preview',
  requires: ['read_document'],
  description:
    'Plan formatting on whole body paragraph target IDs. Use style Heading1 and pageBreak true together to start a heading on a new page, without moving the cursor. Indents are in points. Use bullet or number for adjacent plain paragraphs, existing to change list level (0–8).',
  inputSchema: z
    .strictObject({
      targetIds: z.array(IdSchema).min(1).max(proposalLimits.changes),
      style: ProposalStyleSchema.optional(),
      list: z.enum(['bullet', 'number', 'existing']).optional(),
      level: z.number().int().min(0).max(8).optional(),
      leftIndent: z.number().min(0).max(720).optional(),
      firstLineIndent: z.number().min(-720).max(720).optional(),
      pageBreak: z.literal(true).optional(),
    })
    .refine(
      a =>
        (!!a.style || !!a.list || a.leftIndent !== undefined || a.firstLineIndent !== undefined || a.pageBreak) &&
        (a.level === undefined || !!a.list),
    ),
  async execute({ targetIds, style, list, level, leftIndent, firstLineIndent, pageBreak }, { port, signal }) {
    const snapshot = await port.plan(signal)
    const format = {
      kind: 'paragraph',
      ...(style ? { style: { kind: 'builtin', name: style } } : {}),
      ...(list ? { list: { type: list, level: level ?? 0 } } : {}),
      ...(leftIndent !== undefined ? { leftIndent } : {}),
      ...(firstLineIndent !== undefined ? { firstLineIndent } : {}),
      ...(pageBreak ? { pageBreak } : {}),
    }
    const plan = await planOrganization(snapshot, { targetIds, format }, port.identity(), port.hash, signal)
    return toolResult(await port.preview(plan, snapshot, signal))
  },
})

export const replaceCell = defineTool({
  name: 'replace_cell',
  risk: 'write_preview',
  requires: ['inspect_table'],
  capability: 'cell',
  description: 'Plan a single-line update to the exact cell returned by inspect_table.',
  inputSchema: z.strictObject({
    targetId: IdSchema,
    original: z.string().max(proposalLimits.text),
    text: z.string().max(proposalLimits.text),
  }),
  async execute({ targetId, original, text }, { port, signal }) {
    const snapshot = await port.plan(signal)
    const target = snapshot.targets[0]
    if (
      target?.local?.kind !== 'cell' ||
      target.reference.id !== targetId ||
      target.reference.expectedText !== original
    )
      throw new PlanningFailure('proposal_stale')
    const plan = await planOrganization(snapshot, { cellText: text }, port.identity(), port.hash, signal)
    return toolResult(await port.preview(plan, snapshot, signal))
  },
})
export const executeApproved = defineTool({
  name: 'execute_approved',
  instructions:
    'For requested edits, call execute_approved with the exact returned preview reference. After rejection, do not retry. Stop on a partial, unknown or failed receipt.',
  risk: 'write_direct',
  description:
    'Apply an exact current preview according to user settings. Call alone. Only a receipt confirms a write.',
  inputSchema: AgentProposalRefSchema,
  execute(reference, { port, signal }) {
    return port.execute(reference, signal)
  },
})
